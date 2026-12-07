/** One-use local confirmation. The authenticated host RPC can prepare but cannot perform a GUI action.
 * Only the app renderer on the same machine can redeem its ticket; never proxy this port to Web clients. */
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
const origin = 'dsh-app://app'
export function createLocalFileTickets() {
  const tickets = new Map(), jobs = new Set(), lifetime = new AbortController()
  let server, ready
  function listen() {
    server = createServer(async (req, res) => {
      if (req.headers.host !== `127.0.0.1:${server.address()?.port}` || req.headers.origin !== origin) { res.writeHead(403).end(); return }
      res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Cache-Control','no-store')
      if (req.method === 'OPTIONS') {
        res.writeHead(204, {'Access-Control-Allow-Methods':'POST','Access-Control-Allow-Headers':'X-World-File-Action','Access-Control-Allow-Private-Network':'true'}).end(); return
      }
      if (req.method !== 'POST' || req.headers['x-world-file-action'] !== '1') { res.writeHead(403).end(); return }
      const ticket = tickets.get(req.url); tickets.delete(req.url)
      if (!ticket || ticket.until < Date.now()) { res.writeHead(410).end(); return }
      const job = Promise.resolve().then(()=>ticket.run(lifetime.signal)); jobs.add(job)
      try { const message = await job; res.writeHead(200, {'Content-Type':'application/json'}).end(JSON.stringify({message})) }
      catch (error) { res.writeHead(422, {'Content-Type':'application/json'}).end(JSON.stringify({error:String(error?.message || error)})) }
      finally { jobs.delete(job) }
    })
    return new Promise((resolve,reject) => { server.once('error', reject); server.listen(0,'127.0.0.1', () => { server.unref(); resolve(server.address().port) }) })
  }
  return { async prepare(run) {
    lifetime.signal.throwIfAborted(); const port = await (ready ??= listen()); lifetime.signal.throwIfAborted()
    for (const [id,t] of tickets) if (t.until <= Date.now()) tickets.delete(id)
    if (tickets.size >= 64) throw Error('文件操作过多，请稍后再试。')
    const id = '/' + randomUUID(); tickets.set(id,{until:Date.now()+15000,run}); return {url:`http://127.0.0.1:${port}${id}`}
  }, async dispose() { lifetime.abort(); tickets.clear(); if (ready) await ready.catch(()=>{}); server?.close(); server?.closeAllConnections(); await Promise.allSettled(jobs) } }
}
