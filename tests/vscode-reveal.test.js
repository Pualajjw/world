import assert from 'node:assert/strict'
import test from 'node:test'
import {nativeFileAction} from '../vscode-reveal.js'
import {createLocalFileTickets} from '../vscode-file-tickets.js'
import {fileActionPlatform} from '../vscode-file-client.js'
import {createFileTransfers} from '../vscode-file-transfer.js'
import {readFile,stat} from 'node:fs/promises'
const signal=new AbortController().signal

test('RPC tickets only run after a local app POST, once; failures are not successes',async t=>{
  const service=createLocalFileTickets(); t.after(()=>service.dispose()); let runs=0
  const {url}=await service.prepare(()=>{runs++;return 'confirmed'}), headers={Origin:'dsh-app://app','X-World-File-Action':'1'}
  for (const origin of ['https://example.org','http://localhost','null','']) assert.equal((await fetch(url,{method:'POST',headers:{...headers,Origin:origin}})).status,403)
  assert.equal((await fetch(url,{method:'GET',headers})).status,403); assert.equal(runs,0)
  assert.equal((await fetch(url,{method:'OPTIONS',headers})).status,204)
  assert.equal((await (await fetch(url,{method:'POST',headers})).json()).message,'confirmed');assert.equal(runs,1)
  assert.equal((await fetch(url,{method:'POST',headers})).status,410)
  const bad=await service.prepare(()=>{throw Error('not shown')});assert.equal((await fetch(bad.url,{method:'POST',headers})).status,422)
})
test('only the product renderer is native; localhost, paired web and mobile never qualify',()=>{
  const w={location:new URL('dsh-app://app/'),document:{documentElement:{dataset:{platform:'win32'}}},dshDesktop:{deviceInfo(){}}}
  assert.equal(fileActionPlatform(w),'win32');assert.equal(fileActionPlatform({...w,__WORLD_MOBILE_ACCESS__:true}),'')
  for(const url of ['http://127.0.0.1:3000','https://remote','dsh-app://shell/']) assert.equal(fileActionPlatform({...w,location:new URL(url)}),'')
})
test('native selection uses platform file managers; a Windows timeout cannot yield a visible receipt',async()=>{
  const calls=[], run=async(cmd,args,opts)=>{calls.push({cmd,args,opts});return ''}
  const path='C:\\目录 空格\\a&b.txt'
  await nativeFileAction('copy',path,signal,{run,platform:'win32'});assert.equal(calls.at(-1).opts.env.WORLD_FILE_TARGET,path);assert(!calls.at(-1).args.includes(path))
  await assert.rejects(nativeFileAction('reveal',path,signal,{platform:'win32',run:()=>{throw Error('timeout')}}),/未能确认/)
  await nativeFileAction('reveal','/a b',signal,{platform:'darwin',run});assert.deepEqual(calls.at(-1).args,['-R','/a b'])
  await nativeFileAction('reveal','/a b',signal,{platform:'linux',run});assert(calls.at(-1).args.includes('org.freedesktop.FileManager1.ShowItems'))
  for (const env of [{DISPLAY:':0'},{WAYLAND_DISPLAY:'wayland-0'}]) {
    let clipboard;const testRun=async(cmd,args,opts)=>{if(opts.input) clipboard=opts.input;return clipboard}
    await nativeFileAction('copy','/test/file A',signal,{platform:'linux',env,run:testRun});assert.match(clipboard,/^copy\nfile:.*file%20A$/)
  }
})
test('mounted PBL copy exports a named GBK file, not a path string or UTF-8 draft; ZIP bytes unchanged',async t=>{
  const target={},pb={config:{projects:{library:()=>({path:'/actual/demo.pbl'})}},overlay:{isVirtual:g=>g===target}},host={}
  host[Symbol.for('@local/dsh-pbnpm/filesystem')]={records:new Map([['pb',pb]])}
  const fs={processPath:()=>'/project/demo.pbl/w_一.srw',stat:async()=>({type:'file',version:'v1'}),readBytes:async()=>Buffer.from('中文')}
  const x=createFileTransfers(host,fs,{isMember:()=>false});t.after(()=>x.dispose())
  let materialized;await x.native('copy',{target,entry:{type:'file'}},signal,async(op,path)=>{materialized=path;assert(path.endsWith('w_一.srw'));assert.deepEqual(await readFile(path),Buffer.from('d6d0cec4','hex'));return 'copied'})
  assert.equal((await x.download(target,signal)).data,Buffer.from('d6d0cec4','hex').toString('base64'));
  const zipTarget={}, raw=Buffer.from([0,254,13,10]), z=createFileTransfers(host,{...fs,readBytes:async()=>raw},{isMember:t=>t===zipTarget})
  assert.deepEqual(Buffer.from((await z.download(zipTarget,signal)).data,'base64'),raw);await z.dispose();await x.dispose();await assert.rejects(stat(materialized),{code:'ENOENT'})
})
