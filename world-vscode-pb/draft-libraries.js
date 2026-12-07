import {copyFile,link,lstat,mkdir,mkdtemp,open,readdir,realpath,rename,rm,writeFile} from 'node:fs/promises'
import {basename,dirname,extname,join,relative,resolve} from 'node:path'
import {openLibrary} from '../vendor/pbl-reader.js'
import bodies from './draft-bodies.json' with {type:'json'}
import {pbPythonRuntime} from './pb-actions.js'

const missing = e => e.code==='ENOENT'
const nameRE=/^[a-z_\u4e00-\u9fff][a-z0-9_\u4e00-\u9fff]{0,39}$/i
function name(input,library) {
  const raw=typeof input==='string' ? input.trim() : ''
  const value=library ? raw.replace(/\.pbl$/i,'') : raw
  if (!nameRE.test(value) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(value)) throw Error('名称限 1–40 个字母、中文、数字或下划线，不能以数字开头，也不能使用系统保留名。')
  return value.toLowerCase()+(library?'.pbl':'')
}
async function safeDir(path) {
  const st=await lstat(path)
  if (!st.isDirectory() || relative(path,await realpath(path))!=='') throw Error('草稿路径不是普通目录，或经过重定向。')
}
async function directory(project,create=false) {
  if(!Number.isSafeInteger(project.pbVersion)||project.pbVersion<1)throw Error('请先设置工程 PB 版本。')
  const root=resolve(project.root); await safeDir(root)
  let path=root
  for(const part of ['.world-pbl-drafts',String(project.pbVersion)]) {
    path=join(path,part)
    if(create) await mkdir(path).catch(e=>{if(e.code!=='EEXIST')throw e})
    await safeDir(path)
  }
  return path
}
export async function listDrafts(project) {
  if(!Number.isSafeInteger(project.pbVersion)||project.pbVersion<1)return []
  try {
    const dir=await directory(project)
    return (await readdir(dir,{withFileTypes:true})).filter(e=>e.isFile() && /\.pbl$/i.test(e.name) && nameRE.test(e.name.slice(0,-4))).map(e=>e.name).sort()
  }catch(e){if(missing(e))return [];throw e}
}
const stamp=st=>`${st.dev}:${st.ino}:${st.size}:${st.mtimeNs}:${st.ctimeNs}`
async function inspect(path,signal) {
  const before=await lstat(path,{bigint:true})
  if (!before.isFile() || before.nlink!==1n) throw Error('草稿库不是独立的普通文件。')
  const file=await open(path,'r')
  try {
    const io={stat:async()=>{const st=await file.stat({bigint:true});return {type:'file',size:Number(st.size),version:stamp(st)}},
      readByteRange:async(_, {offset,length})=>{const b=Buffer.alloc(length);const {bytesRead}=await file.read(b,0,length,offset);return b.subarray(0,bytesRead)}}
    const index=await openLibrary(io,{displayPath:basename(path)},{FsError:Error,maxIndexNodes:4096,maxEntries:20000},signal)
    if(index.version!==stamp(before))throw Error('草稿库已变化，请刷新。')
    return {objects:[...index.entries.keys()].sort(),version:index.version}
  }finally{await file.close()}
}
export async function draftInfo(project,library,signal) {
  const path=join(await directory(project),name(library,true));return {...await inspect(path,signal),path}
}
export async function editDraft(op,project,payload,exe,execute,signal) {
  if(process.platform!=='win32')throw Error('创建和编译 PBL 需要 Windows PB 运行环境。')
  const create=op==='draft-create', replace=op==='draft-save', library=name(payload.library,true)
  const tpl=payload.template
  if (!create && !replace && (typeof tpl!=='string'||!Object.hasOwn(bodies,tpl))) throw Error('请选择内置模板。')
  const ext=create?'':extname(replace?payload.object:tpl).toLowerCase()
  const object=create?null:name(replace?basename(payload.object,extname(payload.object)):payload.object,false)
  if (replace && !/^\.sr[adfmqsuwpjx]$/i.test(ext)) throw Error('不是草稿库对象。')
  const objectFile=create?null:object+ext
  const dir=await directory(project,create), path=join(dir,library)
  const before=create?null:await inspect(path,signal)
  if(create && await lstat(path).catch(e=>{if(!missing(e))throw e})) throw Error('同名草稿库已存在，不会覆盖。')
  if(replace){
    if(!before.objects.includes(objectFile))throw Error('草稿对象已不存在。')
    await payload.verify()
  }else if(before?.objects.some(entry=>entry.slice(0,-4).toLowerCase()===object)) throw Error('库内已有同名对象，不会覆盖。')
  const temp=await mkdtemp(join(dir,'.compile-')), staged=join(temp,'draft.pbl')
  try {
    let result
    if(create) result=await execute([pbPythonRuntime(),'-I','-B',join(import.meta.dirname,'pb-empty-library.py'),String(project.pbVersion)],temp)
    else {
      await copyFile(path,staged)
      const src=join(temp,objectFile)
      const body=replace?payload.content:`$PBExportHeader$${objectFile}\r\n`+bodies[tpl].replaceAll(tpl.slice(0,-4),object)
      await writeFile(src,body.replace(/\r?\n/g,'\r\n'),{flag:'wx'})
      // No --pbt: all built-in templates depend only on system types. Never give ORCA the business libraries.
      result=await execute([exe,'pbl','import',staged,src,'--pb-version',String(project.pbVersion),'--ensure-runtime'],temp)
    }
    if(!result.success) throw Error(result.output||`PBORCA 退出码 ${result.exitCode}`)
    const {objects}=await inspect(staged,signal)
    const indexed=new Set(objects)
    if(create ? objects.length!==0 : !indexed.has(objectFile) || objects.length!==before.objects.length+(replace?0:1) || !before.objects.every(o=>indexed.has(o))) throw Error('编译回读校验失败，未写入草稿库。')
    if (replace) await payload.verify()
    signal.throwIfAborted();await safeDir(dir)
    if(create) await link(staged,path).catch(e=>{if(e.code==='EEXIST')throw Error('同名草稿库已存在，不会覆盖。');throw e})
    else {if(stamp(await lstat(path,{bigint:true}))!==before.version)throw Error('编译期间草稿库已变化，请刷新。');await rename(staged,path)}
    return {library,objects}
  }finally{
    if(dirname(temp)===dir && relative(temp,await realpath(temp))==='') await rm(temp,{recursive:true,force:true,maxRetries:3,retryDelay:100})
  }
}
