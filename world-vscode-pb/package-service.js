/** Native pbnpm owns both the target and pbnpm.lock. Never run in the virtual mount. */
import { lstat, open, realpath, stat } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, win32 } from 'node:path'

import {listDrafts,draftInfo,editDraft} from './draft-libraries.js'

const MAX_LOCK = 8 * 1024 * 1024
const key = path => process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path)
const registered = fs => Object.getOwnPropertyDescriptor(fs, Symbol.for('@local/dsh-pbnpm/filesystem'))?.value?.records
const plainName = /^[\p{L}\p{N}_][\p{L}\p{N}_. +@-]*$/u
async function readLock(dir, fileOwner) {
  const path = join(dir, 'pbnpm.lock')
  let handle
  try {
    if (!(await lstat(path)).isFile()) throw Error('pbnpm.lock 不是普通文件。')
    handle = await open(path, 'r')
    const { size } = await handle.stat()
    if (size > MAX_LOCK) throw Error('pbnpm.lock 超过 8 MiB，请检查安装记录。')
    const buffer = Buffer.alloc(size)
    let pos = 0
    while (pos < size) { const {bytesRead} = await handle.read(buffer, pos, size-pos, pos); if (!bytesRead) break; pos += bytesRead }
    const bytes = buffer.subarray(0,pos)
    let text
    try { text = new TextDecoder('utf-8',{fatal:true}).decode(bytes) } catch { text = new TextDecoder('gbk').decode(bytes) }
    const packages = []; let row
    for (const raw of text.split('\n')) {
      const line = raw.trim()
      if (line.startsWith('[')) {
        const name = /^\[package (.+)\]$/.exec(line)?.[1]?.trim()
        row = name ? { name, tag:'', pbVersion:'', dependencies:[] } : null
        if (row) {
          if (packages.length>=10000) throw Error('安装记录超过 10000 条，请检查 pbnpm.lock。')
          packages.push(row)
        }
      } else if (row) {
        const eq = line.indexOf('='); if (eq < 1) continue
        const field = line.slice(0,eq).trim(), value = line.slice(eq+1).trim()
        if (field === 'tag') row.tag = value
        if (field === 'pb_version') row.pbVersion = value
        if (field === 'dependencies') row.dependencies = value.split(';').map(s=>s.trim()).filter(Boolean)
        if (fileOwner === row.name && field === 'files') row.files = value.split(';').map(s=>s.trim()).filter(Boolean)
      }
    }
    return packages
  } catch (error) { if (error.code === 'ENOENT') return []; throw error }
  finally { await handle?.close() }
}

function sourceValue(input) {
  if (typeof input !== 'string' || !input.trim() || input.length > 2048) throw Error('请输入包名、HTTP(S) 仓库 URL 或本地路径。')
  const value = input.trim()
  if (/^https?:\/\//i.test(value)) {
    const url = new URL(value)
    if (!url.username && !url.password && /^[\w.:/\-~@\p{L}\p{N}]+$/u.test(value)) return value
    throw Error('请使用不含凭据、查询参数或特殊字符的仓库 URL。')
  }
  if (/^[-.]$|^-|^[\w+.-]+:\/\//.test(value) || /[\x00-\x1f"<>|;&`$%!^*?]/.test(value)) throw Error('无效的包名或本地路径。')
  return value
}

async function checkRemoval(dir, target, name) {
  const entry = (await readLock(dir,name)).find(row=>row.name===name)
  if (!entry) throw Error('该包已不在安装记录中，请刷新。')
  const checked = new Set()
  const local = async file => {
    if (isAbsolute(file) || win32.isAbsolute(file) || /[:\x00-\x1f]/.test(file) || file.split(/[\\/]/).some(s=>s==='..')) throw Error('安装记录包含不安全的文件路径。')
    const path = resolve(dir,file), rel = relative(dir,path)
    if (!rel || rel.startsWith('..') || isAbsolute(rel) || [target,join(dir,'pbnpm.lock')].some(p=>key(p)===key(path))) throw Error('安装记录指向工程目录或工程文件，不能卸载。')
    // Even an absent child can have a redirected parent.
    for (let p=path; key(p)!==key(dir) && !checked.has(key(p)); p=dirname(p)) {
      checked.add(key(p))
      try { if ((await lstat(p)).isSymbolicLink()) throw Error('安装记录经过符号链接，不能卸载。') }
      catch (e) { if (e.code!=='ENOENT') throw e }
    }
  }
  for (const file of new Set([...(entry.files || []), `pbl_modules/.${name}_sources`])) await local(file)
}

async function run(ctx, argv, cwd, signal, policy, env) {
  if (policy.mode !== 'danger-full-access') {
    const sandbox = ctx.get('sandbox')
    if (!sandbox?.confine) throw Error('当前宿主无法在会话的可写范围内运行 pbnpm。')
    argv = (await sandbox.confine(argv,policy,signal)).argv
  }
  const subprocess = ctx.get('subprocess'); if (!subprocess) throw Error('宿主未提供进程服务。')
  const handle = subprocess.spawn({argv,cwd,signal,env,graceMs:1500,stdio:{stdin:'ignore',stdout:'pipe',stderr:'pipe'}})
  const tails = [handle.stdout, handle.stderr].map(stream => {
    let tail = ''; const decoder = new TextDecoder(process.platform==='win32'?'gbk':'utf-8')
    stream?.on('data', chunk => {tail = (tail + decoder.decode(chunk,{stream:true})).slice(-4096)})
    return () => (tail + decoder.decode()).trim()
  })
  try {
    const outcome = await handle.done; signal.throwIfAborted()
    return {success:outcome.exitCode===0 && !outcome.signal, output:tails.map(read=>read()).filter(Boolean).join('\n'), exitCode:outcome.exitCode}
  } finally { handle.terminate(); await handle.waitForExit() }
}

export function createPackageService(ctx,{roots,sessionOf,toolDirs,writableRoots}) {
  const locks = new Set(), lifetime = new AbortController()
  return {
    dispose() { lifetime.abort() },
    // Only the editor can submit a replacement; draft-save is NOT an RPC endpoint.
    async saveSource(request) {
      const {path,sessionId,expectedVersion,content,signal}=request
      const match=/^(.+\.workspace)[\\/]\.world-pbl-drafts[\\/](\d+)[\\/]([^\\/]+\.pbl)[\\/]([^\\/]+\.sr[a-z])$/i.exec(path)
      if (!match) return roots.saveSource(request)
      const [,root,version,library,object]=match
      const target=await ctx.fs.resolve(path,{signal})
      const verify=async()=>{
        if(!expectedVersion || (await ctx.fs.stat(target,signal))?.version!==expectedVersion) throw Error('草稿对象已变化，请重新打开再保存。')
      }
      return this.call('draft-save',{sessionId,root,expectedVersion:Number(version),library,object,content,verify,target},signal)
    },
    async call(op,payload,signal) {
      const session = await sessionOf(payload,signal,'WORLD_PB_PACKAGES',op==='list'||op==='draft-info')
      const project = await roots.project(payload.root,signal)
      if (!project || !['pbt','exe'].includes(project.kind)) throw Error('请选择已登记的 PBT 或 EXE 工程。')
      const target=project.pbtPath, dir=await realpath(dirname(target)), version=project.pbVersion
      const records=registered(ctx.fs), owner=records?.get(project.plugin)?.config.projects
      if (op==='list') {
        const others=new Set()
        // This table also contains generic workspace mounts such as IMA, not just PB registries.
        for (const plugin of ['pbnpm','pbnpm-pbd']) {
          const store=records?.get(plugin)?.config.projects
          for (const item of store?.list?.() || [])
            if (key(dirname(item.pbtPath))===key(dir) && key(item.pbtPath)!==key(target)) others.add(basename(item.pbtPath))
        }
        const [packages,drafts]=await Promise.all([readLock(dir),listDrafts(project)])
        return {packages,drafts, sharedWith:[...others], target, pbVersion:version}
      }
      if (op==='draft-info') return draftInfo(project,payload.library,signal)
      const editing=op==='draft-create'||op==='draft-add'||op==='draft-save'
      if (!editing && op!=='draft-install' && op!=='install' && op!=='uninstall') throw Error('未知包操作。')
      if ((op!=='draft-save' && payload.expectedTarget!==target) || payload.expectedVersion!==version || !Number.isInteger(version) || version<1) throw Error('目标工程或 PB 版本已变化，请刷新后重新确认。')
      if (!owner?.at(project.root)) throw Error(`请先启用登记此工程的 ${project.plugin} 插件。`)
      const policy=ctx.sandboxPolicy.resolve({session})
      if (policy.mode!=='danger-full-access') {
        if (policy.mode!=='workspace-write') throw Error('原工程目录不在会话可写范围内（只读）。')
        const allowed=await Promise.all(writableRoots(policy).map(p=>ctx.fs.resolve(p,{signal})))
        const folder=await ctx.fs.resolve(editing?project.root:dir,{signal})
        if (!allowed.some(p=>ctx.fs.contains(p,folder))) throw Error(editing?'草稿工作空间不在会话可写范围内。':'原工程目录不在会话可写范围内。')
      }
      if (key(await realpath(target))!==key(target) || !(await stat(target)).isFile()) throw Error('登记的工程文件已移动或被重定向。')
      const id=key(dir); if (locks.has(id)) throw Error('此目录正在安装或卸载包，请稍后刷新。')
      locks.add(id)
      try {
        let value=editing || op==='draft-install' ? null : sourceValue(payload.value)
        if (op==='uninstall') {
          if (!plainName.test(value)) throw Error('请选择有效的已安装包名。')
          await checkRemoval(dir,target,value)
        }
        const tool=process.platform==='win32'?'pbnpm.exe':'pbnpm'
        let exe
        for (const bin of toolDirs()) { const path=join(bin,tool); if ((await stat(path).catch(()=>null))?.isFile()) {exe=path; break} }
        if (!exe) throw Error('未找到 pbnpm，请安装包含 pbnpm CLI 的插件。')
        const active=AbortSignal.any([lifetime.signal,AbortSignal.timeout(10*60*1000),...(signal?[signal]:[])])
        const execute=(argv,cwd)=>run(ctx,argv,cwd,active,policy,{TEMP:cwd,TMP:cwd})
        if (editing) {
          const result=await editDraft(op,project,payload,exe,execute,active)
          if(op!=='draft-save')return result
          const stat=await ctx.fs.stat(payload.target,active), after=await ctx.fs.readText(payload.target,active)
          if(!stat || stat.version!==(await ctx.fs.stat(payload.target,active))?.version)throw Error('草稿已变化，请重新打开。')
          return {after,version:stat.version}
        }
        if (op==='draft-install') {
          const draft=await draftInfo(project,payload.library,active)
          if (!draft.objects.length) throw Error('空库不能安装，请先添加模板对象。')
          if (draft.version!==payload.draftVersion) throw Error('确认后草稿已变化，请展开草稿重新确认。')
          value=draft.path; op='install'
          // Do not turn an explicit install into an overwrite of a same-name package or original project library.
          const stem=basename(value,'.pbl').toLowerCase()
          if ((await readLock(dir)).some(p=>p.name.toLowerCase()===stem) || project.libraryNames?.some(n=>n.toLowerCase()===stem+'.pbl') ||
              await lstat(join(dir,'pbl_modules',basename(value))).catch(e=>{if(e.code!=='ENOENT')throw e})) throw Error('工程中已有同名库或包，不会覆盖。')
        }
        return await run(ctx,[exe,op,value,...(op==='install'?['--pb',String(version)]:['--yes']), project.kind==='exe'?'--exe':'--pbt',target],dir,active,policy)
      } finally { locks.delete(id) }
    },
  }
}
