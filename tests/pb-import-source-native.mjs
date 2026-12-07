// Native PB9, disposable project and real DSH filesystem overlay; no GUI or user data.
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {mkdtemp,rm,readFile} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {pathToFileURL} from 'node:url'
import {createNativeProject} from '../../pbnpm/tests/native-fixture.js'
import {installOverlay} from '../../pbnpm/overlay.js'
import {createProjectStore} from '../../pbnpm/projects.js'
import {nativeEnvironment} from '../../pbnpm/runtime.js'
import {createPbActions} from '../world-vscode-pb/pb-actions.js'
import {decodeImport} from '../world-vscode-pb/import-source-format.js'
import {encodeGbk} from '../vscode-gbk.js'
const load=p=>import(pathToFileURL(join(process.env.DSH_SOURCE || 'E:/deepseek-harness',p)))
const {Context}=await load('vendor/cordis/lib/index.js'), {default:local}=await load('packages/fs/fs-local/lib/index.js')
const d=await mkdtemp(join(tmpdir(),'world-src-')), ctx=new Context(); let dispose, actions
try {
  await ctx.plugin(local,{cwd:d})
  const root=resolve(import.meta.dirname,'../../pbnpm'), config={...await load('packages/fs/fs/lib/index.js'),
    writableRoots:p=>[p.workspaceRoot],pbnpmPath:join(root,'bin/pbnpm.exe'),pbRuntimeRoot:join(root,'runtime'),pbVersion:90,
    maxEntries:100000,maxIndexNodes:16384,maxSourceBytes:16777216,pbtPath:'',libraryPaths:[],compileWorkDir:d,compileTimeoutMs:90000,diagnosticBytes:65536}
  await createNativeProject(config,d)
  const projects=await createProjectStore({...config,projectsFile:join(d,'registry/projects.json')},await load('packages/util/atomic-write/lib/index.js'))
  const project=await projects.open(join(d,'demo.pbt'),async path=>JSON.parse((await promisify(execFile)(config.pbnpmPath,['pbl','project',path,'--json'],{windowsHide:true,env:{...process.env,...nativeEnvironment(config)}})).stdout))
  const policy={mode:'workspace-write',workspaceRoot:project.root}; dispose=installOverlay(ctx.fs,{...config,projects},()=>policy)
  const roots={project:async()=>({...project,kind:'pbt',plugin:'pbnpm',pblMounts:project.libraries})}
  actions=createPbActions({fs:ctx.fs,sandboxPolicy:{resolve:()=>policy}},{roots,sessionOf:async()=>({}),writableRoots:config.writableRoots})
  const library=project.libraries[0].name, name='gf_import.srf', payload={sessionId:'test',root:project.root,library,name}
  const call=(source,version)=>actions.call('import-source',{...payload,source,version})
  const text=label=>`$PBExportHeader$${name}\r\n$PBExportComments$description\r\nglobal type gf_import from function_object\nend type\nforward prototypes\nglobal function string gf_import ()\nend prototypes\nglobal function string gf_import ();return "${label}"\nend function\n`
  for (const [bad,reason] of [[{name:'../outside.srf'},/源文件/],[{library:'ordinary.pbl'},/已登记/],[{source:'$PBExportHeader$wrong.srf\nreturn'},/不一致/]])
    await assert.rejects(actions.call('import-source',{...payload,source:text('中文'),...bad}),reason)
  assert.equal(decodeImport(Buffer.from(text('中文'))).encoding,'UTF-8')
  assert.throws(()=>decodeImport(Buffer.from([0x81]),'gbk'),/GBK/)
  const body=async()=>ctx.fs.readText(await ctx.fs.resolve(join(project.root,library,name)))
  await call(decodeImport(Buffer.from('\uFEFF'+text('第一次中文'))).text); assert.match(await body(),/第一次中文/)
  const gbk=decodeImport(encodeGbk(text('覆盖中文'))); assert.equal(gbk.encoding,'GBK')
  const {confirmVersion}=await call(gbk.text); assert.ok(confirmVersion); assert.match(await body(),/第一次中文/)
  await call(gbk.text,confirmVersion); assert.match(await body(),/覆盖中文/)
  const original=await readFile(project.libraries[0].path)
  await assert.rejects(call(text('过期确认'),'stale-version'),/库已变化/)
  const {confirmVersion:v}=await call(gbk.text)
  await assert.rejects(call(gbk.text.replace('"覆盖中文"','missing_variable'),v),/compile|编译/i)
  await assert.rejects(call(text('😀'),v),/GBK/)
  assert.deepEqual(await readFile(project.libraries[0].path),original)
  console.log('PB9 source import: UTF-8 BOM create, GBK confirmed replace, Chinese round-trip and failure rollback passed.')
} finally {await actions?.dispose();await dispose?.();await ctx.fiber.dispose();await rm(d,{recursive:true,force:true})}
