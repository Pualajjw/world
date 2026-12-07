// Uses real PB9 / pbnpm and DSH subprocess; all modified binaries are disposable.
import assert from 'node:assert/strict'
import { mkdir,mkdtemp,writeFile,readFile,copyFile,rm,stat } from 'node:fs/promises'
import { join,resolve,dirname,relative,isAbsolute } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { createFixture } from '../../pbnpm-pbd/tests/fixture.js'
import { createPackageService } from '../world-vscode-pb/package-service.js'
import { installOverlay } from '../../pbnpm/overlay.js'
import { createVscodeSourceEditor } from '../source-editor.js'
import { draftTemplates } from '../world-vscode-pb/draft-templates.js'
const load=p=>import(pathToFileURL(join(process.env.DSH_SOURCE||'E:/deepseek-harness',p)))
const {Context}=await load('vendor/cordis/lib/index.js'),{default:Subprocess}=await load('packages/subprocess/subprocess-local/lib/index.js')
const host=new Context();await host.plugin(Subprocess)
const scratch=await mkdtemp(join(tmpdir(),'world pkg-')),bin=resolve(import.meta.dirname,'../../pbnpm/bin')
const root=join(scratch,'工程，含空格 !!!'); await mkdir(root)
const {default:LocalFs}=await load('packages/fs/fs-local/lib/index.js'), vocabulary=await load('packages/fs/fs/lib/index.js')
await host.plugin(LocalFs,{cwd:root})
const projects=new Map(), overlays=[],fs=host.fs
let mode='danger-full-access', launches=0
const ctx={fs,get:n=>n==='subprocess'?{spawn:s=>{launches++;return host.subprocess.spawn(s)}}:n==='worldVscodeProjects'?svc:null,sessions:{get:()=>({header:{cwd:root}})},sandboxPolicy:{resolve:()=>({mode})}}
const editor=createVscodeSourceEditor(ctx,{FsError:vocabulary.FsError,writableRoots:()=>[]})
const svc=createPackageService(ctx,{roots:{project:async r=>projects.get(r)},sessionOf:async()=>({}),toolDirs:()=>[bin],writableRoots:()=>[]})
try {
 const fixture=await createFixture({pbnpmPath:join(bin,'pbnpm.exe'),pbRuntimeRoot:'',pythonPath:resolve(import.meta.dirname,'../../pbnpm-pbd/python34_full/python.exe')},root)
 const local=join(scratch,'local-lib.pbl');await copyFile(join(root,'types.pbl'),local)
 for (const [kind,target,plugin] of [['exe',fixture.executable,'pbnpm-pbd'],['pbt',fixture.pbt,'pbnpm']]) {
   const proj={kind,pbtPath:target,pbVersion:90,plugin,root:target+'.workspace'};projects.set(proj.root,proj)
   await mkdir(proj.root)
   overlays.push(installOverlay(fs,{...vocabulary,pluginName:plugin,maxEntries:20000,maxIndexNodes:4096,maxSourceBytes:16*1024*1024,
     projects:{at:r=>projects.get(r),list:()=>[proj],library:()=>null,forPath:()=>null},
     compileAndPublish:()=>assert.fail('draft saves must not invoke the generic project writer')},()=>({mode})))
 }
 for(const proj of projects.values()) {
   const target=proj.pbtPath, peer=[...projects.values()].find(p=>p!==proj).pbtPath
   const before=await readFile(target), other=await readFile(peer)
   const call=(op,opts={})=>svc.call(op,{root:proj.root,sessionId:'fixture',expectedTarget:target,expectedVersion:90,...opts})
   const original=launches, list=await call('list'); assert.deepEqual(list.packages,[]); assert.equal(list.sharedWith.length,1);assert.equal(launches,original)
   await assert.rejects(call('install',{value:local,expectedTarget:peer}),/重新确认/)
   mode='read-only'; await assert.rejects(call('install',{value:local}),/可写范围/);mode='danger-full-access'
   await assert.rejects(call('install',{value:'--force'}),/无效/);assert.equal(launches,original)
   const added=await call('install',{value:local}); assert.ok(added.success,added.output)
   assert.notDeepEqual(await readFile(target),before);assert.deepEqual(await readFile(peer),other)
   const after=await call('list');assert.equal(after.packages[0].name,'local-lib');assert.equal(after.packages[0].pbVersion,'90');assert.equal(after.packages[0].tag,'local')
   const removed=await call('uninstall',{value:'local-lib'});assert.ok(removed.success,removed.output)
   assert.deepEqual((await call('list')).packages,[]);assert.deepEqual(await readFile(peer),other);assert.equal(launches,original+2)
   await assert.rejects(stat(join(root,'pbl_modules','local-lib.pbl')),{code:'ENOENT'})
   console.log(proj.kind,'native install / uninstall passed; exact registered target, sibling unchanged, zero list processes.')
   const projectBefore=await readFile(target), draft={library:'演示库'}, template={...draft,object:'w_draft',template:'uo_window.srw'}
   const created=await call('draft-create',draft);assert.deepEqual(created.objects,[])
   assert.deepEqual((await call('list')).drafts,['演示库.pbl']);const empty=await call('draft-info',draft)
   assert.deepEqual(empty.objects,[]);assert.ok((await stat(empty.path)).size>1024)
   await assert.rejects(call('draft-create',draft),/不会覆盖/);await assert.rejects(call('draft-install',{...draft,draftVersion:empty.version}),/空库不能安装/)
   await assert.rejects(call('draft-add',{...template,object:'../bad'}),/名称限/)
   await call('draft-add',template);const firstObject=await readFile(empty.path)
   await assert.rejects(call('draft-add',template),/已有同名/);assert.deepEqual(await readFile(empty.path),firstObject)
   await assert.rejects(call('draft-add',{...template,object:'window'}));assert.deepEqual(await readFile(empty.path),firstObject,'ORCA failure leaves original unchanged')
   if(proj.kind==='pbt') for(const [tpl] of draftTemplates.filter(([id])=>id!==template.template)) {
     await call('draft-add',{...draft,object:'test_'+tpl.replaceAll('.','_'),template:tpl})
   }
   const ready=await call('draft-info',draft);assert.ok(ready.objects.includes('w_draft.srw'));assert.deepEqual(await readFile(target),projectBefore);assert.deepEqual(await readFile(peer),other);assert.deepEqual((await call('list')).packages,[])
   await assert.rejects(call('draft-install',{...draft,draftVersion:empty.version}),/草稿已变化/)
   const installed=await call('draft-install',{...draft,draftVersion:ready.version});assert.ok(installed.success,installed.output)
   assert.deepEqual(await readFile(join(root,'pbl_modules','演示库.pbl')),await readFile(ready.path));assert.deepEqual(await readFile(peer),other)
   // The clicked path uses the real filesystem overlay, including when the target is an EXE.
   const tab={root:proj.root,sessionId:'fixture',path:join(ready.path,'w_draft.srw')}
   const opened=await editor.call('open',tab);assert.match(opened.source,/global type w_draft from window/i)
   const beforeDraft=await readFile(ready.path), installedCopy=join(root,'pbl_modules','演示库.pbl'), installedTarget=await readFile(target)
   const changes={...tab,version:opened.version,source:opened.source.replace(/string title\s*=\s*"[^"]*"/i,'string title = "草稿回写"')};assert.notEqual(changes.source,opened.source)
   await assert.rejects(editor.call('save',{...changes,source:changes.source.replace('end type','invalid PowerScript !!!')}));assert.deepEqual(await readFile(ready.path),beforeDraft)
   mode='read-only'; await assert.rejects(editor.call('save',changes),/只读/);mode='danger-full-access'
   const updated=await editor.call('save',changes);assert.match(updated.source,/草稿回写/);assert.match((await editor.call('open',tab)).source,/草稿回写/)
   await assert.rejects(editor.call('save',changes),/改动过/);assert.deepEqual(await readFile(installedCopy),beforeDraft);assert.deepEqual(await readFile(target),installedTarget);assert.deepEqual(await readFile(peer),other)
   console.log(proj.kind,'draft open/edit/save/readback passed; invalid, read-only and stale saves rejected; installed copy and project unchanged.')
   assert.equal((await call('list')).packages[0].name,'演示库'); await assert.rejects(call('draft-install',{...draft,draftVersion:(await call('draft-info',draft)).version}),/同名库或包/)
   assert.ok((await call('uninstall',{value:'演示库'})).success);assert.deepEqual((await call('draft-info',draft)).objects,ready.objects)
   console.log(proj.kind,'empty ORCA library -> templates:',ready.objects,'-> explicit install; target untouched before installation.')
 }
}finally{await editor.dispose();svc.dispose();for(const release of overlays.reverse())await release();await host.fiber.dispose();const rel=relative(tmpdir(),scratch);if(rel.startsWith('world pkg-')&&!isAbsolute(rel))await rm(scratch,{recursive:true,force:true,maxRetries:4,retryDelay:100})}
