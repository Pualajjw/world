/** Physical ordinary files beside the target and inside its workspace, not PB overlay entries. */
import { readdir, realpath } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

const fold = s => process.platform === 'win32' ? s.toLowerCase() : s
const key = p => fold(resolve(p))
const internal = name => /^(?:\.world-pbl-drafts|\.pbnpm(?:-pbd)?-project\.json)$/iu.test(name)
const contains = (parent, path) => {
  const rel = relative(parent,path)
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..'+sep)
}
export function createOtherFiles({roots,sessionOf}) {
  return {async call(op,payload,signal) {
    if (op !== 'other-files') throw Error('未知文件分类。')
    await sessionOf(payload,signal,'WORLD_PB_SESSION',true)
    const p = await roots.project(payload.root,signal)
    if (!p) throw Error('未找到已登记的 PB 工程。')
    const workspace = resolve(p.root), original = dirname(p.pbtPath)
    const excluded = new Set([p.pbtPath,...p.mounts.map(m=>m.path)].map(key))
    const targets = [{dir:workspace,origin:'工作空间'}]
    if (key(workspace)!==key(original)) targets.push({dir:original,origin:'工程目录'})
    // A workspace normally lives inside the original directory. The more specific base always owns it.
    targets.sort((a,b)=>b.dir.length-a.dir.length)
    const rootPaths=new Set(targets.map(t=>key(t.dir)))
    async function one(base,dir) {
      const parts=relative(base.dir,dir).split(sep).filter(Boolean)
      if (parts.some(internal) || parts.some((_,i)=>excluded.has(key(resolve(base.dir,...parts.slice(0,i+1)))))) throw Error('该目录不属于其他文件。')
      const path=await realpath(dir)
      if (parts.length && fold(relative(await realpath(base.dir),path))!==fold(relative(base.dir,dir))) throw Error('不展开重定向的目录。')
      signal?.throwIfAborted()
      const children=await readdir(path,{withFileTypes:true})
      return children.flatMap(item=>{
        if (internal(item.name) || !(item.isFile() || item.isDirectory())) return []
        const file=join(dir,item.name), id=key(file)
        if (excluded.has(id) || rootPaths.has(id)) return []
        return [{name:item.name,type:item.isDirectory()?'directory':'file',path:file,origin:base.origin}]
      })
    }
    let entries
    if (payload.directory==null || payload.directory==='') {
      entries=(await Promise.all(targets.map(base=>one(base,base.dir)))).flat()
      const seen=new Set(), duplicate=new Set()
      for(const e of entries){const n=fold(e.name); if(seen.has(n))duplicate.add(n);seen.add(n)}
      for(const e of entries) if(duplicate.has(fold(e.name))) e.note=e.origin
    }else{
      const dir=payload.directory, base=typeof dir==='string' && isAbsolute(dir) && targets.find(t=>contains(t.dir,dir))
      if (!base) throw Error('只能列出当前工程和工作空间内的目录。')
      entries=await one(base,resolve(dir))
    }
    signal?.throwIfAborted()
    entries.sort((a,b)=>a.type===b.type?a.name.localeCompare(b.name)||a.path.localeCompare(b.path):a.type==='directory'?-1:1)
    return {entries}
  }}
}
