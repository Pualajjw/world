/** HTTPS World -> fixed HTTP noVNC. No URL in the request, no redirects, no DSH headers upstream. */
import { request } from 'node:http'
import { createHash } from 'node:crypto'
import { noVncSocketUrl, NOVNC_RELAY_PATH } from '../browser-frame.js'

export function createNoVncRelay(configuredUrl, connection) {
  const target = noVncSocketUrl(configuredUrl)
  const selector = target?.protocol === 'ws:' && 'world.' + createHash('sha256').update(target.href).digest('hex')
  if (selector) target.protocol = 'http:'
  const sessions = new Set()
  return {
    path: NOVNC_RELAY_PATH, auth: 'required',
    handler(req, socket, head, peer) {
      socket.on('error', () => {})
      const refuse = status => socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
      let origin
      try { origin = new URL(req.headers.origin) } catch { return refuse('403 Forbidden') }
      const offers = String(req.headers['sec-websocket-protocol'] || '').split(',').map(p => p.trim())
      if (!['https:', 'http:'].includes(origin.protocol) || origin.origin !== req.headers.origin
        || origin.host !== req.headers.host || req.url !== NOVNC_RELAY_PATH || !selector || !offers.includes(selector)) return refuse('403 Forbidden')
      const key = req.headers['sec-websocket-key']
      if (req.method !== 'GET' || req.headers.upgrade?.toLowerCase() !== 'websocket' || req.headers['sec-websocket-version'] !== '13'
        || !/^[a-zA-Z0-9+/]{22}==$/.test(key || '') || !offers.includes('binary')) return refuse('400 Bad Request')
      if (sessions.size >= 16) return refuse('503 Service Unavailable')
      // rc.5 passes only (req, socket, head). Its connection service, not the relay,
      // validates the session and claims the socket. Newer hosts already did this.
      if (peer === undefined && typeof connection?.admitConnection === 'function') {
        const admission = connection.admitConnection(req)
        if ('rejection' in admission) {
          const status = { 401: '401 Unauthorized', 409: '409 Conflict' }[admission.rejection]
          return refuse(status || '403 Forbidden')
        }
        if (socket.destroyed || admission.peer?.principal?.kind !== 'owner') {
          void admission.release().catch(() => {})
          return refuse('403 Forbidden')
        }
        socket.once('close', () => { void admission.release().catch(() => {}) })
        peer = admission.peer
      }
      if (peer?.principal?.kind !== 'owner') return refuse('403 Forbidden')
      const upstream = request(target, { headers: { Connection: 'Upgrade', Upgrade: 'websocket', Origin: target.origin,
        'Sec-WebSocket-Key': key, 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Protocol': 'binary' } })
      let remote
      const close = () => { sessions.delete(close); clearTimeout(timer); upstream.destroy(); remote?.destroy(); socket.destroy() }
      const timer = setTimeout(close, 10000); timer.unref()
      sessions.add(close)
      socket.once('close', close); socket.once('error', close)
      upstream.once('error', close)
      upstream.once('response', res => { res.destroy(); close() })
      upstream.once('upgrade', (res, stream, initial) => {
        remote = stream; clearTimeout(timer)
        const accept = createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')
        if (socket.destroyed || res.statusCode !== 101 || res.headers['sec-websocket-accept'] !== accept
          || res.headers['sec-websocket-protocol'] !== 'binary' || res.headers['sec-websocket-extensions']) return close()
        remote.once('error', close); remote.once('close', close)
        socket.write(`HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Accept: ${accept}\r\nSec-WebSocket-Protocol: binary\r\n\r\n`)
        if (initial.length) socket.write(initial)
        if (head.length) remote.write(head)
        remote.pipe(socket); socket.pipe(remote)
      })
      upstream.end()
    },
    dispose() { for (const close of sessions) close() },
  }
}
