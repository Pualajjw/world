import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp,mkdir,writeFile,symlink,rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {createOtherFiles} from '../world-vscode-pb/other-files.js'
for(const kind of ['pbt','exe']) test(`${kind}: merge both physical locations without PB mounts or internal files`,async t=>{
  const temp=await mkdtemp(join(tmpdir(),'world-others-')),dir=join(temp,'工程 !!!'),root=join(dir,kind==='pbt'?'app.workspace':'app.pbd.workspace')
  t.after(()=>rm(temp,{recursive:true,force:true,maxRetries:3,retryDelay:100}))
  const lib=join(dir,'packages','part.pbl'),target=join(dir,'app.'+kind)
  for(const folder of [root,join(dir,'packages'),join(root,'.world-pbl-drafts'),join(dir,'docs'),join(root,'docs')]) await mkdir(folder,{recursive:true})
  for(const file of [target,lib,join(dir,'config.ini'),join(root,'config.ini'),join(dir,'a.dll'),join(root,'.pbnpm-pbd-project.json'),join(root,'.pbnpm-project.json'),join(root,'notes.sql'),join(dir,'docs','part.pbl'),join(root,'docs','same.txt')]) await writeFile(file,'fixture')
  const p={root,pbtPath:target,kind,mounts:[{name:'alias.pbl',path:lib},...(kind==='exe'?[{name:'app.exe.pbd',path:target}]:[])]};let sessions=0
  const service=createOtherFiles({roots:{project:r=>r===root?p:null},sessionOf:(_,__,code,headerOnly)=>{assert.ok(headerOnly);sessions++}})
  const list=async directory=>(await service.call('other-files',{root,directory})).entries
  const rows=await list('');assert.deepEqual(rows.map(r=>r.name).sort(),['a.dll','config.ini','config.ini','docs','docs','notes.sql','packages'])
  assert.deepEqual(new Map(rows.filter(r=>r.name==='config.ini').map(r=>[r.path,r.note])),new Map([[join(root,'config.ini'),'工作空间'],[join(dir,'config.ini'),'工程目录']]))
  assert.deepEqual(await list(join(dir,'packages')),[])
  assert.equal((await list(join(dir,'docs')))[0].path,join(dir,'docs','part.pbl'))
  assert.equal((await list(join(root,'docs')))[0].path,join(root,'docs','same.txt'))
  await assert.rejects(list(temp),/当前工程/);await assert.rejects(list(join(root,'.world-pbl-drafts')),/其他文件/)
  await assert.rejects(service.call('other-files',{root:dir}),/未找到已登记/);assert.equal(sessions,7)
  await symlink(temp,join(dir,'outside'),process.platform==='win32'?'junction':'dir');assert.ok(!(await list('')).some(r=>r.name==='outside'));await assert.rejects(list(join(dir,'outside')),/重定向/)
})
