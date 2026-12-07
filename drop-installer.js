/** Install only bytes reviewed on the authenticated DSH connection; never accept a host path or package spec. */
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { readTgzManifest } from './updates.js'

const MAX = 32 * 1024 * 1024, TTL = 5 * 60_000
const unwrap = r => { if (r?.ok === false) throw new Error(r.error?.message || 'DSH 插件管理器不可用'); return r?.ok === true ? r.value : r }
const hash = bytes => createHash('sha256').update(bytes).digest('hex')

export function createDropInstaller(ctx, cache) {
  // Hold at most two reviewed archives plus one in-flight upload. Never write an unconfirmed file.
  const plans = new Map()
  let busy = false, disposed = false
  function forget(token) { const p = plans.get(token); if (p) { clearTimeout(p.timer); plans.delete(token) } }
  const json = result => Response.json(result, {headers:{'cache-control':'no-store'}})
  async function upload(request) {
    if (disposed) return new Response(null, {status:503})
    if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/octet-stream') return new Response(null,{status:415})
    if (!request.body || Number(request.headers.get('content-length')) > MAX) return new Response(null,{status:413})
    if (busy) return json({ok:false,error:{message:'正在处理另一个插件包，请稍后重试。'}})
    busy = true
    try {
      if (!ctx.get('pluginManager')?.installBundle) throw new Error('当前 DSH 未提供插件安装服务。')
      let size = 0; const chunks = []
      for await (const chunk of request.body) {
        request.signal.throwIfAborted()
        if ((size += chunk.length) > MAX) throw new Error('插件包超过 32 MiB。')
        chunks.push(chunk)
      }
      request.signal.throwIfAborted()
      if (disposed) throw new Error('World 已停用。')
      const bytes = Buffer.concat(chunks, size)
      let manifest
      try { manifest = readTgzManifest(bytes) } catch { throw new Error('不是可识别的 DSH 插件包：TGZ 损坏、解压超限或缺少 package/package.json。') }
      const {name, version} = manifest || {}
      if (typeof name !== 'string' || name.length > 214 || !/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/u.test(name)
        || typeof version !== 'string' || version.length > 128 || !/^\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/u.test(version)
        || typeof manifest.dsh?.bundle?.patch !== 'string' || !manifest.dsh.bundle.patch) throw new Error('包内缺少有效的 DSH 插件名、版本或 bundle 声明。')
      const token = randomUUID()
      if (plans.size >= 2) forget(plans.keys().next().value)
      const timer = setTimeout(() => forget(token), TTL); timer.unref()
      plans.set(token, {timer, bytes, name, version, digest:hash(bytes), expires:Date.now()+TTL})
      return json({ok:true,value:{token, name, version}})
    } catch (error) { return json({ok:false,error:{message:error.message || '插件上传失败。'}}) }
    finally { busy = false }
  }
  async function call(op, payload, signal) {
    if (op === 'discard') { forget(payload.token); return {} }
    if (busy) throw new Error('正在处理另一个插件包，请稍后重试。')
    const plan = plans.get(payload.token)
    if (op !== 'install' || payload.confirmed !== true || !plan || plan.expires <= Date.now()) throw new Error('安装确认已失效，请重新拖入。')
    const m = ctx.get('pluginManager')
    if (!m?.inspect || !m.installBundle) throw new Error('当前 DSH 未提供插件安装服务。')
    busy = true
    forget(payload.token)
    const {bytes} = plan
    try {
      // A file: dependency must survive DSH restart. Only persist confirmed archives.
      await mkdir(cache, {recursive:true, mode:0o700})
      const path = join(cache, plan.digest + '.tgz'), spec = 'file:' + path.replaceAll('\\', '/')
      const existing = await stat(path).catch(error => { if (error.code !== 'ENOENT') throw error })
      if (existing) {
        if (!existing.isFile() || existing.size !== bytes.length || hash(await readFile(path)) !== plan.digest) throw new Error('插件缓存校验失败。')
      } else {
        const temp = join(cache, randomUUID() + '.tmp')
        try { await writeFile(temp, bytes, {flag:'wx', mode:0o600}); await rename(temp, path) }
        finally { await unlink(temp).catch(error => { if (error.code !== 'ENOENT') throw error }) }
      }
      const review = unwrap(await m.inspect(spec, {}, signal))
      if (review?.status !== 'accepted') throw new Error(review?.reason || 'DSH 拒绝此插件包。')
      signal?.throwIfAborted()
      const result = unwrap(await m.installBundle(spec, {requestId:randomUUID(), expected:{name:plan.name, version:plan.version}}))
      if (!['applied','restart-required'].includes(result?.application)) throw new Error(result?.error?.diagnostic || result?.error?.message
        || (result?.pendingBuilds?.length ? '需要构建脚本审批，请通过 DSH 插件管理继续。' : 'DSH 未完成插件安装。'))
      return {restartRequired:result.application === 'restart-required'}
    } finally { busy = false }
  }
  return {upload, call, dispose() { disposed = true; for (const token of plans.keys()) forget(token) }}
}
