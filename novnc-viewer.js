/** Runs only inside the opaque, scripts-only iframe, never in the World shell. */
import { viewerRelayChannel } from './novnc-transport.js'
import RFB from '@novnc/novnc'

const status = document.getElementById('status')
const form = document.querySelector('form')
const url = decodeURIComponent(document.body.dataset.socket)
delete document.body.dataset.socket
let rfb, failure, connected = false
function show(text) {
  status.textContent = text
  status.hidden = !text
}
try {
  rfb = new RFB(document.getElementById('screen'), url || viewerRelayChannel(), { shared: true, wsProtocols: ['binary'] })
  rfb.scaleViewport = true // scale locally; do not resize Wine's desktop for other clients
  rfb.addEventListener('connect', () => { connected = true; show('') })
  rfb.addEventListener('credentialsrequired', ({ detail: { types } }) => {
    if (types.some(key => !['username', 'password'].includes(key))) {
      failure = '此连接要求查看器不支持的凭据。'; rfb.disconnect(); return
    }
    for (const input of form.querySelectorAll('input')) {
      input.disabled = !types.includes(input.name)
      input.parentElement.hidden = input.disabled
    }
    show('请输入 Linux VNC 服务要求的凭据。')
    form.hidden = false
    form.querySelector('input:enabled')?.focus()
  })
  form.addEventListener('submit', event => {
    event.preventDefault()
    const credentials = Object.fromEntries(new FormData(form))
    form.reset(); form.hidden = true; show('正在验证 VNC 凭据…')
    rfb.sendCredentials(credentials)
  })
  rfb.addEventListener('securityfailure', () => { failure = 'VNC 身份验证失败，请检查凭据后刷新重试。' })
  rfb.addEventListener('serververification', () => {
    failure = '此服务要求验证服务器身份，当前查看器不支持此验证。'; rfb.disconnect()
  })
  rfb.addEventListener('disconnect', ({ detail }) => {
    form.reset(); form.hidden = true
    show(failure || (connected ? '远程桌面连接已中断。请先点击 World 窗口中的刷新按钮重连；刷新不会再次启动 PB 工程。'
      : detail.clean ? '远程桌面已断开，可点击 World 窗口中的刷新按钮重连。'
      : !url ? 'noVNC 中转连接失败。请确认 DSH 服务的 WORLD_PB_NOVNC_URL 与此链接一致、宿主可达网关，且 HTTPS 入口支持 WebSocket Upgrade。'
      : '无法连接远程桌面。请检查网络、token 和 /websockify 服务，然后点击刷新重试。'))
  })
  window.addEventListener('pagehide', () => rfb.disconnect(), { once: true })
} catch {
  show('无法启动 noVNC 查看器，请检查浏览器是否允许 WebSocket 连接。')
}
