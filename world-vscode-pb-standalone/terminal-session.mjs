import { execFile, spawn } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, extname, isAbsolute, join, resolve } from 'node:path'
import { promisify } from 'node:util'

const execute = promisify(execFile), require = createRequire(import.meta.url)

/**
 * 可选的交互式 CLI。`env` 指向可覆盖自动探测的完整路径，`missing` 是找不到时的提示。
 */
export const AGENTS = [
  {
    id: 'dsh', label: 'DeepSeek Harness', env: 'DSH_CLI', command: 'dsh',
    // dsh 不会弹 profile 选择：不带 --profile 直接报错退出。所以菜单里列出本机已安装的
    // profile，选择后一定带上；DSH_PROFILE 设置时它就是这个默认项。
    profiles: () => dshProfileChoices(),
    profile: () => process.env.DSH_PROFILE || (dshProfileChoices().includes('tui') ? 'tui' : ''),
    missing: '未找到 dsh。请安装 DeepSeek Harness，或把 DSH_CLI 设为 dsh.exe / dsh.cmd 的完整路径。',
  },
  {
    id: 'codex', label: 'Codex', env: 'CODEX_CLI', command: 'codex',
    missing: '未找到 codex。请安装 Codex CLI，或把 CODEX_CLI 设为 codex.exe / codex.cmd 的完整路径。',
  },
  {
    id: 'claude', label: 'Claude Code', env: 'CLAUDE_CLI', command: 'claude',
    missing: '未找到 claude。请安装 Claude Code，或把 CLAUDE_CLI 设为 claude.exe / claude.cmd 的完整路径。',
  },
]

const isBatch = file => /\.(?:cmd|bat)$/i.test(file)
const isExecutable = file => /\.(?:exe|cmd|bat|com)$/i.test(file)

/** dsh 的 profile 是 $DSH_HOME/profiles 下的目录名；只读名字，不碰内容。 */
function dshProfiles() {
  const home = process.env.DSH_HOME || (process.env.USERPROFILE ? join(process.env.USERPROFILE, '.dsh') : '')
  if (!home) return []
  try { return readdirSync(join(home, 'profiles'), { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name) }
  catch { return [] }
}

/**
 * 可以在终端里启动的 profile。`desktop` 由 Electron 应用独占管理，命令行启动会直接报错，
 * 所以不列出来。排序让交互式的在前：tui → web → 其它 → headless/sdk/acp。
 */
const PROFILE_ORDER = ['tui', 'web', 'headless', 'sdk', 'acp']
export function dshProfileChoices() {
  return dshProfiles()
    .filter(name => name !== 'desktop')
    .sort((a, b) => {
      const left = PROFILE_ORDER.indexOf(a), right = PROFILE_ORDER.indexOf(b)
      return (left < 0 ? PROFILE_ORDER.length : left) - (right < 0 ? PROFILE_ORDER.length : right) || a.localeCompare(b)
    })
}

/** `where.exe` 一次能给多行；挑第一个存在的可执行文件。 */
async function whereAll(name) {
  try {
    const { stdout } = await execute('where.exe', [name], { windowsHide: true })
    return stdout.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  } catch { return [] }
}

/** PATH 之外的常见安装位置：npm 全局、Node 安装目录、T3 Codex、本地 Programs。 */
function knownLocations(name) {
  const home = process.env.USERPROFILE || process.env.HOME || ''
  const appData = process.env.APPDATA || (home ? join(home, 'AppData', 'Roaming') : '')
  const local = process.env.LOCALAPPDATA || (home ? join(home, 'AppData', 'Local') : '')
  const roots = [
    process.env.ProgramFiles && join(process.env.ProgramFiles, name),
    process.env['ProgramFiles(x86)'] && join(process.env['ProgramFiles(x86)'], name),
    local && join(local, 'Programs', name),
    local && join(local, 'Programs', 'T3-Codex'),
    appData && join(appData, 'npm'),
    home && join(home, '.local', 'bin'),
  ].filter(Boolean)
  const found = []
  for (const root of roots) {
    if (!existsSync(root)) continue
    let directory = true
    try { directory = statSync(root).isDirectory() } catch { continue }
    if (!directory) { found.push(root); continue }
    for (const file of [`${name}.exe`, `${name}.cmd`, `${name}.bat`]) found.push(join(root, file))
  }
  return found.filter(file => isExecutable(file) && existsSync(file))
}

/** 解析一个可用的启动器；找不到就返回空字符串，由调用方给出可操作的提示。 */
export async function findAgent(agent) {
  const override = process.env[agent.env]
  if (override) {
    const path = isAbsolute(override) ? override : resolve(override)
    if (!existsSync(path)) throw Error(`${agent.env} 指向的文件不存在：${path}`)
    return path
  }
  const hit = (await whereAll(agent.command)).find(file => isExecutable(file) && existsSync(file))
  if (hit) return hit
  const known = knownLocations(agent.command)[0]
  if (known) return known
  // 安装器有时只写协议、不改 PATH：DSH 的 CLI 就在协议注册的 exe 旁边。
  if (agent.id === 'dsh') {
    try {
      const { stdout } = await execute('reg.exe', ['query', 'HKCR\\dsh\\shell\\open\\command', '/ve'], { windowsHide: true })
      const exe = /"([^"]+\.exe)"/i.exec(stdout)?.[1]
      const cli = exe && join(dirname(exe), 'resources/runtime/cli/bin/dsh.cmd')
      if (cli && existsSync(cli)) return cli
    } catch { /* 交给调用方的 missing 提示 */ }
  }
  return ''
}

/** 供界面列菜单用：逐个探测，绝不因为某一个缺失就整体失败。 */
export async function listAgents() {
  return Promise.all(AGENTS.map(async agent => {
    try {
      const path = await findAgent(agent)
      const profiles = path ? agent.profiles?.() || [] : []
      const profile = path ? agent.profile?.() || '' : ''
      // dsh 没有 profile 就跑不起来：菜单里给出可选列表，而不是让它报错退出。
      const missingProfile = agent.id === 'dsh' && path && !profiles.length
      const note = missingProfile ? '没有可用的 dsh profile。先运行 dsh plugin --profile <名字> add <包> 创建，或在菜单设置 DSH_PROFILE。' : ''
      return { id: agent.id, label: agent.label, command: agent.command, path, available: Boolean(path),
        profiles, profile, hint: note ? `${path}\n${note}` : path || agent.missing, note }
    } catch (error) {
      return { id: agent.id, label: agent.label, command: agent.command, path: '', available: false, hint: error.message }
    }
  }))
}

/**
 * 一个标签 = 一个 PTY。命令以交互方式启动，claude / codex 这类 TUI 才能正常画界面、
 * 读按键；多个会话互不影响，关标签只结束它自己的进程树。
 */
export function createTerminals({ cwdFor }) {
  const sessions = new Map(), pending = new Set(), buffered = new Map()
  let onData = () => {}, onExit = () => {}
  /** 终端进程比标签渲染早启动：先攒着输出，等界面挂上来再一次性交出去，免得丢掉开场画面。 */
  const BUFFER_LIMIT = 512 * 1024
  const buffer = (id, data) => {
    if (!pending.has(id)) return false
    const chunks = buffered.get(id) || []
    chunks.push(data)
    let total = chunks.reduce((sum, chunk) => sum + chunk.length, 0)
    while (total > BUFFER_LIMIT && chunks.length > 1) total -= chunks.shift().length
    buffered.set(id, chunks)
    return true
  }

  let pty = null
  const load = () => {
    if (pty) return pty
    try { pty = require('node-pty') }
    catch (error) { throw Error(`终端组件加载失败（node-pty 原生模块缺失或架构不匹配）：${error.message}`) }
    return pty
  }

  const shellFor = () => process.env.ComSpec || process.env.COMSPEC || 'cmd.exe'

  /**
   * 批处理垫片要靠 cmd 执行。`/s` 会剥掉命令行的最外层引号，所以路径里带空格时
   * 必须写成 `""完整路径""`——这也是 node-pty 支持「args 直接给一整条命令行」的原因。
   * 额外参数只来自上面的固定配置，不拼接用户输入。
   */
  const launchFor = (file, extra = []) => isBatch(file)
    ? { file: shellFor(), args: `/d /s /c ""${file}"${extra.length ? ' ' + extra.join(' ') : ''}"` }
    : { file, args: extra }

  /**
   * dsh 必须带 `--profile <已安装的名字>`；名字只允许字母数字和 ._-，不进 shell 解析。
   * 选中的 profile 不存在时直接拒绝，而不是让 dsh 启动后报错退出。
   */
  const dshArgs = profile => {
    const choices = dshProfileChoices()
    const name = profile || process.env.DSH_PROFILE || (choices.includes('tui') ? 'tui' : '')
    if (!name) throw Error(choices.length
      ? `请选择 dsh profile：${choices.join(' / ')}`
      : '没有可用的 dsh profile。先运行 dsh plugin --profile <名字> add <包> 创建，或设置 DSH_PROFILE。')
    if (!/^[\w][\w.-]{0,63}$/.test(name)) throw Error(`dsh profile 名字无效：${name}`)
    if (!choices.includes(name)) throw Error(`dsh profile 未安装：${name}（已安装：${choices.join(' / ') || '无'}）`)
    return ['--profile', name]
  }

  async function open({ id, agent, cwd, cols = 80, rows = 24, profile }) {
    if (sessions.has(id)) throw Error('这个终端已经打开了。')
    const entry = AGENTS.find(item => item.id === agent)
    if (!entry) throw Error(`未知的会话类型：${agent}`)
    const file = await findAgent(entry)
    if (!file) throw Error(entry.missing)
    const directory = cwdFor(cwd)
    let directoryOk = false
    try { directoryOk = statSync(directory).isDirectory() } catch { /* 报下面的错 */ }
    if (!directoryOk) throw Error(`工作目录不存在：${directory}`)
    const extra = agent === 'dsh' ? dshArgs(profile) : []
    const { file: command, args } = launchFor(file, extra)
    const env = { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor' }
    delete env.ELECTRON_RUN_AS_NODE
    const term = load().spawn(command, args, { name: 'xterm-256color', cols, rows, cwd: directory, env })
    sessions.set(id, term)
    pending.add(id)
    term.onData(data => { if (!buffer(id, data)) onData(id, data) })
    term.onExit(({ exitCode, signal }) => {
      sessions.delete(id); pending.delete(id); buffered.delete(id)
      onExit(id, { exitCode, signal })
    })
    return { id, agent, path: file, cwd: directory }
  }

  /** 界面挂上来了：把启动期间攒下的输出补发出去，之后走实时通道。 */
  function attach(id) {
    if (!pending.delete(id)) return false
    const chunks = buffered.get(id) || []
    buffered.delete(id)
    if (chunks.length) onData(id, chunks.join(''))
    return true
  }

  function write(id, data) {
    const term = sessions.get(id)
    if (!term) throw Error('这个终端已经结束。')
    if (typeof data === 'string' && data) term.write(data)
  }

  function resize(id, cols, rows) {
    const term = sessions.get(id)
    if (!term) return
    try { term.resize(Math.max(2, Math.floor(cols)), Math.max(1, Math.floor(rows))) } catch { /* 已退出 */ }
  }

  /** 关标签：先把整棵进程树收掉，再释放 PTY 句柄，免得留下没有窗口的 cli 进程。 */
  function close(id) {
    const term = sessions.get(id)
    if (!term) return false
    sessions.delete(id)
    const pid = term.pid
    try { term.kill() } catch { /* 已退出 */ }
    if (process.platform === 'win32' && pid) {
      const killer = spawn('taskkill.exe', ['/pid', String(pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' })
      killer.on('error', () => {})
    }
    return true
  }

  function dispose() {
    for (const id of [...sessions.keys()]) close(id)
    pending.clear(); buffered.clear()
  }

  return {
    setHandlers(handlers) { onData = handlers?.data || (() => {}); onExit = handlers?.exit || (() => {}) },
    open, attach, write, resize, close, dispose, has: id => sessions.has(id), ids: () => [...sessions.keys()],
  }
}

