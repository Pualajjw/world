import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createConnection, createServer } from 'node:net'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'
import { createLinuxWebPower } from '../liunx/power/web-power.js'
import { createWorldPower } from '../power.js'

test('Linux Web: probe, fixed action frames, refusal and lost controller', async t => {
  const address = process.platform === 'win32' ? `\\\\.\\pipe\\world-power-${randomUUID()}` : join(tmpdir(), `world-${randomUUID()}.sock`)
  const requests = []; let response = 'READY\n'
  const server = createServer(socket => {
    let line = ''; socket.on('data', bytes => {
      line += bytes; if (line.endsWith('\n')) { requests.push(line); socket.end(response) }
    })
  })
  const ready = once(server,'listening'); server.listen(address); await ready
  const power = createLinuxWebPower({socketPath:'/fixture', connect:() => createConnection(address)})
  t.after(() => { if (server.listening) server.close() })
  assert.deepEqual(await power.call('probe'), {supported:true, target:'linux-web', name:'DSH Web 服务'})
  response = 'QUEUED\n'
  for (const action of ['shutdown','restart']) assert.deepEqual(await power.call(action,{target:'ignored', command:'ignored'}),{action,target:'linux-web'})
  await assert.rejects(power.call('reboot-host'),{code:'WORLD_POWER'})
  assert.deepEqual(requests,['WORLD-POWER/1 probe\n','WORLD-POWER/1 shutdown\n','WORLD-POWER/1 restart\n'])
  response = 'BUSY\n'; await assert.rejects(power.call('restart'), /等待执行/)
  for (const invalid of ['', 'READY\n', 'QUEUED\nNO', 'x'.repeat(64)]) {
    response = invalid; await assert.rejects(power.call('shutdown'), { code:'WORLD_POWER_UNAVAILABLE' })
  }
  await new Promise(r=>server.close(r))
  assert.equal((await power.probe()).supported,false)
  const unsupported = createWorldPower({platform:'linux',linuxSocketPath:'/nonexistent/world-dsh-control.sock'})
  assert.equal((await unsupported.call('probe')).supported,false)
  await assert.rejects(unsupported.call('restart'),{code:'WORLD_POWER_UNAVAILABLE'})
})
