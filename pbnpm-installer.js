/** Install the two PowerBuilder plugins from the configured development feeds or Gitee. */
import { constants, copyFile, mkdir, readFile, realpath, stat, writeFile, rename, unlink } from 'node:fs/promises'
import { join, resolve, relative } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { compareVersions, verifiedBundleArtifact } from './updates.js'

const plugins = [
  { id: 'pbnpm', prefix: 'p/pbnpm/', filename: /^pbnpm-(\d+\.\d+\.\d+)-win32-x86\.tgz$/u },
  { id: 'world-vscode-pb', prefix: 'w/world-vscode-pb/', filename: /^world-vscode-pb-(\d+\.\d+\.\d+)-universal\.tgz$/u },
]
const PBPKG = '@local/dsh-pbpkg'
const packageName = id => `@local/dsh-${id}`
const BASE = 'https://gitee.com/paulajam/pbpkg/raw/master/', MAX = 32 * 1024 * 1024
const unwrap = r => { if (r?.ok === false) throw new Error(r.error?.message || 'DSH 插件管理器不可用'); return r?.ok === true ? r.value : r }
const missing = e => ['ENOENT', 'ENOTDIR'].includes(e?.code) || /^(?:ENOENT|ENOTDIR)\b|该 TGZ 已不在仓库索引中/u.test(e?.message || '')
const fileSpec = path => `file:${path.replaceAll('\\', '/')}`

function packageRow(index, plugin, remote) {
  if (index.schema !== 1 || !index.packages) throw new Error('无效的 pbpkg 插件索引')
  const rows = []
  for (const row of Object.values(index.packages)) {
    if (row?.type !== 'tgz' || typeof row.path !== 'string' || row.path.split('/').some(p => !/^[\w.-]+$/u.test(p) || p === '.' || p === '..')) continue
    if (remote && !row.path.startsWith(plugin.prefix)) continue
    const match = plugin.filename.exec(row.path.split('/').at(-1))
    if (!match) continue
    if (typeof row.sha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(row.sha256) || !Number.isSafeInteger(row.size) || row.size < 1 || row.size > MAX) continue
    rows.push({ path: row.path, version: match[1], sha256: row.sha256, size: row.size })
  }
  return rows.sort((a, b) => compareVersions(b.version, a.version))[0]
}

async function giteeBytes(path, limit, signal) {
  let url = new URL(path, BASE)
  for (let n = 0; n < 4; n++) {
    const response = await fetch(url, { signal, redirect: 'manual' })
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel()
      url = new URL(response.headers.get('location'), url)
      if (url.protocol !== 'https:' || url.username || url.password || !['gitee.com', 'raw.giteeusercontent.com'].includes(url.host)) throw new Error('Gitee 下载地址无效')
      continue
    }
    if (!response.ok || Number(response.headers.get('content-length')) > limit) { await response.body?.cancel(); throw new Error(`Gitee 请求失败或文件过大（HTTP ${response.status}）`) }
    const chunks = []; let size = 0
    for await (const chunk of response.body) { size += chunk.length; if (size > limit) throw new Error('Gitee 响应过大'); chunks.push(chunk) }
    return Buffer.concat(chunks)
  }
  throw new Error('Gitee 重定向过多')
}

export function createPbnpmInstaller({ manager, profile, pbpkg, home, download = giteeBytes }) {
  const lifetime = new AbortController(), devCache = join(home, 'pbpkg', 'tarballs'), remoteCache = join(home, 'world', 'pbnpm')
  let installing = false, plan, cachedRemote
  async function installed() {
    const m = manager()
    if (!m?.listBundles || !m.inspect || !m.installBundle) throw new Error('当前 DSH 不支持插件安装')
    return unwrap(await m.listBundles())
  }
  function state(bundles, id) {
    const bundle = bundles.find(b => b.name === packageName(id) && b.installed)
    if (bundle && !bundle.version) throw new Error(`无法确定已安装的 ${id} 版本`)
    return { installedVersion: bundle?.version || null, enabled: bundle ? bundle.enabled !== false : null, saved: bundle?.source || '' }
  }
  function confirmState(bundles, item) {
    const current = state(bundles, item.id)
    if (current.installedVersion !== item.installedVersion || current.enabled !== item.enabled || current.saved !== item.saved)
      throw new Error(`${item.id} 安装状态已变化，请重试`)
  }
  async function choose(bundles, prepare, signal) {
    const selected = new Map()
    if (bundles.some(b => b.name === PBPKG && b.installed && b.enabled !== false)) {
      let registry
      try { registry = await pbpkg('sources', {}, signal) } catch { signal.throwIfAborted() }
      const sources = (registry?.sources || []).filter(s => s.type === 'local' || s.type === 'shared')
      const rank = s => Number(s.id === registry.activeSourceId) * 2 + Number(/开发|dev/iu.test(s.name))
      for (const source of sources.sort((a, b) => rank(b) - rank(a))) {
        if (selected.size === plugins.length) break
        try {
          const index = JSON.parse(await readFile(join(source.location, source.indexPath || 'index.json'), { encoding: 'utf8', signal }))
          for (const plugin of plugins) {
            if (selected.has(plugin.id)) continue
            const row = packageRow(index, plugin, false)
            if (!row) continue
            try {
              await stat(join(source.location, row.path))
              const artifact = prepare && await pbpkg('prepare', { sourceId: source.id, path: row.path }, signal)
              if (prepare && (artifact?.sha256 !== row.sha256 || artifact?.size !== row.size))
                throw new Error(`开发源的 ${plugin.id} 包已变更，请重试`)
              selected.set(plugin.id, { row, artifact, dir: devCache, source: `开发 pbpkg · ${source.name}` })
            } catch (e) { if (!missing(e)) throw e }
          }
        } catch (e) {
          signal.throwIfAborted()
          if (!missing(e) && !['EACCES', 'EPERM', 'ENETUNREACH', 'EHOSTUNREACH'].includes(e?.code)) throw e
        }
      }
    }
    if (selected.size < plugins.length) {
      if (prepare || !cachedRemote || cachedRemote.expires <= Date.now()) {
        const index = JSON.parse((await download('index.json', 2 * 1024 * 1024, signal)).toString('utf8'))
        cachedRemote = { index, expires: Date.now() + 60000 }
      }
      for (const plugin of plugins) {
        if (selected.has(plugin.id)) continue
        const row = packageRow(cachedRemote.index, plugin, true)
        if (!row) throw new Error(`开发源和 Gitee 均未找到 ${plugin.id} 插件包`)
        selected.set(plugin.id, { row, dir: remoteCache, source: 'Gitee 直连' })
      }
    }
    return plugins.map(({ id }) => ({ id, ...state(bundles, id), ...selected.get(id) }))
  }
  async function remoteArtifact({ id, row, dir }, signal) {
    const path = join(dir, `${row.sha256}.tgz`)
    try { await stat(path) } catch (e) {
      if (!missing(e)) throw e
      const bytes = await download(row.path, row.size, signal)
      if (bytes.length !== row.size || createHash('sha256').update(bytes).digest('hex') !== row.sha256) throw new Error(`Gitee ${id} 下载校验失败`)
      await mkdir(dir, { recursive: true }); const tmp = `${path}.${randomUUID()}.tmp`
      try { await writeFile(tmp, bytes, { flag: 'wx' }); await rename(tmp, path) } finally { await unlink(tmp).catch(e => { if (!missing(e)) throw e }) }
    }
    return { spec: fileSpec(path), sha256: row.sha256, size: row.size }
  }
  async function checkedSpec(selected, signal) {
    const name = packageName(selected.id), dir = profile()?.dir
    let saved = selected.saved
    if (dir && selected.installedVersion) saved = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8')).dependencies?.[name] || saved
    if (/^(?:link|workspace|portal):/iu.test(saved)) throw new Error(`${selected.id} 是开发目录链接，请先在插件管理中移除链接再安装`)
    const artifact = selected.artifact || await remoteArtifact(selected, signal)
    let cache = selected.dir
    let checked = await verifiedBundleArtifact(artifact, cache, name)
    if (checked.manifest.version !== selected.row.version) throw new Error(`${selected.id} 包版本与确认的版本不符`)
    // pnpm may skip an identical file: dependency. Alternate two durable, verified paths for the same digest.
    if (saved.startsWith('file:') && relative(resolve(dir || '.', saved.slice(5)), checked.spec.slice(5)) === '') {
      cache = join(remoteCache, 'reinstall'); await mkdir(cache, { recursive: true })
      const copy = join(await realpath(cache), `${artifact.sha256}.tgz`)
      try { await copyFile(checked.spec.slice(5), copy, constants.COPYFILE_EXCL) } catch (e) { if (e.code !== 'EEXIST') throw e }
      checked = await verifiedBundleArtifact({ ...artifact, spec: fileSpec(copy) }, cache, name)
    }
    const m = manager(), review = unwrap(await m.inspect(checked.spec, {}, signal))
    if (review?.status !== 'accepted') throw new Error(review?.reason || `DSH 拒绝安装 ${selected.id}`)
    return checked.spec
  }
  return { dispose() { lifetime.abort() }, async call(op, payload = {}, requestSignal) {
    const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(60000), ...(requestSignal ? [requestSignal] : [])])
    if (op === 'info' || op === 'prepare') {
      const bundles = await installed()
      let items
      try { items = await choose(bundles, op === 'prepare', signal) } catch (e) {
        if (op === 'prepare') throw e
        return { installing, error: e.message, packages: plugins.map(({ id }) => {
          const { installedVersion, enabled } = state(bundles, id)
          return { id, installedVersion, enabled }
        }) }
      }
      const packages = items.map(({ id, installedVersion, enabled, row, source }) => ({ id, installedVersion, enabled, version: row.version, source }))
      if (op === 'info') return { installing, packages }
      if (installing) throw new Error('正在安装，请稍后重试')
      const token = randomUUID()
      plan = { items, token, expires: Date.now() + 600000 }
      return { packages, token }
    }
    if (op !== 'install') throw new Error('不支持的安装操作')
    if (installing) throw new Error('正在安装，请勿重复提交')
    if (!plan || payload.confirmed !== true || payload.token !== plan.token || Date.now() > plan.expires) throw new Error('安装信息已过期，请重新选择')
    const { items } = plan
    plan = null
    installing = true
    const packages = []
    let restartRequired = false
    try {
      // Verify both archives and confirmation states before the first profile mutation.
      const specs = []
      for (const item of items) specs.push(await checkedSpec(item, signal))
      const bundles = await installed()
      for (const item of items) confirmState(bundles, item)
      for (const [i, item] of items.entries()) {
        try {
          if (i > 0) confirmState(await installed(), item)
          signal.throwIfAborted()
          const enabled = item.enabled ?? true, version = item.row.version
          const result = unwrap(await manager().installBundle(specs[i], { enabled, requestId: randomUUID(), expected: { name: packageName(item.id), version } }))
          if (!['applied', 'restart-required'].includes(result?.application)) throw new Error(result?.error?.diagnostic || result?.error?.message || result?.packageResult?.output?.slice(-1000) || result?.error?.code || 'DSH 未完成安装')
          packages.push({ id: item.id, installedVersion: version, enabled, version, source: item.source })
          restartRequired ||= result.application === 'restart-required'
        } catch (error) {
          const completed = packages.map(p => `${p.id} v${p.version} 已安装`).join('，')
          throw new Error(`${completed ? completed + '。' : ''}${item.id} 安装失败：${error.message}`)
        }
      }
      return { packages, restartRequired }
    } finally { installing = false }
  } }
}
