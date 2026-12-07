/** A Linux Web host can request lifecycle changes, but cannot choose the host command or its target. */
import { createConnection } from 'node:net'
import { posix } from 'node:path'

const defaultSocket = '/run/world-dsh-power/control.sock'
const unavailable = 'Linux 电源控制器不可用。请让管理员检查宿主机的 world-dsh-power.socket、套接字挂载及访问权限。'

export function createLinuxWebPower({ socketPath = process.env.WORLD_DSH_POWER_SOCKET || defaultSocket, connect = createConnection } = {}) {
  function exchange(operation) {
    return new Promise((resolve, reject) => {
      if (!posix.isAbsolute(socketPath)) throw new Error('WORLD_DSH_POWER_SOCKET 必须是绝对路径。')
      const socket = connect({ path: socketPath })
      const timer = setTimeout(() => finish(new Error('电源控制请求超时，请检查 DSH 服务状态。')), 7000)
      let reply = ''
      function finish(error) {
        clearTimeout(timer); socket.destroy()
        if (error) reject(error); else resolve()
      }
      socket.once('connect', () => socket.write(`WORLD-POWER/1 ${operation}\n`))
      socket.setEncoding('utf8')
      socket.on('data', chunk => {
        reply += chunk
        if (reply.length > 32) finish(new Error(unavailable))
      })
      socket.once('error', () => finish(new Error(unavailable)))
      socket.once('end', () => {
        const expected = operation === 'probe' ? 'READY\n' : 'QUEUED\n'
        finish(reply === expected ? null : new Error(reply === 'BUSY\n' ? '已有 DSH 电源操作等待执行。' : unavailable))
      })
    })
  }
  async function probe() {
    try { await exchange('probe'); return { supported: true, target: 'linux-web', name: 'DSH Web 服务' } }
    catch (error) { return { supported: false, reason: error.message } }
  }
  return { probe, async call(operation) {
    if (operation === 'probe') return probe()
    if (operation !== 'shutdown' && operation !== 'restart') throw Object.assign(new Error('不支持的电源操作。'), { code: 'WORLD_POWER' })
    try { await exchange(operation) }
    catch (error) { throw Object.assign(error, { code: 'WORLD_POWER_UNAVAILABLE' }) }
    return { action: operation, target: 'linux-web' }
  } }
}
