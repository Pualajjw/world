import { NOVNC_RELAY_PATH } from './browser-frame.js'

const READY = 'world:novnc-relay'

/** Only the parent opens the same-origin authenticated WSS. The opaque viewer never gets DSH cookies or a generic URL-opening API. */
export function attachNoVncRelay(frame, target) {
  let port, ws, disposed = false
  const ready = async event => {
    if (event.source !== frame.contentWindow || event.origin !== 'null' || event.data !== READY || !event.ports[0] || port) return
    port = event.ports[0]
    try {
      const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(target.href))
      if (disposed) return
      const selector = 'world.' + Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('')
      const url = new URL(NOVNC_RELAY_PATH, window.location.origin); url.protocol = 'wss:'
      ws = new WebSocket(url, ['binary', selector]); ws.binaryType = 'arraybuffer'
      ws.onopen = () => port.postMessage('open')
      ws.onmessage = e => { if (e.data instanceof ArrayBuffer) port.postMessage(e.data, [e.data]); else ws.close() }
      ws.onclose = e => port.postMessage(e.wasClean ? 'close' : 'failed')
      port.onmessage = e => {
        if (ws.readyState === WebSocket.OPEN && e.data instanceof Uint8Array) ws.send(e.data)
        else ws.close()
      }
    } catch { if (!disposed) port.postMessage('failed') }
  }
  window.addEventListener('message', ready)
  return () => {
    disposed = true; window.removeEventListener('message', ready); port?.close()
    if (ws) { ws.onmessage = ws.onopen = ws.onclose = null; ws.close() }
  }
}

/** WebSocket-like binary channel accepted by the upstream noVNC RFB constructor. */
export function viewerRelayChannel() {
  const { port1, port2 } = new MessageChannel()
  const channel = { readyState: WebSocket.CONNECTING, binaryType: 'arraybuffer', protocol: 'binary',
    onopen: null, onmessage: null, onclose: null, onerror: null,
    send(bytes) { port1.postMessage(bytes) }, // RFB reuses its send buffer: clone, never detach it.
    close() { port1.postMessage('close'); channel.readyState = WebSocket.CLOSING },
  }
  port1.onmessage = ({data}) => {
    if (data === 'open') { channel.readyState = WebSocket.OPEN; channel.onopen?.() }
    else if (data instanceof ArrayBuffer) channel.onmessage?.({data})
    else {
      channel.readyState = WebSocket.CLOSED
      channel.onclose?.({code: data === 'close' ? 1000 : 1006, wasClean: data === 'close'}); port1.close()
    }
  }
  window.parent.postMessage(READY, '*', [port2]) // no token or URL in the handshake
  return channel
}
