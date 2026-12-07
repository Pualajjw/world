import { join } from 'node:path'
import { encodeGbk } from '../vscode-gbk.js'
import { importBody, sourceLimit } from './import-source-format.js'

// Use the same overlay, compiler, optimistic versions and Git mirror as editor saves.
// In particular, never fall back to writing a loose file under the virtual workspace.
export async function importProjectSource(ctx, {project, roots, policy, writableRoots, payload, signal}) {
  const {library, name, source, version} = payload
  const matches = typeof library === 'string' && /^[^<>:"/\\|?*\x00-\x1f]+\.pbl$/i.test(library) &&
    project.pblMounts?.filter(lib => lib.name.toLowerCase() === library.toLowerCase())
  if (project.kind !== 'pbt' || matches?.length !== 1) throw Error('请选择当前 PB 工程中已登记的 PBL 库。')
  if (typeof source !== 'string' || Buffer.byteLength(source) > sourceLimit) throw Error('请选择不超过 16 MiB 的对象源码。')
  const content = importBody(name,source), path = join(project.root,matches[0].name,name)
  const fs = ctx.fs, target = await fs.resolve(path,{signal})
  const records = Object.getOwnPropertyDescriptor(fs,Symbol.for('@local/dsh-pbnpm/filesystem'))?.value?.records
  const record = records?.get(project.plugin)
  if (!record?.overlay.isVirtual(target)) throw Error('PBL 库未挂载，不能导入到普通文件夹。')
  if (policy.mode !== 'danger-full-access') {
    const allowed = policy.mode === 'workspace-write' && await Promise.all(writableRoots(policy).map(p => fs.resolve(p,{signal})))
    if (!allowed || !allowed.some(p => fs.contains(p,target))) throw Error('目标库不在会话可写范围内。')
  }
  if (project.pbVersion <= 90) encodeGbk(content) // Reject lossy conversion before handing text to ANSI PBORCA.
  const info = await fs.stat(target,signal)
  if (info && info.type !== 'file') throw Error('目标不是库中的对象。')
  if (!version && info) return {confirmVersion:info.version}
  if (version && info?.version !== version) throw Error('确认后库已变化，请重新检查再导入。')
  const expected = info ? {kind:'replaceIfVersion',version} : {kind:'createIfAbsent'}
  const write = () => fs.writeText(target,content,expected,signal,policy)
  if (record.overlay.mirrorsProjectSource) await write()
  else await roots.saveSource({path, beforeSource:info ? await fs.readText(target,signal) : null, content,policy,signal,write})
  return {path, name}
}
