// Private copies only. Optional --profile measures a read-only snapshot of a registered PBT.
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {mkdir,mkdtemp,readFile,writeFile,rm,readdir,copyFile} from 'node:fs/promises'
import {basename,join,resolve} from 'node:path'
import {tmpdir,homedir} from 'node:os'
import {promisify} from 'node:util'
import {createPbBaselines} from '../world-vscode-pb/baseline-host.js'
import {pbPythonRuntime} from '../world-vscode-pb/pb-actions.js'
const tmp=await mkdtemp(join(tmpdir(),'world-baseline-test-')), home=join(tmp,'cache'), root=join(tmp,'demo.workspace'), py=pbPythonRuntime()
const exec=promisify(execFile), dep=resolve(import.meta.dirname,'../../pbnpm-pbd')
const pbl=join(tmp,'demo.pbl'), pbd=join(tmp,'demo.pbd'), exe=join(tmp,'demo.exe')
let project={root,plugin:'pbnpm-pbd',pbVersion:90,mounts:[{name:'demo.pbl',path:pbl},{name:'part.pbd',path:pbd},{name:'demo.exe.pbd',path:exe}]},indexCalls=0,decompiles=0,model
const ctx={fs:{resolve:p=>p,stat:()=>({type:'file'}),readText:()=> 'return 8\n'}}
ctx.fs[Symbol.for('@local/dsh-pbnpm/filesystem')]={records:new Map([['pbnpm-pbd',{config:{maxSourceBytes:16*1024*1024,compileWorkDir:tmp,python:{async execute(request){
  decompiles++;const task=exec(py,['-I','-B',join(dep,'bridge.py')],{cwd:tmp,windowsHide:true});task.child.stdin.end(JSON.stringify(request));return JSON.parse((await task).stdout.split('PBNPM_PBD_JSON:').at(-1)).value
}}}}]])}
const create=()=>createPbBaselines(ctx,{home,roots:{project:async()=>project},sessionOf:()=>({}),python:()=>{indexCalls++;return py}})
let service=create();const call=(op,p={})=>service.call(op,{sessionId:'smoke',root:project.root,id:model?.id,...p})
try {
 if(process.argv.includes('--profile')) {
   const reg=JSON.parse(await readFile(join(homedir(),'.dsh/pbnpm/projects.json'))).projects.find(p=>p.libraries.length && p.pbtPath.endsWith('ybznjk.pbt'));assert.ok(reg)
   project={...reg,mounts:reg.libraries}; const start=performance.now(),job=call('open'), dispatch=performance.now()-start
   model=await job;const cold=performance.now()-start;assert.deepEqual((await call('status')).files,[]);const t=performance.now();await call('open')
   console.log({libraries:reg.libraries.length,dispatchMs:dispatch,coldSnapshotMs:cold,warmOpenMs:performance.now()-t,indexCalls,decompiles});
 } else {
   const fixture=`import sys,os\nfrom pypower import cfg,pyorca\ncfg.PBVM_VERSION=90\npath=os.path.abspath('demo.pbl')\nwith pyorca.pb_pyorca(90) as o:\n if not os.path.exists(path): o.create_library(path,'baseline')\n o.set_library_list([path]);o.set_current_application(path,'demo')\n for name in sys.argv[2:]:\n  src='global type '+name+' from function_object\\nend type\\nforward prototypes\\nglobal function long '+name+' ()\\nend prototypes\\nglobal function long '+name+' ();return '+sys.argv[1]+'\\nend function'\n  assert not o.import_and_compile_object(path,name,pyorca.PBORCA_FUNCTION,src)\n o.create_dynamic_library(path)\n if sys.argv[1]=='7':\n  errors=o.create_executable(os.path.abspath('demo.exe'),pbd_flags=[0],rebuild=False);assert not errors,errors`
   const build=(n,...names)=>exec(py,['-I','-B','-c',fixture,String(n),...names],{cwd:tmp,windowsHide:true})
   await build(7,'gf_probe');assert.equal((await readFile(exe)).toString('ascii',0,2),'MZ')
   model=await call('open');assert.deepEqual((await call('status')).files,[]);assert.equal(indexCalls+decompiles,0)
   const saved=model.id;service.dispose();service=create();model=await call('open');assert.equal(model.id,saved)
   // Change a library before *any* source lookup. A lazy first-read baseline would miss this.
   await build(8,'gf_probe','gf_added');await rm(exe)
   const {files}=await call('status');assert.ok(files.some(f=>f.path==='demo.pbl/gf_probe.srf' && f.worktree==='M'));assert.ok(files.some(f=>f.path==='demo.pbl/gf_added.srf' && f.worktree==='A'))
   assert.ok(files.some(f=>f.path.startsWith('demo.exe.pbd/') && f.worktree==='D'));assert.ok(files.some(f=>f.path==='part.pbd/gf_probe.srf' && f.worktree==='M'))
   const count=indexCalls;await call('status');assert.equal(indexCalls,count);assert.equal(decompiles,0)
   for(const lib of ['demo.pbl','part.pbd']){const {source}=await call('source',{path:lib+'/gf_probe.srf'});assert.match(source,/return\s+7/i,source)}
   const embedded=files.find(f=>f.path.startsWith('demo.exe.pbd/') && f.path.endsWith('.sra'));assert.ok(embedded)
   assert.match((await call('source',{path:embedded.path})).source,/from application/i)
   assert.match((await call('diff',{path:'demo.pbl/gf_probe.srf',draft:'return 12'})).patch,/\+return 12/)
   await assert.rejects(call('source',{path:'../foo.srf'}))
   assert.equal(model.canUndo,false);await assert.rejects(call('undo'),/没有可撤销/)
   const concurrent=await Promise.allSettled([call('commit'),call('commit')]);assert.equal(concurrent.filter(r=>r.status==='fulfilled').length,1)
   model=concurrent.find(r=>r.status==='fulfilled').value; const first=model
   assert.equal(model.canUndo,true);assert.deepEqual((await call('status')).files,[])
   const removed=project.mounts.pop();assert.equal((await call('diff',{path:embedded.path})).patch,'');project.mounts.push(removed)
   assert.equal((await call('status',{id:saved})).id,first.id) // Another window discovers the new head.
   await assert.rejects(call('undo',{id:saved}),/基线已切换/);await assert.rejects(call('commit'),/没有可提交/)
   assert.deepEqual(await call('open'),first)
   for(const lib of ['demo.pbl','part.pbd'])assert.match((await call('source',{path:lib+'/gf_probe.srf'})).source,/return\s+8/i)
   await build(9,'gf_probe');model=await call('commit');assert.notEqual(model.id,first.id)
   service.dispose();service=create();assert.deepEqual(await call('open'),model)
   await build(10,'gf_probe');const live=await Promise.all([readFile(pbl),readFile(pbd)])
   model=await call('undo');assert.deepEqual(model,first);assert.ok((await call('status')).files.some(f=>f.path==='demo.pbl/gf_probe.srf'))
   model=await call('undo');assert.deepEqual(model,{id:saved,canUndo:false});await assert.rejects(call('undo'),/没有可撤销/)
   assert.deepEqual(await Promise.all([readFile(pbl),readFile(pbd)]),live);await assert.rejects(readFile(exe),{code:'ENOENT'})
   const path='demo.pbl/gf_probe.srf';assert.match((await call('diff',{path,draft:'return 123'})).patch,/-.*return 7/i)
   assert.ok((await call('status')).files.some(f=>f.worktree==='D' && f.path===embedded.path))
   assert.equal((await readdir(join(home,(await readdir(home))[0]))).filter(n=>n.startsWith('rev-')).length,0)
   await call('forget');assert.deepEqual(await readdir(home),[])
   project.mounts.pop();model=await call('open');assert.notEqual(model.id,saved);assert.deepEqual((await call('status')).files,[])
   console.log('PB9: opening snapshot before first object read; EXE/PBD and PBL A/M/D; cache, historical decompilation, commit/undo stack, unchanged live libraries, restart reuse and switch cleanup passed.')
 }
} finally {service.dispose();await rm(tmp,{recursive:true,force:true})}
