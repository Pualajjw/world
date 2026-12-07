import { test } from 'node:test'
import assert from 'node:assert/strict'
import { gzipSync } from 'node:zlib'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createDropInstaller } from '../drop-installer.js'

const identity = {name:'@local/dsh-demo', version:'1.0.3'}
function bundle(manifest) {
  const header = Buffer.alloc(512), payload = Buffer.from(JSON.stringify(manifest))
  header.write('package/package.json'); header.write(payload.length.toString(8).padStart(11,'0'),124); header[156] = 48
  return gzipSync(Buffer.concat([header, payload, Buffer.alloc(512 - payload.length%512 + 1024)]))
}
async function fixture(t) {
  const cache = await mkdtemp(join(tmpdir(),'world-drop-')), calls = []
  const service = createDropInstaller({get:()=>({
    async inspect(spec){calls.push(['inspect',spec]);return {status:'accepted'}},
    async installBundle(spec,opts){calls.push(['install',spec,opts]);return {application:'restart-required'}}
  })},cache)
  t.after(async()=>{service.dispose();await rm(cache,{recursive:true,force:true})})
  const bytes = bundle({...identity,dsh:{bundle:{patch:'./patch.yml'}}})
  const send = (body=bytes, headers={})=>service.upload(new Request('http://local/api/world-drop-plugin/upload',
    {method:'POST',headers:{'content-type':'application/octet-stream', ...headers},body}))
  return {cache,calls,bytes,service,send,prepare:async()=> (await (await send()).json()).value}
}
test('only a confirmed, one-use token installs the reviewed bytes and manifest identity',async t=>{
  const {cache,calls,bytes,service,prepare}=await fixture(t), {token,name,version}=await prepare()
  assert.deepEqual({name,version},identity);assert.deepEqual(await readdir(cache),[])
  await assert.rejects(service.call('install',{token}),/确认/)
  await assert.rejects(service.call('install',{spec:'file:untrusted.tgz',confirmed:true}),/确认/)
  assert.deepEqual(calls,[])
  const result=await service.call('install',{token,confirmed:true,spec:'file:untrusted.tgz',approvedBuilds:['ignored']})
  assert.equal(result.restartRequired,true);const [[,spec],[,actual,opts]]=calls;assert.equal(spec,actual)
  assert.match(spec,/[0-9a-f]{64}\.tgz$/);assert.deepEqual(await readFile(spec.slice(5)),bytes)
  assert.deepEqual(opts.expected,identity);assert.equal(opts.approvedBuilds,undefined)
  await assert.rejects(service.call('install',{token,confirmed:true}),/失效/)
})
test('unconfirmed uploads do not reach disk or manager; reject malformed, oversized and non-bundle drops',async t=>{
  const {send,prepare,calls,service,cache}=await fixture(t)
  for(const [bytes,reason] of [[Buffer.from('not-a-tarball'),/TGZ/],[bundle(identity),/bundle/]]) {
    const r=await (await send(bytes)).json();assert.equal(r.ok,false);assert.match(r.error.message,reason)
  }
  assert.equal((await send(undefined,{'content-type':'text/plain'})).status,415)
  assert.equal((await send(undefined,{'content-length':String(32*1024*1024+1)})).status,413)
  const {token}=await prepare();await service.call('discard',{token});await assert.rejects(service.call('install',{token,confirmed:true}),/失效/)
  assert.deepEqual(calls,[]);assert.deepEqual(await readdir(cache),[])
})
