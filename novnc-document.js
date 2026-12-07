import buttons from './buttons.css'
import { digest, script } from './vendor/novnc-script.js'

/** socket is a URL returned by noVncSocketUrl, never an arbitrary HTML or script URL. */
export function noVncDocument(socket, relay = false) {
  return `<!doctype html><html lang="zh-CN" data-world-buttons><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${digest}'; connect-src ${relay ? "'none'" : socket.origin}; img-src data: blob:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer"><title>noVNC 远程桌面</title>
<style>html,body,#screen{height:100%;margin:0}body{display:flex;flex-direction:column}#screen{min-height:0;flex:1}${buttons}</style></head>
<body data-socket="${relay ? '' : encodeURIComponent(socket.href)}"><div id="status" role="status">正在连接 noVNC…</div>
<form hidden autocomplete="off"><label hidden>用户名 <input name="username"></label>
<label hidden>VNC 密码 <input name="password" type="password"></label><button>连接</button></form>
<div id="screen"></div><script type="module">${script}</script></body></html>`
}
