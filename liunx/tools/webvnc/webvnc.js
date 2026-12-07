#!/usr/bin/env node
/**
 * webvnc.js — 把 Xvfb 虚拟屏幕用 noVNC 暴露成一个 HTTP 服务，
 * 这样在 world 内置浏览器里打开一个网址就能看到（并操作）PB 程序的窗口。
 *
 *   http://127.0.0.1:6080/            → 打开即连
 *   http://127.0.0.1:6080/vnc.html    → noVNC 标准界面
 *   http://127.0.0.1:6080/status      → JSON 状态
 *
 * 做的事：
 *   1. 静态托管 noVNC（./novnc）
 *   2. 把 WebSocket 双向桥接到 x11vnc 的 TCP 端口（默认 5900）
 *   3. 需要时自动拉起 Xvfb 和 x11vnc
 *
 * 环境变量：
 *   PORT         HTTP 端口，默认 6080
 *   HOST         监听地址，默认 127.0.0.1；局域网访问设 0.0.0.0
 *   TOKEN        非空时要求 ?token=xxx 或 Basic 认证
 *   DISPLAY_NUM  X 显示号，默认 99
 *   VNC_PORT     x11vnc 端口，默认 5900
 *   ROOT         Wine 安装根目录，默认 /data/dsh/tools
 *   AUTO_START   设为 0 则不自动拉起 Xvfb / x11vnc
 */
import { createServer } from 'node:http'
import { createReadStream, existsSync, statSync } from 'node:fs'
import { connect } from 'node:net'
import { spawn } from 'node:child_process'
import { extname, join, normalize, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const ROOT = process.env.ROOT || '/data/dsh/tools'
const PORT = Number(process.env.PORT || 6080)
const HOST = process.env.HOST || '127.0.0.1'
const TOKEN = process.env.TOKEN || ''
const DISPLAY_NUM = process.env.DISPLAY_NUM || '99'
const VNC_PORT = Number(process.env.VNC_PORT || 5900)
const AUTO_START = process.env.AUTO_START !== '0'
const NOVNC_DIR = resolve(HERE, 'novnc')

// ws 一般由本目录的 node_modules/ws 提供（安装脚本从 DSH 自带的 ws 建软链）；
// 万一软链丢了，再回退到 DSH 安装目录里的那一份。
async function loadWebSocketServer() {
  try {
    return (await import('ws')).WebSocketServer
  } catch (error) {
    const dsh = process.env.DSH_INSTALL_DIR || '/usr/local/lib/node_modules/@deepseek-ai/dsh'
    const candidates = [
      join(dsh, 'node_modules/ws/index.js'),
      '/usr/local/lib/node_modules/@deepseek-ai/dsh/node_modules/ws/index.js',
    ]
    for (const candidate of candidates) {
      if (!existsSync(candidate)) continue
      try {
        return (await import(pathToFileURL(candidate).href)).WebSocketServer
      } catch {}
    }
    throw new Error(`找不到 ws 模块（${error.message}）；请在 ${HERE}node_modules 下建一个指向 ws 的软链`)
  }
}
const WebSocketServer = await loadWebSocketServer()

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
}

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a)

// ---------------------------------------------------------------- 显示 ----
let displayProcess = null
let vncProcess = null

function sh(cmd, args, opts = {}) {
  return spawn(cmd, args, { stdio: 'ignore', detached: true, ...opts })
}

function displayAlive() {
  return existsSync(`/tmp/.X11-unix/X${DISPLAY_NUM}`)
}

function vncAlive() {
  return new Promise((ok) => {
    const s = connect({ host: '127.0.0.1', port: VNC_PORT })
    s.once('connect', () => { s.destroy(); ok(true) })
    s.once('error', () => { s.destroy(); ok(false) })
    s.setTimeout(800, () => { s.destroy(); ok(false) })
  })
}

async function ensureDisplay() {
  if (!AUTO_START) return
  if (!displayAlive()) {
    log(`启动 Xvfb :${DISPLAY_NUM}`)
    displayProcess = sh(join(ROOT, 'wine/start-display.sh'), [])
    displayProcess.on('error', (e) => log('Xvfb 启动失败：', e.message))
    displayProcess.unref()
    for (let i = 0; i < 80 && !displayAlive(); i += 1) await new Promise((r) => setTimeout(r, 250))
    if (!displayAlive()) throw new Error(`Xvfb 没起来，看 ${ROOT}/wine/xvfb.log`)
  }
  if (!(await vncAlive())) await startVnc()
}

async function startVnc() {
  const bin = join(ROOT, 'root/usr/bin/x11vnc')
  if (!existsSync(bin)) throw new Error(`没有 x11vnc：${bin}（用 --no-web 装过的话重跑安装脚本）`)
  log(`启动 x11vnc :${DISPLAY_NUM} → 127.0.0.1:${VNC_PORT}`)
  vncProcess = sh(bin, [
    '-display', `:${DISPLAY_NUM}`,
    '-localhost', '-nopw', '-forever', '-shared',
    '-rfbport', String(VNC_PORT),
    '-noxdamage', '-noscr',
  ], {
    env: {
      ...process.env,
      PATH: `${ROOT}/xbin:${ROOT}/root/usr/bin:${process.env.PATH || ''}`,
      LD_LIBRARY_PATH: `${ROOT}/root/usr/lib/x86_64-linux-gnu:${ROOT}/root/lib/x86_64-linux-gnu${process.env.LD_LIBRARY_PATH ? ':' + process.env.LD_LIBRARY_PATH : ''}`,
    },
  })
  vncProcess.on('error', (e) => log('x11vnc 启动失败：', e.message))
  vncProcess.unref()
  for (let i = 0; i < 60; i += 1) {
    if (await vncAlive()) return
    await new Promise((r) => setTimeout(r, 200))
  }
  throw new Error('x11vnc 没起来')
}

// ---------------------------------------------------------------- 鉴权 ----
// 口令可以通过三种方式带上：?token=…、HTTP Basic、或页面首次访问后种下的 cookie。
// cookie 是必需的：noVNC 打开 WebSocket 时不会把页面 URL 上的 ?token= 带过去，
// 只带 cookie，所以页面一旦通过口令校验就要种一个。
const COOKIE_NAME = 'worldvnc'

function readCookie(req, name) {
  const raw = req.headers.cookie || ''
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=')
    if (idx < 0) continue
    if (part.slice(0, idx).trim() !== name) continue
    try {
      return decodeURIComponent(part.slice(idx + 1).trim())
    } catch {
      return part.slice(idx + 1).trim()
    }
  }
  return ''
}

function tokenFromQuery(url) {
  const q = url.searchParams.get('token')
  return q && q === TOKEN ? 'query' : ''
}

function tokenFromBasic(req) {
  const auth = req.headers.authorization || ''
  if (!auth.startsWith('Basic ')) return ''
  const [, pass] = Buffer.from(auth.slice(6), 'base64').toString().split(':')
  return pass === TOKEN ? 'basic' : ''
}

function tokenFromCookie(req) {
  return readCookie(req, COOKIE_NAME) === TOKEN ? 'cookie' : ''
}

function authorized(req, url) {
  if (!TOKEN) return true
  return Boolean(tokenFromQuery(url) || tokenFromBasic(req) || tokenFromCookie(req))
}

function deny(res) {
  res.writeHead(401, {
    'WWW-Authenticate': 'Basic realm="world-vnc"',
    'Content-Type': 'text/plain; charset=utf-8',
  })
  res.end('需要口令：在网址后加 ?token=... 或使用 Basic 认证\n')
}

// ------------------------------------------------------------- 静态文件 ----
async function serveStatic(req, res, url) {
  let path = decodeURIComponent(url.pathname)
  if (path === '/') path = '/vnc.html'
  if (path === '/status') return serveStatus(res)
  const target = normalize(join(NOVNC_DIR, path))
  if (!target.startsWith(NOVNC_DIR)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('forbidden\n')
    return
  }
  if (!existsSync(target) || !statSync(target).isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end(`404 ${path}\n`)
    return
  }
  const headers = {
    'Content-Type': MIME[extname(target).toLowerCase()] || 'application/octet-stream',
    'Cache-Control': 'no-cache',
  }
  // 首次带 ?token= 打开页面时种 cookie，后续 WebSocket 握手靠它鉴权
  if (TOKEN && req.url.includes('token=') && !tokenFromCookie(req)) {
    headers['Set-Cookie'] = `${COOKIE_NAME}=${encodeURIComponent(TOKEN)}; Path=/; HttpOnly; SameSite=Strict`
  }
  res.writeHead(200, headers)
  createReadStream(target).pipe(res)
}

async function serveStatus(res) {
  const body = JSON.stringify({
    display: `:${DISPLAY_NUM}`,
    displayAlive: displayAlive(),
    vncPort: VNC_PORT,
    vncAlive: await vncAlive(),
    novnc: NOVNC_DIR,
    token: TOKEN ? 'required' : 'none',
  }, null, 2)
  res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(body)
}

// ------------------------------------------------------------ WebSocket ----
const server = createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`)
  if (!authorized(req, url)) return deny(res)
  serveStatic(req, res, url).catch((e) => {
    log('静态请求出错：', e.message)
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('internal error\n')
  })
})

const wss = new WebSocketServer({
  noServer: true,
  handleProtocols: (protocols) => (protocols.has('binary') ? 'binary' : false),
})

server.on('upgrade', async (req, socket, head) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`)
  if (!authorized(req, url)) {
    socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n')
    socket.destroy()
    return
  }
  try {
    await ensureDisplay()
  } catch (e) {
    log('准备显示失败：', e.message)
    socket.write('HTTP/1.1 503 Service Unavailable\r\n\r\n')
    socket.destroy()
    return
  }
  wss.handleUpgrade(req, socket, head, (ws) => bridge(ws, req.socket.remoteAddress))
})

function bridge(ws, peer) {
  const tcp = connect({ host: '127.0.0.1', port: VNC_PORT })
  let closed = false
  const close = (why) => {
    if (closed) return
    closed = true
    log(`连接关闭（${peer}）：${why}`)
    try { ws.close() } catch {}
    try { tcp.destroy() } catch {}
  }
  tcp.on('connect', () => log(`连接建立（${peer}）→ 127.0.0.1:${VNC_PORT}`))
  tcp.on('data', (buf) => { if (ws.readyState === ws.OPEN) ws.send(buf, { binary: true }) })
  tcp.on('error', (e) => close(`tcp ${e.code || e.message}`))
  tcp.on('close', () => close('tcp 关闭'))
  ws.on('message', (data, isBinary) => {
    if (tcp.writable) tcp.write(Buffer.isBuffer(data) ? data : Buffer.from(data), 'binary')
    void isBinary
  })
  ws.on('close', () => close('ws 关闭'))
  ws.on('error', (e) => close(`ws ${e.message}`))
}

// ---------------------------------------------------------------- 启动 ----
server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    log(`端口 ${PORT} 已被占用；换个 PORT 或先停掉旧的 webvnc`)
    process.exit(1)
  }
  log('服务出错：', e.message)
  process.exit(1)
})

server.listen(PORT, HOST, async () => {
  const shown = HOST === '0.0.0.0' ? '<本机IP>' : HOST
  const suffix = TOKEN ? `?token=${TOKEN}` : '/'
  log(`world VNC: http://${shown}:${PORT}/${TOKEN ? suffix : ''}`)
  if (TOKEN) log(`本机打开：http://127.0.0.1:${PORT}/${suffix}`)
  else if (HOST !== '127.0.0.1') log('警告：监听非本机地址但没设 TOKEN，局域网内任何人都能操作这台桌面')
  if (AUTO_START) {
    try {
      await ensureDisplay()
      log(`显示 :${DISPLAY_NUM} 与 x11vnc:${VNC_PORT} 就绪`)
    } catch (e) {
      log('预启动失败（首次连接时会再试）：', e.message)
    }
  }
})

const shutdown = () => {
  log('退出，关闭子进程')
  try { vncProcess?.kill() } catch {}
  try { displayProcess?.kill() } catch {}
  server.close(() => process.exit(0))
  setTimeout(() => process.exit(0), 1500)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
