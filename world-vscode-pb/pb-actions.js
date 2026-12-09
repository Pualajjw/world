/** Only registered PB mounts are executable. Never take a target, command or PB version from the client. */
import { existsSync, statSync, realpathSync, lstatSync } from 'node:fs'
import { importProjectSource } from './import-source-host.js'
import { randomUUID } from 'node:crypto'
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path'

export function pbPythonRuntime(required = true) {
  for (const name of ['dsh-pbnpm-pbd', 'pbnpm-pbd', '../pbnpm-pbd']) {
    const python = resolve(import.meta.dirname, '..', name, 'python34_full', 'python.exe')
    if (existsSync(python)) return python
  }
  if (!required) return null
  throw new Error('缺少 PB 运行环境，请安装带 x86 Python 的 pbnpm-pbd 插件。')
}

function asset(input, extension, project) {
  if (!input) return ''
  const path = resolve(dirname(project), input)
  if (extname(path).toLowerCase() !== extension || !statSync(path, { throwIfNoEntry: false })?.isFile()) throw new Error(`未找到 ${extension} 文件：${path}`)
  return path
}

const pbtArgs = (target, version) => ['run', target, '--pb-version', String(version), ...(version >= 90 ? ['--require-ide-mode'] : [])]
const workerPath = join(import.meta.dirname, 'pb-project.py')

export function createPbActions(ctx, { roots, sessionOf, writableRoots, python = pbPythonRuntime, nativeBuild = false, toolDirs = () => [],
  platform = process.platform, env = process.env }) {
  const jobs = new Map(), lifetime = new AbortController()
  // Only the worker preamble is diagnostic metadata. Never expose arbitrary output to the timeline.
  const tempHeader = /^WORLD_PB_TEMP:(system|private|unavailable)\r?\n/
  // Wine can emit loader diagnostics on stderr before Python executes its preamble.
  const wineTempHeader = /^WORLD_PB_TEMP:(system|private|unavailable)\r?\n/m
  function readTemp(job) {
    if (!job.reader || job.diagnostics.temp) return
    const chunk = job.reader.readFrom(0)
    const header = job.winePbt ? wineTempHeader : tempHeader
    if (job.winePbt || !chunk.lossy) job.diagnostics.temp = header.exec(chunk.text)?.[1] || null
    if (job.diagnostics.temp || (!job.winePbt && (chunk.lossy || chunk.text.length >= 32))) delete job.reader
  }
  function snapshot(job) {
    if (!job) return null
    readTemp(job)
    return { action: job.action, running: job.running, error: job.error, output: job.output, diagnostics: { ...job.diagnostics } }
  }
  return {
    async call(op, payload, signal) {
      const { root, sessionId } = payload
      if (!sessionId || typeof root !== 'string' || !isAbsolute(root)) throw new Error('没有选中 PB 工程。')
      const pathKey = path => platform === 'win32' ? resolve(path).toLowerCase() : resolve(path)
      const key = JSON.stringify([sessionId, pathKey(root)])
      if (op === 'status') {
        if (!jobs.has(key)) return null
        await sessionOf(payload, signal, 'WORLD_PB_SESSION', true)
        return snapshot(jobs.get(key))
      }
      if (op === 'stop') {
        await sessionOf(payload, signal, 'WORLD_PB_SESSION')
        const job = jobs.get(key)
        // Stale close requests (including retries) must never affect a later run.
        if (!job?.running || job.diagnostics.id !== payload.id) return { running: false }
        if (!job.stop) throw new Error('只能停止已启动的 PB 远程程序。')
        job.stop()
        let timer
        try {
          await Promise.race([job.done, new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error('等待 PB 程序退出超时。')), 10000)
          })])
        } finally { clearTimeout(timer) }
        return { running: false }
      }
      if (!['run', 'build', 'build-pbd', 'import-source'].includes(op)) throw new Error('未知工程操作。')
      const session = await sessionOf(payload, signal, 'WORLD_PB_SESSION')
      const policy = ctx.sandboxPolicy.resolve({ session })
      if (policy.mode === 'read-only') throw new Error('只读会话不能运行、打包或导入源码。')
      const project = await roots.project(root, signal)
      if (!project) throw new Error('工程未登记或已移除，请重新打开工程。')
      const target = project.pbtPath, version = project.pbVersion
      if (!Number.isSafeInteger(version) || version < 1) throw new Error('请先设置此工程的 PBVM 版本。')
      if (op === 'import-source') return importProjectSource(ctx,{project,roots,policy,writableRoots,payload,
        signal:signal ? AbortSignal.any([signal,lifetime.signal]) : lifetime.signal})
      const wineRun = platform === 'linux' && op === 'run' ? await import('./liunx/world/pb-wine.js') : null
      const viewerUrl = wineRun?.viewerUrlFor(env)
      // Choose once, before launch. A broken/failed application must never be retried on another engine.
      const runPbt = op === 'run' && project.kind === 'pbt'
      // PB9+ always uses the shared native IDE-mode entry, even when Python is installed.
      const interpreter = runPbt && version < 90 && ((wineRun && env.WORLD_PB_PYTHON) || python(false))
      let native
      const buildNative = nativeBuild && (op === 'build' || op === 'build-pbd')
      if (buildNative || (runPbt && !interpreter)) {
        native = toolDirs().map(dir => join(dir, 'pbnpm.exe')).find(path => isAbsolute(path) && statSync(path, { throwIfNoEntry: false })?.isFile())
        if (!native) throw new Error('未找到 PBT 启动器，请安装带 pbnpm.exe（PB9+ 需要 0.8.7 或更高版本）的 pbnpm 插件。')
      }
      const args = buildNative ? ['build',op === 'build' ? 'exe' : 'pbd',target,'--pb-version',String(version)] : [op,target,String(version)]
      if (runPbt && !native && version === 80) {
        // Split PB8 projects need private run files next to the PBT, never outside writable roots.
        let writable = policy.mode === 'danger-full-access'
        if (policy.mode === 'workspace-write') {
          const dir = await ctx.fs.resolve(realpathSync(dirname(target)), { signal })
          const allowed = await Promise.all(writableRoots(policy).map(p => ctx.fs.resolve(p, { signal })))
          writable = allowed.some(p => ctx.fs.contains(p, dir))
        }
        if (writable) args.push('--allow-local-run-files')
      }
      let output = ''
      if (op === 'build-pbd') {
        if (platform !== 'win32') throw new Error('编译 PBD 需要 Windows 下的 PBORCA。')
        const name = payload.library
        if (project.kind !== 'pbt' || typeof name !== 'string' || !/^[^<>:"/\\|?*\x00-\x1f]+\.pbl$/i.test(name)) throw new Error('请选择已登记 PBT 工程中的 PBL 库。')
        const matches = project.pblMounts?.filter(lib => lib.name.toLowerCase() === name.toLowerCase())
        if (matches?.length !== 1) throw new Error('工程中找不到唯一对应的 PBL 库，请重新登记工程。')
        const library = realpathSync.native(matches[0].path)
        if (!/\.pbl$/i.test(library) || !statSync(library).isFile()) throw new Error('登记的库不是 PBL 文件。')
        output = library.slice(0,-4) + '.pbd'
        if (policy.mode !== 'danger-full-access') {
          const parent = await ctx.fs.resolve(dirname(output), {signal})
          const allowed = await Promise.all(writableRoots(policy).map(p => ctx.fs.resolve(p, {signal})))
          if (policy.mode !== 'workspace-write' || !allowed.some(p => ctx.fs.contains(p,parent))) throw new Error('PBL 所在目录不在会话可写范围内。')
        }
        const st = lstatSync(output,{throwIfNoEntry:false,bigint:true})
        if (st && !st.isFile()) throw new Error('PBD 输出路径不是普通文件。')
        // Confirm this exact destination/version, not a stale reply for a different mount or file.
        const stamp = st && `${st.dev}:${st.ino}:${st.size}:${st.mtimeNs}`
        const confirmation = st && JSON.stringify([output,stamp])
        if (st && payload.overwrite !== confirmation) {
          if (payload.overwrite) throw new Error('PBD 已变化，请重新编译并确认覆盖。')
          return {confirmOverwrite:confirmation,output}
        }
        const expected = st ? `${st.size}:${st.mtimeNs}` : 'new'
        if (buildNative) args.push('--library',library,'--expected',expected)
        else args.push(library,expected)
      }
      if (op === 'build') {
        if (project.kind !== 'pbt') throw new Error('二进制工程请先还原为 PBT/PBL 再打包。')
        if (!['embedded', 'external'].includes(payload.mode)) throw new Error('无效的 PBD 模式。')
        if (!payload.directory || !isAbsolute(payload.directory)) throw new Error('请选择新输出目录的绝对路径。')
        const dest = resolve(payload.directory)
        if (existsSync(dest)) throw new Error('输出目录已存在，请指定一个新目录，不会覆盖已有程序。')
        const parent = realpathSync(dirname(dest)), directory = join(parent, basename(dest))
        if (policy.mode === 'workspace-write') {
          const allowed = await Promise.all(writableRoots(policy).map(p => ctx.fs.resolve(p, { signal })))
          const dir = await ctx.fs.resolve(parent, { signal })
          if (!allowed.some(p => ctx.fs.contains(p, dir))) throw new Error('输出目录不在会话可写范围内。')
        }
        const icon = asset(payload.icon,'.ico',target), pbr = asset(payload.pbr,'.pbr',target)
        if (buildNative) {
          args.push('--out',directory,'--mode',payload.mode)
          if (icon) args.push('--icon',icon)
          if (pbr) args.push('--pbr',pbr)
        } else args.push(directory,payload.mode,icon,pbr)
        output = join(directory, basename(target, extname(target)) + '.exe')
      }
      // Check after the last await; two windows cannot race the same PBL/project.
      const busy = [...jobs.values()].filter(job => job.running)
      if (busy.some(job => pathKey(job.target) === pathKey(target))) throw new Error('该工程已有任务在运行。')
      if (op === 'build-pbd' && busy.some(job => job.output && pathKey(job.output) === pathKey(output))) throw new Error('此 PBD 正在生成。')
      if (busy.length >= 4) throw new Error('PB 运行任务过多，请先关闭一个程序。')
      if (jobs.size >= 64 && !jobs.has(key)) {
        const oldest = [...jobs].find(([, job]) => !job.running)
        if (oldest) jobs.delete(oldest[0])
      }
      signal?.throwIfAborted(); lifetime.signal.throwIfAborted()
      const subprocess = ctx.get('subprocess')
      if (!subprocess) throw new Error('宿主未提供进程服务。')
      // Python 3.4 probes TEMP during cli import. A confined child may not have the
      // same writable directories as the desktop. Never accept fallback roots from the UI.
      const tempRoots = policy.mode === 'workspace-write' ? writableRoots(policy)
        : policy.mode === 'danger-full-access' ? [process.env.LOCALAPPDATA, dirname(target)] : []
      const began = Date.now()
      const job = { action: op, target, winePbt: Boolean(wineRun && interpreter), running: true, error: '', output, diagnostics: { id: randomUUID(), spawned: false, temp: null } }
      const launch = async roots => {
        lifetime.signal.throwIfAborted()
        const tempArgs = roots.filter(dir => dir && isAbsolute(dir)).flatMap(dir => ['--temp-root', dir])
        const options = { cwd: dirname(target), signal: lifetime.signal, graceMs: 1500,
          stdio: { stdin: 'ignore', stdout: { maxBytes: 32768 }, stderr: { maxBytes: 32768 } } }
        const handle = wineRun
          ? await wineRun.spawnWineRun({ subprocess, options, env, interpreter, native, project, args, roots, workerPath, pbtArgs, job })
          : subprocess.spawn({ ...options, argv: native ? [native, ...(buildNative ? args : pbtArgs(target, version))]
            : [interpreter || python(), '-I', '-B', '-u', workerPath, ...tempArgs, ...args] })
        job.diagnostics.spawned = true
        if (!native) job.reader = handle.collected.stderr
        const result = await handle.done
        readTemp(job)
        job.diagnostics.exitCode = result.exitCode
        if (!job.stopRequested && (result.exitCode !== 0 || result.signal)) {
          const code = Number.isInteger(result.exitCode) ? result.exitCode >>> 0 : null
          const reason = result.signal || (code >= 0x80000000 ? `0x${code.toString(16).toUpperCase()}` : result.exitCode)
          const logs = [handle.collected.stderr, handle.collected.stdout].map(stream => stream?.readFrom(0).text.replace(job.winePbt ? wineTempHeader : tempHeader, '').trim()).filter(Boolean).join('\n')
          job.error = `进程退出：${reason}${code === 0xC0000374 ? '（Windows 检测到堆损坏）' : ''}${logs ? '\n' + logs.slice(-6000) : ''}`
        }
      }
      jobs.set(key, job)
      job.done = launch(tempRoots)
        .catch(error => { job.error = String(error.message || error) }).finally(() => { job.running = false; delete job.stop; job.diagnostics.elapsedMs = Date.now() - began; delete job.reader })
      // Only the initiating client needs the URL. Status, diagnostics and logs contain no token.
      return { ...snapshot(job), ...(wineRun ? { viewerUrl, waitForWorker: Boolean(interpreter) } : {}) }
    },
    async dispose() { for (const job of jobs.values()) job.stop?.(); lifetime.abort(); await Promise.allSettled([...jobs.values()].map(job => job.done)); jobs.clear() },
  }
}
