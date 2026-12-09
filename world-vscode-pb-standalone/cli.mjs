import { spawn, execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { existsSync } from 'node:fs'
import { dirname, extname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
const execute = promisify(execFile)

export async function findCli() {
  if (process.env.DSH_CLI) {
    const path = resolve(process.env.DSH_CLI)
    if (existsSync(path)) return path
    throw Error(`DSH_CLI 指向的文件不存在：${path}`)
  }
  try {
    const {stdout} = await execute('where.exe', ['dsh'], {windowsHide:true})
    const path = stdout.split(/\r?\n/).find(p => /\.(cmd|bat|exe)$/i.test(p) && existsSync(p))
    if (path) return path
  } catch { /* The desktop installer can register the protocol without changing PATH. */ }
  try {
    const {stdout} = await execute('reg.exe', ['query','HKCR\\dsh\\shell\\open\\command','/ve'], {windowsHide:true})
    const exe = /"([^"]+\.exe)"/i.exec(stdout)?.[1]
    if (exe) {
      const cli = join(dirname(exe), 'resources/runtime/cli/bin/dsh.cmd')
      if (existsSync(cli)) return cli
    }
  } catch { /* Report the configuration option below. */ }
  throw Error('未找到 dsh。请安装 DeepSeek Harness，或将 DSH_CLI 设为 dsh.exe 或 dsh.cmd 的完整路径。')
}

export async function runTurn({cwd, resume, text, signal, onEvent}) {
  const file = await findCli(), profile = process.env.DSH_PROFILE || 'headless'
  // Only these identifiers can enter a batch launcher's command line. Prompts always use stdin.
  for (const id of [profile, resume].filter(Boolean)) {
    if (!/^[\w][\w.-]{0,199}$/.test(id)) throw Error('DSH profile 或会话标识无效。')
  }
  const args = ['--profile', profile, '--json', ...(resume ? ['--session-id', resume] : []), '-']
  const batch = /\.(cmd|bat)$/i.test(extname(file))
  const env = {...process.env}; delete env.ELECTRON_RUN_AS_NODE
  env.WORLD_PB_DSH_CLI = file
  signal.throwIfAborted()
  const child = batch ? spawn(process.env.ComSpec || 'cmd.exe', ['/d','/v:off','/s','/c', `""%WORLD_PB_DSH_CLI%" ${args.join(' ')}"`],
    {cwd, env, windowsHide:true, windowsVerbatimArguments:true}) : spawn(file, args, {cwd, env, windowsHide:true})
  let diagnostics = '', terminal = false, failure = ''
  const stop = () => {
    if (!child.pid || child.exitCode !== null) return
    const killer = spawn('taskkill.exe', ['/pid',String(child.pid),'/t','/f'], {windowsHide:true, stdio:'ignore'})
    killer.on('error', () => child.kill())
  }
  signal.addEventListener('abort', stop, {once:true})
  const closed = new Promise((done, reject) => { child.once('error', reject); child.once('close', done) })
  child.stderr.setEncoding('utf8').on('data', chunk => { diagnostics = (diagnostics + chunk).slice(-3000) })
  child.stdin.on('error', () => {}) // A CLI startup error also closes its input pipe.
  child.stdin.end(text, 'utf8')
  const lines = createInterface({input:child.stdout, crlfDelay:Infinity})
  lines.on('line', line => {
    let event
    try { event = JSON.parse(line) } catch { diagnostics = (diagnostics + '\n' + line).slice(-3000); return }
    if (event?.type === 'final') {
      terminal = true
      if (event.reason?.kind === 'error') failure = event.reason.error?.message || 'DSH 模型请求失败。'
    }
    if (event?.type === 'error') failure = String(event.message || 'DSH 对话失败。')
    if (event && !signal.aborted) onEvent(event)
  })
  try {
    const code = await closed
    if (signal.aborted) throw Error('已停止。')
    if (failure || !terminal) throw Error(failure || diagnostics.trim() || `DSH 在回复完成前退出（${code}）。`)
  } finally { signal.removeEventListener('abort', stop); lines.close() }
}

