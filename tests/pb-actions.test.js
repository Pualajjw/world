import assert from 'node:assert/strict'
import { test } from 'node:test'
import { tmpdir } from 'node:os'
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { PassThrough } from 'node:stream'
import { createPbActions } from '../world-vscode-pb/pb-actions.js'

const nativeDir = mkdtempSync(join(tmpdir(), 'world-native-run-'))
writeFileSync(join(nativeDir, 'pbnpm.exe'), 'fixture')
test.after(() => rm(nativeDir, { recursive:true, force:true }))

function fixture(writable = false, stderr = 'compile failed') {
  const root = join(tmpdir(), 'a.workspace'), target = join(tmpdir(),'a.pbt')
  let finish, args, policy = {mode:'workspace-write'}
  let markStarted
  const started = new Promise(r => { markStarted = r })
  const project = {root, pbtPath:target, kind:'pbt', pbVersion:90}
  const ctx = {sandboxPolicy:{resolve:() => policy},fs:{resolve:async p => p,contains:()=>writable},get:() => ({spawn(spec) {
    args = spec.argv; markStarted()
    return {done:new Promise(r => {finish = r}),collected:{stderr:{readFrom:()=>({text:stderr})}}}
  }})}
  const service = createPbActions(ctx, {roots:{project:async r => r === root ? project : null}, sessionOf:async () => ({}), writableRoots:()=>writable ? [tmpdir()] : [], python:()=> 'python.exe', toolDirs:()=>[nativeDir], platform: process.platform === 'linux' ? 'native-fixture' : process.platform})
  return {project,root,target,started,call:(op,p={})=>service.call(op,{sessionId:'s',root,...p}),finish:async code=>{finish({exitCode:code});await new Promise(setImmediate)},args:()=>args,policy:p=>{policy=p},service}
}
test('run uses the registered PBVM and PBT, never client-supplied exe or options; locks concurrent starts',async()=>{
  const f=fixture()
  const starts=await Promise.allSettled([f.call('run',{pbtPath:'bad.exe',pbVersion:123}),f.call('run')])
  assert.equal(starts.filter(x=>x.status==='fulfilled').length,1)
  assert.deepEqual(f.args(),[join(nativeDir,'pbnpm.exe'),'run',f.target,'--pb-version','90','--require-ide-mode'])
  assert.equal((await f.call('status')).running,true)
  assert.equal(await f.call('status',{sessionId:'other'}),null)
  await f.finish(1)
  assert.match((await f.call('status')).error,/compile failed/)
  await f.service.dispose()
})
test('reject wrong scope, read-only, binary build, and build outside writable roots',async()=>{
  const f=fixture()
  await assert.rejects(f.call('run',{root:tmpdir()}),/未登记/)
  f.policy({mode:'read-only'});await assert.rejects(f.call('run'),/只读/)
  f.policy({mode:'workspace-write'});f.project.kind='exe';await assert.rejects(f.call('build'),/还原/)
  f.project.kind='pbt';await assert.rejects(f.call('build',{mode:'embedded',directory:join(tmpdir(),'new-pb-build-test')}),/可写范围/)
  assert.equal(f.args(),undefined)
  await f.service.dispose()
})

test('build-pbd uses only the registered PBL, checks physical output permission and asks before overwriting', {skip:process.platform !== 'win32'}, async () => {
  const dir = await mkdtemp(join(tmpdir(),'world-pbd-action-')), lib=join(dir,'physical.pbl'), output=join(dir,'physical.pbd')
  const f=fixture(), other=fixture(true)
  try {
    await writeFile(lib,'library'); await writeFile(output,'keep')
    for (const job of [f,other]) job.project.pblMounts=[{name:'alias.pbl',path:lib}]
    await assert.rejects(f.call('build-pbd',{library:'alias.pbl'}),/可写/)
    await assert.rejects(other.call('build-pbd',{library:'../physical.pbl'}),/请选择/)
    await assert.rejects(other.call('build-pbd',{library:'physical.pbl'}),/找不到/)
    const options={library:'ALIAS.PBL',directory:'ignored',pbVersion:999}
    const prompt=await other.call('build-pbd',options)
    assert.equal(prompt.output,output); assert.equal(other.args(),undefined)
    await writeFile(output,'another-version'); await assert.rejects(other.call('build-pbd',{...options,overwrite:prompt.confirmOverwrite}),/已变化/)
    const next=await other.call('build-pbd',options)
    const job=await other.call('build-pbd',{...options,overwrite:next.confirmOverwrite})
    assert.equal(job.output,output); assert.deepEqual(other.args().slice(-5,-1),['build-pbd',other.target,'90',lib])
    await other.finish(0)
  } finally { await f.service.dispose(); await other.service.dispose(); await rm(dir,{recursive:true,force:true}) }
})

test('the native exit reason survives diagnostic output', async () => {
  const f = fixture()
  await f.call('run')
  await f.finish(-1073740940) // STATUS_HEAP_CORRUPTION as signed int32
  const {running, error} = await f.call('status')
  assert.equal(running, false)
  assert.match(error, /0xC0000374（Windows 检测到堆损坏）\ncompile failed/)
  await f.service.dispose()
})

test('only the host can allow PB8 temporary run files in a writable PBT directory', async () => {
  for (const writable of [false, true]) {
    const f = fixture(writable)
    f.project.pbVersion = 80
    await f.call('run', { allowLocalRunFiles: !writable })
    assert.equal(f.args().includes('--allow-local-run-files'), writable)
    await f.finish(0)
    await f.service.dispose()
  }
})

test('PB9+ prefers the native IDE-mode worker to Python for every registered version', async () => {
  const f = fixture()
  for (const version of [90,100,115,125,126,170,190,2022,250,2025]) {
    f.project.pbVersion=version
    await f.call('run', {tempRoot:'untrusted', pbVersion:80})
    assert.deepEqual(f.args(),[join(nativeDir,'pbnpm.exe'),'run',f.target,'--pb-version',String(version),'--require-ide-mode'])
    await f.finish(0)
  }
  await f.service.dispose()
})

test('PB diagnostics expose only the worker temp enum and exit facts; existing errors omit the preamble', async () => {
  const f=fixture(false, 'WORLD_PB_TEMP:unavailable\r\nprivate compiler output')
  f.project.pbVersion=80
  const first=await f.call('run'); const id=first.diagnostics.id
  assert.equal(first.diagnostics.temp,'unavailable'); assert.ok(first.diagnostics.spawned)
  await f.finish(1); const last=await f.call('status')
  assert.equal(last.diagnostics.id,id); assert.equal(last.diagnostics.exitCode,1); assert.ok(last.diagnostics.elapsedMs>=0)
  assert.ok(!JSON.stringify(last.diagnostics).includes('compiler'));assert.match(last.error,/private compiler output/);assert.doesNotMatch(last.error,/WORLD_PB_TEMP/)
  await f.service.dispose()
})

test('Linux F5 uses only host Wine settings, translates PBT paths, waits for the app and keeps its URL out of status', async () => {
  const root = resolve('app.workspace'), target = join(tmpdir(),'a.pbt')
  const env = { DISPLAY: ':9', WINEPREFIX: '/home/test/prefix', WORLD_PB_WINE: '/opt/wine/wine',
    WORLD_PB_WINEPATH: '/opt/wine/winepath', WORLD_PB_PYTHON: '/opt/pb/python.exe',
    WORLD_PB_NOVNC_URL: 'http://vnc.test:6080/?' + new URLSearchParams({token:'gateway'}) }
  const project = {pbtPath:target, kind:'pbt', pbVersion:80}
  let end, finishMap, stdin, stderr = 'some wine loader diagnostics before the worker starts\n'
  const calls = [], ctx = {fs:{resolve:async p=>p,contains:()=>false},sandboxPolicy:{resolve:()=>({mode:'workspace-write'})}, get:()=>({spawn(spec) {
    calls.push(spec)
    if (spec.argv[0] === env.WORLD_PB_WINEPATH) return { done: new Promise(r=>{finishMap=r}), collected:{stdout:{readFrom:()=>({
      text: (project.kind === 'exe' ? ['P:\\PB project\\a.exe'] : ['X:\\python.exe','X:\\World\\pb-project.py', 'P:\\PB project\\a.pbt', 'T:\\scratch']).join('\r\n') + '\r\n', lossy:false })}} }
    return { stdin:stdin=new PassThrough(),done:new Promise(r=>{end=r}), collected:{stderr:{readFrom:()=>({text:stderr,lossy:false})}} }
  }})}
  const service = createPbActions(ctx,{roots:{project:async()=>project},sessionOf:async()=>({}), writableRoots:()=>[tmpdir()], platform:'linux',env})
  const call = op => service.call(op,{root,sessionId:'s', DISPLAY:':666', viewerUrl:'untrusted', pbtPath:'untrusted'})
  const start = await call('run')
  assert.equal(start.viewerUrl,env.WORLD_PB_NOVNC_URL); assert.equal(start.waitForWorker,true)
  assert.equal(start.diagnostics.spawned,false)
  await assert.rejects(call('run'),/已有任务/)
  finishMap({exitCode:0}); await new Promise(setImmediate)
  assert.equal(calls[0].argv[0],env.WORLD_PB_WINEPATH); assert.ok(calls[0].argv.includes(target))
  assert.ok(calls[0].argv.includes(resolve(import.meta.dirname,'../world-vscode-pb/pb-project.py')), 'shared Python worker stays in the plugin root')
  const helper=resolve(import.meta.dirname,'../world-vscode-pb/liunx/world/vendor/pb-run-job.exe')
  assert.ok(existsSync(helper))
  assert.deepEqual(calls[1].argv,[env.WORLD_PB_WINE,helper,'X:\\python.exe','-I','-B','-u','X:\\World\\pb-project.py',
    '--temp-root','T:\\scratch','run','P:\\PB project\\a.pbt','80'])
  for (const spec of calls) {
    assert.equal(spec.env.DISPLAY,':9'); assert.equal(spec.env.WINEPREFIX,env.WINEPREFIX)
    assert.ok(Object.hasOwn(spec.env,'WORLD_PB_NOVNC_URL')); assert.equal(spec.env.WORLD_PB_NOVNC_URL,undefined)
  }
  assert.equal((await call('status')).diagnostics.temp,null)
  stderr += 'WORLD_PB_TEMP:system\n'
  assert.equal((await call('status')).diagnostics.temp,'system')
  end({exitCode:0}); await new Promise(setImmediate)
  const done = await call('status'); assert.equal(done.running,false); assert.equal(done.diagnostics.id,start.diagnostics.id)
  assert.ok(!JSON.stringify(done).includes('gateway'))
  project.pbtPath = resolve('PB project','a.exe'); project.kind='exe'
  const exe = await call('run'); assert.equal(exe.waitForWorker,false); finishMap({exitCode:0}); await new Promise(setImmediate)
  assert.deepEqual(calls.at(-1).argv,[env.WORLD_PB_WINE,helper,'P:\\PB project\\a.exe']); assert.equal(calls.at(-1).stdio.stdin,'pipe')
  const stop = (sessionId,id) => service.call('stop',{root,sessionId,id})
  await stop('s',start.diagnostics.id); await stop('other',exe.diagnostics.id)
  assert.equal(stdin.writableEnded,false); assert.equal((await call('status')).running,true)
  const stopped=stop('s',exe.diagnostics.id); await new Promise(setImmediate); assert.equal(stdin.writableEnded,true)
  end({exitCode:199}); assert.deepEqual(await stopped,{running:false}); assert.equal((await call('status')).error,'')
  env.DISPLAY=''; await assert.rejects(call('run'),/DISPLAY/)
  env.WORLD_PB_NOVNC_URL=''; await assert.rejects(call('run'),/WORLD_PB_NOVNC_URL/)
  await service.dispose()
})

for (const platform of ['win32', 'linux']) {
  test(`${platform}: F5 with only pbnpm runs the registered PBT and tracks its exit`, async t => {
    const bin = await mkdtemp(join(tmpdir(), 'world cli '))
    t.after(() => rm(bin, { recursive: true, force: true }))
    const cli = join(bin, 'pbnpm.exe'), target = join(bin, 'calc.pbt'), root = join(bin, 'calc.workspace')
    const env = { DISPLAY: ':1', WORLD_PB_NOVNC_URL: 'http://vnc.test:6080/?token=private' }
    const mapped = 'P:\\PB files\\calc.pbt', calls = []
    let end
    const ctx = { sandboxPolicy:{resolve:()=>({mode:'workspace-write'})}, get:()=>({spawn(spec) {
      calls.push(spec)
      if (spec.argv[0] === 'winepath') return {done:Promise.resolve({exitCode:0}),collected:{stdout:{readFrom:()=>({text:'P:\\pbnpm.exe\n'+mapped+'\n'})}}}
      return {stdin:new PassThrough(),done:new Promise(r=>{end=r}), collected:{stderr:{readFrom:()=>({text:'missing project library'})}}}
    }}) }
    const service = createPbActions(ctx, { platform, env, python: required => { assert.equal(required, false); return null },
      toolDirs:()=>[bin], writableRoots:()=>[], sessionOf:async()=>({}), roots:{project:async()=>({pbtPath:target,kind:'pbt',pbVersion:90})} })
    t.after(() => service.dispose())
    const call = op => service.call(op, {root, sessionId:'s', pbnpmPath:'untrusted.exe', pbtPath:'other.pbt', pbVersion:125})
    await assert.rejects(call('run'), /pbnpm\.exe/)
    await writeFile(cli, 'fixture')
    const job = await call('run')
    await new Promise(setImmediate)
    if (platform === 'linux') {
      assert.equal(job.waitForWorker,false)
      assert.equal(job.viewerUrl,env.WORLD_PB_NOVNC_URL)
      assert.deepEqual(calls[0].argv,['winepath','-w',cli,target])
      assert.deepEqual(calls[1].argv,['wine',resolve(import.meta.dirname,'../world-vscode-pb/liunx/world/vendor/pb-run-job.exe'),'P:\\pbnpm.exe','run',mapped,'--pb-version','90','--require-ide-mode'])
      assert.equal(calls[1].env.WORLD_PB_NOVNC_URL,undefined)
    } else assert.deepEqual(calls[0].argv,[cli,'run',target,'--pb-version','90','--require-ide-mode'])
    assert.equal(calls.at(-1).cwd,dirname(target))
    await assert.rejects(call('run'), /已有任务/)
    end({exitCode:1}); await new Promise(setImmediate)
    const done = await call('status')
    assert.equal(done.running,false); assert.equal(done.diagnostics.exitCode,1)
    assert.match(done.error,/missing project library/)
    assert.ok(!JSON.stringify(done).includes('private'))
  })
}
