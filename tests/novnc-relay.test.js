import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { createNoVncRelay } from '../world-vscode-pb/novnc-relay.js'
import { noVncSocketUrl } from '../browser-frame.js'

test('relay is owner-only, accepts no destination parameter and must match the configured gateway', () => {
  const config = 'http://localhost:6080/?' + new URLSearchParams({token:'local-test'})
  const relay = createNoVncRelay(config)
  assert.equal(relay.auth, 'required')
  const tag = createHash('sha256').update(noVncSocketUrl(config).href).digest('hex')
  const headers = {origin:'https://world.test',host:'world.test',upgrade:'websocket','sec-websocket-version':'13',
    'sec-websocket-key':'dGhlIHNhbXBsZSBub25jZQ==','sec-websocket-protocol':`binary, world.${tag}`}
  for (const [gateway, path, overrides, kind, status] of [
    [relay,relay.path,{},undefined,403], [relay,relay.path,{},'guest',403],
    [relay,relay.path,{origin:'null'},'owner',403], [relay,relay.path,{origin:'https://another.test'},'owner',403],
    [relay,relay.path,{'sec-websocket-protocol':'binary, world.unknown'},'owner',403],
    [relay,relay.path + '?target=other',{},'owner',403], [relay,relay.path,{'sec-websocket-key':''},'owner',400],
    [createNoVncRelay(''),relay.path,{},'owner',403],
  ]) {
    const socket = new EventEmitter(); let response; socket.end = text => { response=text }
    gateway.handler({method:'GET',url:path,headers:{...headers,...overrides}},socket,Buffer.alloc(0),kind && {principal:{kind}})
    assert.ok(response.startsWith(`HTTP/1.1 ${status} `))
    assert.ok(!response.includes(tag)); gateway.dispose()
  }
})

test('rc.5 uses host admission only for valid requests without a dispatched peer', async () => {
  const config = 'http://localhost:6080/?token=fixture'
  const key = createHash('sha256').update(noVncSocketUrl(config).href).digest('hex')
  const req = { method:'GET', url:'/api/world-novnc/socket', headers:{origin:'https://world.test',host:'world.test',upgrade:'websocket',
    'sec-websocket-version':'13','sec-websocket-key':Buffer.alloc(16).toString('base64'),'sec-websocket-protocol':`binary, world.${key}`} }
  let result, calls = 0, released = 0
  const relay = createNoVncRelay(config,{admitConnection(request) { assert.equal(request,req); calls++; return result }})
  function status(request, peer) {
    const socket = new EventEmitter(); let response; socket.end = text => { response = text; socket.emit('close') }
    relay.handler(request,socket,Buffer.alloc(0),peer)
    return Number(response.split(' ')[1])
  }
  assert.equal(status({...req,url:req.url+'?other'}),403)
  assert.equal(status(req,{principal:{kind:'guest'}}),403)
  assert.equal(calls,0)
  for (const rejection of [401,403,409]) { result={rejection}; assert.equal(status(req),rejection) }
  result = {peer:{principal:{kind:'guest'}},release:async()=>{released++}}
  assert.equal(status(req),403); assert.equal(released,1); assert.equal(calls,4)
  relay.dispose()
})
