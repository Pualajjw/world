import test from 'node:test'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {createPackageService} from '../world-vscode-pb/package-service.js'

async function fixture(t) {
  const parent=await mkdtemp(join(tmpdir(),'world-package-unit-')), dir=join(parent,'projects'), other=join(parent,'other')
  await mkdir(dir);await mkdir(other);const exe=join(parent,process.platform==='win32'?'pbnpm.exe':'pbnpm');await writeFile(exe,'fixture, not executed')
  const items=[join(dir,'a.pbt'),join(dir,'b.exe'),join(other,'c.pbt')].map((pbtPath,i)=>({pbtPath,kind:i===1?'exe':'pbt',plugin:i===1?'pbnpm-pbd':'pbnpm',root:pbtPath+'.workspace',pbVersion:80}))
  for(const p of items)await writeFile(p.pbtPath,'project fixture')
  const store={at:r=>items.find(p=>p.root===r),list:()=>items}, ctx={fs:{resolve:async p=>p,contains:(a,b)=>a===b}, sandboxPolicy:{resolve:()=>({mode:'workspace-write',workspaceRoot:dir})}}
  Object.defineProperty(ctx.fs,Symbol.for('@local/dsh-pbnpm/filesystem'),{value:{records:new Map(items.map(p=>[p.plugin,{config:{projects:store}}]))}})
  const service=createPackageService(ctx,{roots:{project:async r=>store.at(r)},sessionOf:async()=>({}),toolDirs:()=>[parent],writableRoots:p=>[p.workspaceRoot]})
  const call=(n,op,value)=>service.call(op,{root:items[n].root,sessionId:'test',expectedTarget:items[n].pbtPath,expectedVersion:80,value})
  t.after(async()=>{service.dispose();await rm(parent,{force:true,recursive:true})});return {ctx,dir,other,call,exe,items}
}
test('one confined mutation per physical directory, no CLI for listing or out-of-scope targets', async t=>{
  const f=await fixture(t);let started,finish,spawns=0;const launch=new Promise(r=>{started=r}),done=new Promise(r=>{finish=r})
  f.ctx.get=n=>n==='sandbox'?{confine:async(argv,policy)=>{assert.equal(policy.workspaceRoot,f.dir);assert.deepEqual(argv,[f.exe,'install','pbidea','--pb','80','--pbt',f.items[0].pbtPath]);return {argv:['confined',...argv]}}}:{spawn:spec=>{assert.equal(spec.argv[0],'confined');assert.equal(spec.cwd,f.dir);spawns++;started();return {done,terminate(){},waitForExit:async()=>true}}}
  const first=f.call(0,'install','pbidea');await launch
  try {await assert.rejects(f.call(1,'install','another'),/正在安装或卸载/);await assert.rejects(f.call(2,'install','pbidea'),/可写范围/);assert.deepEqual((await f.call(1,'list')).sharedWith,['a.pbt']);assert.equal(spawns,1)}finally{finish({exitCode:0})}
  assert.ok((await first).success)
})
test('lock metadata only; reject directory escape, a vanished package and oversized lock',async t=>{
  const f=await fixture(t);const lock=join(f.dir,'pbnpm.lock');f.ctx.get=()=>assert.fail('must not spawn')
  await writeFile(lock,'[package pbidea]\r\npb_version=80\r\ntag=v3\r\ndependencies=core; ui\r\nfiles=../outside.pbl\r\nobjects=something\r\n')
  assert.deepEqual((await f.call(0,'list')).packages,[{name:'pbidea',pbVersion:'80',tag:'v3',dependencies:['core','ui']}])
  await assert.rejects(f.call(0,'uninstall','pbidea'),/不安全/);await assert.rejects(f.call(0,'uninstall','gone'),/不在安装记录/)
  await writeFile(lock,Buffer.alloc(8*1024*1024+1));await assert.rejects(f.call(0,'list'),/8 MiB/)
})

// Generic filesystem mounts (notably IMA) can claim a workspace without providing a PB project list.
test('IMA and PB mounts coexist: read the lock and keep same-directory PB siblings without launching the CLI', async t=>{
  const {ctx,dir,call}=await fixture(t)
  const records=Object.getOwnPropertyDescriptor(ctx.fs,Symbol.for('@local/dsh-pbnpm/filesystem')).value.records
  records.set('ima',{config:{projects:{forPath:()=>true}}})
  ctx.get=()=>assert.fail('listing must not launch the CLI')
  await writeFile(join(dir,'pbnpm.lock'),'[package local-lib]\npb_version=80\ntag=local\n')
  for (const [n,sibling] of [[0,'b.exe'],[1,'a.pbt']]) {
    const value=await call(n,'list');assert.equal(value.packages[0].name,'local-lib');assert.deepEqual(value.sharedWith,[sibling])
  }
  assert.deepEqual((await call(2,'list')).packages,[])
})
