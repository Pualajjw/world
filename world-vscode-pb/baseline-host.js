// A session/project snapshot is private to World, not a repository in the user's project.
// Capture open handles first (PBL saves replace files atomically), copy one library at a
// time in the background, and publish the manifest last. Never index/export on open.
import {createHash, randomUUID} from 'node:crypto'
import {open,readFile,writeFile,readdir,stat,statfs,mkdir,mkdtemp,cp,rm,rename} from 'node:fs/promises'
import {basename,dirname,isAbsolute,join,resolve} from 'node:path'
import {homedir} from 'node:os'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {createTwoFilesPatch} from 'diff'
import {openLibrary,sourceName} from '../../pbnpm/pbl.js'
import {encodeGbk} from '../vscode-gbk.js'
import {pbPythonRuntime} from './pb-actions.js'
const exec=promisify(execFile), hash=s=>createHash('sha256').update(s).digest('hex')
const key=p=>process.platform==='win32' ? resolve(p).toLowerCase() : resolve(p)
const clean=s=>s.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n')
const stamp=s=>`${s.dev}:${s.ino}:${s.size}:${s.mtimeNs}`
const regular=async p=>{try {return stamp(await stat(p,{bigint:true}))} catch(e){if(e.code==='ENOENT')return null;throw e}}
const leaf=s=>typeof s==='string' && !/[<>:"/\\|?*\x00-\x1f]/u.test(s)
const stub=(i,p)=>`${i}/${basename(p)}`
const tick=()=>new Promise(r=>setImmediate(r))

async function capture(dir, project, signal, commitId) {
  const handles=[], libs=[];let bytes=0n
  try {
    await mkdir(dir,{recursive:true})
    for (const {name,path} of project.mounts) {
      signal.throwIfAborted()
      let fd
      try {fd=await open(path,'r')} catch(error) {
        // A registered library deleted since opening contributes deletions to a commit.
        if(commitId && error.code==='ENOENT')continue
        throw error
      }
      handles.push(fd)
      const st=await fd.stat({bigint:true}); if (!st.isFile()) throw Error(`库不是文件：${name}`)
      bytes+=st.size; libs.push({name,stamp:stamp(st),file:stub(libs.length,path)})
    }
    const disk=await statfs(dir,{bigint:true})
    if(bytes+16n*1024n*1024n>disk.bavail*disk.bsize)throw Error('临时基线缓存的可用空间不足。')
    const buf=Buffer.allocUnsafe(1024*1024)
    for (const [i,fd] of handles.entries()) {
      await mkdir(dirname(join(dir,libs[i].file)),{recursive:true})
      const dest=await open(join(dir,libs[i].file),'w',0o600)
      try { for (;;) {
        signal.throwIfAborted()
        const {bytesRead:n}=await fd.read(buf,0,buf.length,null); if (!n) break
        for(let off=0;off<n;) off+=(await dest.write(buf,off,n-off,null)).bytesWritten
      }} finally {await dest.close()}
      if (stamp(await fd.stat({bigint:true}))!==libs[i].stamp) throw Error(`建立基线期间 ${libs[i].name} 被原地修改，未使用不一致的快照。`)
    }
    // Relative names let the PBD decompiler resolve types against frozen dependencies.
    if(libs.some(l=>/\.pbd$/i.test(l.name)))await writeFile(join(dir,'context.pbt'),encodeGbk(`appname "baseline";\napplib "${libs[0]?.file || ''}";\nLibList "${libs.map(l=>l.file).join(';')}";\n`))
    const data={id:commitId || randomUUID(),libs,pbVersion:project.pbVersion,pcodeVersion:project.pcodeVersion || 0}
    await writeFile(join(dir,'pending.json'),JSON.stringify(data)); signal.throwIfAborted()
    await rename(join(dir,'pending.json'),join(dir,'manifest.json')); return data
  } finally { await Promise.all(handles.map(fd=>fd.close())) }
}

async function pbl(path,name,signal) {
  const fd=await open(path,'r')
  try {
    const st=await fd.stat(), info={type:'file',size:st.size,version:'snapshot'}
    const snapshot=st.size<=(name ? 8 : 128)*1024*1024 ? await fd.readFile({signal}) : null
    const lib=await openLibrary({snapshot,stat:()=>info,readByteRange:async(_, {offset,length})=>{
      const b=Buffer.allocUnsafe(length), r=await fd.read(b,0,length,offset);return b.subarray(0,r.bytesRead)
    }},{displayPath:path},{FsError:Error,maxEntries:100000,maxIndexNodes:16384,maxSourceBytes:16*1024*1024},signal)
    if(name){ const e=lib.entries.get(name.toLowerCase());return e ? clean(await lib.source(e)) : '' }
    const rows=[]; let until=performance.now()+5
    for(const e of lib.entries.values()) {
      rows.push([e.name,hash(clean(await lib.source(e)))])
      if(performance.now()>until){await tick();signal.throwIfAborted();until=performance.now()+5}
    }
    return rows
  } finally {await fd.close()}
}

const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
const revisionDir=(dir,id)=>id ? join(dir,'rev-'+id) : dir
const cache=(dir,base)=>({dir,base,indexes:new Map(),changes:new Map(),sources:new Map(),chars:0})
const headInfo=e=>({id:e.head.base.id,canUndo:e.history.length>0})
const removeTree=dir=>rm(dir,{recursive:true,force:true,maxRetries:4})
async function loadSnapshot(dir,id) {
  const path=revisionDir(dir,id), data=JSON.parse(await readFile(join(path,'manifest.json'),'utf8'))
  if(!uuid.test(data.id) || (id && data.id!==id) || !Array.isArray(data.libs) || data.libs.some((l,i)=>!leaf(l.name) || !l.file.startsWith(i+'/') || !leaf(l.file.slice((''+i).length+1)) || !/\.(pbl|pbd|exe)$/i.test(l.file)))throw Error('临时基线清单损坏。')
  return cache(path,data)
}

async function readHistory(dir) {
  let history
  try { history=JSON.parse(await readFile(join(dir,'history.json'),'utf8')) }
  catch(error) { if(error.code==='ENOENT')return []; throw error }
  if(!Array.isArray(history) || history.some(id=>typeof id!=='string' || !uuid.test(id)))throw Error('基线提交记录损坏。')
  return history
}

// Import a published snapshot left by a previous standalone window, including its undo stack.
async function importWindowBaseline(home,dir,p) {
  if(await regular(join(dir,'manifest.json')))return
  const previous=Array.isArray(p.previousWindows) ? p.previousWindows.filter(id=>typeof id==='string' && /^editor-\d+$/.test(id)) : []
  for(const session of new Set([p.sessionId,...previous,'editor-1'])) {
    const old=join(home,hash(JSON.stringify([session,key(p.root)])))
    if(!await regular(join(old,'manifest.json')))continue
    const stage=await mkdtemp(join(home,'import-'))
    try {
      await cp(old,stage,{recursive:true})
      await loadSnapshot(stage,(await readHistory(stage)).at(-1))
      await rename(stage,dir)
    } finally {await removeTree(stage)}
    return
  }
}

export function createPbBaselines(ctx,{roots,sessionOf,home=join(process.env.DSH_HOME || join(homedir(),'.dsh'),'world','pb-baselines-v1'),python=pbPythonRuntime,compiledIndex,withProjectLock}) {
  const entries=new Map(), removals=new Map(), pending=new Set(), lifetime=new AbortController()
  const init=(dir,loadProject)=>{
    let e=entries.get(dir); if(e)return e
    e={ctrl:new AbortController(),history:[],readers:new Set(),writing:null}; entries.set(dir,e)
    const signal=AbortSignal.any([lifetime.signal,e.ctrl.signal])
    e.ready=(async()=>{await removals.get(dir); signal.throwIfAborted()
      const project=await loadProject(signal);signal.throwIfAborted()
      if(!project?.mounts)throw Error('未找到登记的工程库。')
      e.history=await readHistory(dir)
      try {e.head=await loadSnapshot(dir,e.history.at(-1))} catch(err){
        if(e.history.length || err.code!=='ENOENT')throw err
        if(!project.mounts.length)throw Error('未找到登记的工程库。')
        try {e.head=cache(dir,await capture(dir,project,signal))} catch(error) {await removeTree(dir);throw error}
      }
      // An interrupted capture/undo can leave an unreferenced revision, never a partial head.
      const keep=new Set(e.history)
      for(const name of await readdir(dir))if(name.startsWith('rev-') && uuid.test(name.slice(4)) && !keep.has(name.slice(4)))await removeTree(join(dir,name))
    })();e.ready.catch(()=>{if(entries.get(dir)===e)entries.delete(dir)});return e
  }
  async function rows(e,file,path,version,signal) {
    if (!version) return new Map()
    const cached=e.indexes.get(path);if(cached?.version===version)return cached.rows
    const list=file.name.toLowerCase().endsWith('.pbl') ? await pbl(path,null,signal) : compiledIndex ? await compiledIndex(path,signal,true) : JSON.parse((await exec(python(),['-I','-B',join(import.meta.dirname,'pb-baseline-index.py'),path],{signal,windowsHide:true,timeout:120000,maxBuffer:32*1024*1024})).stdout)
    const map=new Map(list.map(([name,sha,binary])=>[name.toLowerCase(),{name,sha,binary}]))
    signal.throwIfAborted(); e.indexes.set(path,{version,rows:map}); return map
  }
  async function query(op,p,project,e,signal) {
    const {dir,base}=e
    const old=new Map(base.libs.map(l=>[l.name.toLowerCase(),l])), now=new Map(project.mounts.map(l=>[l.name.toLowerCase(),l]))
    if(op==='status') {
      const files=[]
      for(const k of new Set([...old.keys(),...now.keys()])) {
        signal.throwIfAborted();const a=old.get(k),b=now.get(k),v=b && (b.snapshotStamp ?? await regular(b.path))
        if(a && v===a.stamp)continue
        const cached=e.changes.get(k);if(cached && cached.version===v && cached.path===b?.path){for(const f of cached.files)files.push(f);continue}
        const start=files.length
        const before=a ? await rows(e,a,join(dir,a.file),a.stamp,signal) : new Map()
        const after=b ? await rows(e,b,b.path,v,signal) : new Map()
        if(b && !b.snapshotStamp && v!==await regular(b.path))throw Error('库正在变化，请刷新源代码管理。')
        for(const n of new Set([...before.keys(),...after.keys()])) {
          const x=before.get(n),y=after.get(n); if(x?.sha===y?.sha)continue
          const path=`${(b||a).name}/${(y||x).name}`
          files.push({path,open:y ? path : '',worktree:!x?'A':!y?'D':'M',unstaged:true})
        }
        e.changes.set(k,{version:v,path:b?.path,files:files.slice(start)})
      }
      return {files:files.sort((a,b)=>a.path.localeCompare(b.path))}
    }
    const parts=typeof p.path==='string' && p.path.split('/');if(!parts || parts.length!==2 || !parts.every(leaf) || !sourceName(parts[1]))throw Error('无效的库对象。')
    const [lib,name]=parts,k=lib.toLowerCase(),a=old.get(k),b=now.get(k)
    if(!a && !b) {
      // A diff tab can outlive a library removed from the project and then committed.
      if(op==='diff' && p.draft==null && /\.pb[ld]$/i.test(lib))return {patch:'',truncated:false}
      throw Error('不属于当前工程的库。')
    }
    async function original(){
      if(!a)return '';const path=join(dir,a.file)
      if(/\.pbl$/i.test(a.name))return pbl(path,name,signal)
      const config=Object.getOwnPropertyDescriptor(ctx.fs,Symbol.for('@local/dsh-pbnpm/filesystem'))?.value?.records.get(project.plugin)?.config
      const obj=(await rows(e,a,path,a.stamp,signal)).get(name.toLowerCase());if(!obj)return ''
      if(!config?.python)throw Error('未安装 PBD 源码提供程序。')
      return clean(await config.python.execute({operation:'source',path,binary:obj.binary,project:join(dir,'context.pbt'),pbVersion:base.pbVersion,pcodeVersion:base.pcodeVersion,runtimeDir:config.pbRuntimeRoot,maxSourceBytes:config.maxSourceBytes,workDir:config.compileWorkDir},signal))
    }
    const object=p.path.toLowerCase()
    let before=e.sources.get(object)
    if(before===undefined) {
      before=await original();signal.throwIfAborted()
      if(before.length<=4*1024*1024 && !e.sources.has(object)) {
        e.sources.set(object,before);e.chars+=before.length
        while(e.sources.size>24 || e.chars>4*1024*1024) {const first=e.sources.keys().next().value;e.chars-=e.sources.get(first).length;e.sources.delete(first)}
      }
    }
    if(op==='source')return {source:before}
    if(op!=='diff')throw Error('未知的基线操作。')
    let after=''
    if(p.draft!=null) {
      if(typeof p.draft!=='string' || Buffer.byteLength(p.draft)>16*1024*1024)throw Error('草稿超过差异预览上限。')
      after=clean(p.draft)
    } else if(b && await regular(b.path)) {
      const target=await ctx.fs.resolve(join(project.root,b.name,name),{signal})
      if(await ctx.fs.stat(target,signal))after=clean(await ctx.fs.readText(target,signal))
    }
    const patch=before===after?'':createTwoFilesPatch('a/'+p.path,'b/'+p.path,before,after,'','',{timeout:150,maxEditLength:30000})
    if(patch==null)throw Error('对象差异过大，无法生成文本补丁。')
    return {patch:patch.slice(0,512*1024),truncated:patch.length>512*1024}
  }
  async function changeHead(op,p,entry,dir,signal) {
    const previous=entry.head
    let next,history,created
    try {
      if(op==='undo') {
        if(!entry.history.length)throw Error('没有可撤销的临时基线提交。')
        history=entry.history.slice(0,-1); next=await loadSnapshot(dir,history.at(-1))
      } else {
        const project=await roots.project(p.root,signal)
        if(!project?.mounts)throw Error('工程不再可用。')
        const id=randomUUID();created=revisionDir(dir,id)
        next=cache(created,await capture(created,project,signal,id))
        // Compare exactly what will be published, not the potentially changing live libraries.
        const mounts=next.base.libs.map(l=>({name:l.name,path:join(created,l.file),snapshotStamp:l.stamp}))
        const status=await query('status',p,{mounts},cache(previous.dir,previous.base),signal)
        if(!status.files.length)throw Error('没有可提交的已保存对象更改。')
        history=[...entry.history,id]
      }
      await writeFile(join(dir,'history.pending'),JSON.stringify(history));signal.throwIfAborted()
      await rename(join(dir,'history.pending'),join(dir,'history.json'))
      entry.head=next;entry.history=history;created=null
      if(op==='undo') {
        // Allow in-flight diffs against the retired snapshot to finish before removing it.
        await Promise.allSettled([...entry.readers]);await removeTree(previous.dir).catch(()=>{})
      }
      return headInfo(entry)
    } finally {if(created)await removeTree(created)}
  }
  async function operate(op,p,requestSignal,dir,project) {
    if(op==='forget') {
      const e=entries.get(dir);e?.ctrl.abort();entries.delete(dir)
      const prior=removals.get(dir)
      const job=(async()=>{await prior; if(e)await Promise.allSettled([e.ready,e.writing,...e.readers]); await removeTree(dir)})()
      removals.set(dir,job);try{await job}finally{if(removals.get(dir)===job)removals.delete(dir)};return {}
    }
    const e=op==='open' || withProjectLock ? init(dir,s=>project || roots.project(p.root,s)) : entries.get(dir);if(!e)throw Error('临时基线未打开。')
    await e.ready
    const signal=AbortSignal.any([requestSignal || lifetime.signal,lifetime.signal,e.ctrl.signal]);signal.throwIfAborted()
    if(op==='open')return headInfo(e)
    // Status is also the discovery path for a head changed by another window.
    const info=headInfo(e)
    if(op!=='status' && p.id!==info.id)throw Error('工程临时基线已切换，请刷新后重试。')
    if(op==='commit' || op==='undo') {
      if(e.writing)throw Error('正在更新临时基线，请稍后重试。')
      e.writing=changeHead(op,p,e,dir,signal)
      try {return await e.writing} finally {e.writing=null}
    }
    const head=e.head
    const job=(async()=>{
      const current=project || await roots.project(p.root,signal)
      if(!current?.mounts)throw Error('工程不再可用。')
      const value=await query(op,p,current,head,signal)
      return op==='status' ? {...info,...value} : value
    })()
    e.readers.add(job);try{return await job}finally{e.readers.delete(job)}
  }
  async function projectOperation(op,p,requestSignal) {
    if(op==='forget')return {}
    const signal=op==='open' ? lifetime.signal : requestSignal || lifetime.signal
    const project=await roots.project(p.root,signal)
    if(!project?.pbtPath)throw Error('未找到登记的工程。')
    const dir=join(home,hash(key(project.pbtPath)))
    await mkdir(home,{recursive:true})
    // Other standalone processes may open, commit or undo the same PBT. Hold the
    // lock through reads too, so undo cannot remove a revision underneath a diff.
    return withProjectLock(dir,async()=>{
      const cached=entries.get(dir)
      if(cached) {
        if((await readHistory(dir)).at(-1)!==cached.history.at(-1))entries.delete(dir)
      } else await importWindowBaseline(home,dir,p)
      const value=await operate(op,p,requestSignal,dir,project)
      // Keep only recent decoded indexes in memory. Their snapshots stay on disk.
      const entry=entries.get(dir)
      if(entry) {
        entries.delete(dir); entries.set(dir,entry)
        if(entries.size>8)entries.delete(entries.keys().next().value)
      }
      return value
    },{signal,waitMs:120000})
  }
  return {async call(op,p,requestSignal){
    await sessionOf(p,requestSignal,'WORLD_PB_BASELINE',true)
    if(!p.root || !isAbsolute(p.root))throw Error('无效的工程路径。')
    if(!withProjectLock)return operate(op,p,requestSignal,join(home,hash(JSON.stringify([p.sessionId,key(p.root)]))))
    const job=projectOperation(op,p,requestSignal)
    pending.add(job);try{return await job}finally{pending.delete(job)}
  },async dispose(){
    if(withProjectLock)await Promise.allSettled(pending)
    lifetime.abort(); entries.clear()
  }}
}
