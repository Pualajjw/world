import {basename,dirname,isAbsolute,join} from 'node:path'
import {lstat,mkdtemp,writeFile,unlink,rmdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {encodeGbk} from './vscode-gbk.js'
const LIMIT = 16 * 1024 * 1024
const clean = async path => { await unlink(path).catch(()=>{}); await rmdir(dirname(path)).catch(()=>{}) }
export function createFileTransfers(host,fs,zip) {
  const retained = []; let copying=false
  function pbOwner(target) {
    const shared=Object.getOwnPropertyDescriptor(host,Symbol.for('@local/dsh-pbnpm/filesystem'))?.value
    for (const record of shared?.records?.values() ?? []) if (record.overlay.isVirtual(target)) return record
  }
  async function bytes(target,signal) {
    const before=await fs.stat(target,signal)
    if (before?.type!=='file' || before.size>LIMIT) throw Error('只支持下载或导出不超过 16 MiB 的文件。')
    const data=await fs.readBytes(target,signal,LIMIT), path=fs.processPath(target)
    if (before.version!==(await fs.stat(target,signal))?.version) throw Error('文件在复制期间发生变化，请重试。')
    return /\.(?:pbl|pbd)[\\/][^\\/]+\.sr\w$/i.test(path) && pbOwner(target) ? encodeGbk(new TextDecoder('utf-8',{fatal:true}).decode(data)) : data
  }
  function filename(target) {
    const name=basename(fs.processPath(target)); if (!name || name==='.' || name==='..' || /[\\/\x00-\x1f]/.test(name)) throw Error('文件名无效。'); return name
  }
  function physical(target,reveal) {
    const path=fs.processPath(target)
    if (zip?.isMember(target)) return reveal ? zip.physical(target) : null
    const record=pbOwner(target)
    if (record) {
      const library= /\.(pbl|pbd)$/i.test(path) ? path : dirname(path)
      return reveal ? record.config.projects?.library?.(library)?.path ?? library : null
    }
    return target.targetKey===path && host.processPathFromHostPath?.(path)===path ? path : null
  }
  return {
    async download(target,signal) {return {name:filename(target),data:(await bytes(target,signal)).toString('base64')}},
    async native(op,{target,entry},signal,run) {
      if (op==='copy' && entry.type!=='file') throw Error('请选择文件，而不是目录。')
      const path=physical(target,op==='reveal')
      if (path) {
        const st=isAbsolute(path) && await lstat(path); if (!(st?.isFile() || (op==='reveal' && st?.isDirectory()))) throw Error('该项目没有可用的本机文件。')
        return run(op,path,signal)
      }
      if (op==='reveal') throw Error('这是虚拟路径，没有可在系统文件管理器中显示的位置。')
      if (copying) throw Error('正在复制另一个文件，请稍后再试。'); copying=true
      let dir, file
      try {
        const name=filename(target)
        if (process.platform === 'win32' && (/[<>:"|?*]|[. ]$/.test(name) || /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/iu.test(name))) throw Error('该文件名不能安全导出到 Windows。')
        const data=await bytes(target,signal); signal.throwIfAborted()
        dir=await mkdtemp(join(tmpdir(),'dsh-world-clipboard-')); file=join(dir,name)
        await writeFile(file,data,{flag:'wx',mode:0o600}); const message=await run(op,file,signal)
        retained.push(file); file=null; if (retained.length>4) await clean(retained.shift()); return message
      } finally { copying=false; if (file) await clean(file) }
    }, async dispose(){await Promise.all(retained.splice(0).map(clean))}
  }
}
