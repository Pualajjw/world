import assert from 'node:assert/strict'
import { copyFile, mkdir, mkdtemp, readFile, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import './imports.mjs'
import {lastProject} from './last-project.mjs'
const {createEditorHost} = await import('./host.mjs')
const {createChats} = await import('./chats.mjs')
const dir = await mkdtemp(join(tmpdir(),'world-pb-test-')), file = join(dir,'sample.srw')
process.env.DSH_HOME = join(dir,'dsh')
const host = await createEditorHost()
try {
  host.bind('test',dir)
  const call = async (op,data) => {const result = await host.call(op,{sessionId:'test',root:dir,...data});assert.ok(result.ok,JSON.stringify(result.error)); return result.value}
  await writeFile(file,'forward\r\nend forward\r\n')
  const initial = await call('world-vscode-source/open',{path:file})
  await call('world-vscode-source/save',{path:file,version:initial.version,source:'forward\n// 修改\nend forward\n'})
  assert.match(await readFile(file,'utf8'),/\/\/ 修改\r\n/)
  const stale = await host.call('world-vscode-source/save',{sessionId:'test',root:dir,path:file,version:initial.version,source:'stale'})
  assert.equal(stale.error.code,'FS_STALE_VERSION')
  assert.deepEqual(await call('pbnpm-project/list',{}),[])
  assert.equal((await host.call('pbnpm-pbd-project/list',{})).ok,false)
  const catalog = JSON.parse(await readFile(new URL('../world-vscode-pb/runtime-api/versions.json',import.meta.url)))
  assert.ok(await call('world-vscode-pb-api/catalog',{version:90,revision:catalog[90]}))
} finally { await host.dispose() }
// Both projects have the same filename. Switching windows and restarting must keep two heads.
const paths = [], profile = join(dir, 'profile'), prefs = lastProject(profile)
const fixture = new URL('../../../../packages/p/pb90/rules/pbexe/pb.pbl', import.meta.url)
for (const name of ['工程 A','工程 B']) {
  const folder = join(dir,name), path = join(folder,'sample.PBT')
  await mkdir(folder)
  for (const lib of ['source.pbl','part.pbl']) await copyFile(fixture,join(folder,lib))
  await writeFile(path,'Save Format v3.0(19990112)\r\nappname "test";\r\napplib "source.pbl";\r\nLibList "source.pbl;part.pbl";\r\ntype "pb";\r\n')
  paths.push(path)
}
await Promise.all(paths.map(path=>prefs.remember(path)))
await prefs.remember(file)
assert.equal(await lastProject(profile).restore(),paths[1])
const baseline = 'world-vscode-pb-baseline/'
async function editor(sessionId) {
  const host = await createEditorHost()
  return {close:() => host.dispose(), async call(root,op,data) {
    host.bind(sessionId,root)
    const result=await host.call(op,{root,sessionId,...data})
    assert.ok(result.ok,JSON.stringify(result.error)); return result.value
  }}
}
let first=await editor('editor-2'), other=await editor('editor-3')
try {
  const [a,b]=await Promise.all(paths.map(async path=>(await first.call(dir,'pbnpm-project/open',{path})).path))
  const [original, shared]=await Promise.all([first.call(a,baseline+'open'),other.call(a,baseline+'open')])
  assert.deepEqual(shared,original)
  const independent=await first.call(b,baseline+'open')
  assert.notEqual(independent.id,original.id)
  await first.call(a,baseline+'forget')
  const part=join(dir,'工程 A','part.pbl')
  await unlink(part)
  assert.ok((await first.call(a,baseline+'status')).files.some(f=>f.worktree==='D'))
  const committed=await first.call(a,baseline+'commit',{id:original.id})
  assert.equal((await other.call(a,baseline+'status')).id,committed.id)
  await first.close(); first=await editor('editor-17')
  assert.deepEqual(await first.call(b,baseline+'open'),independent)
  assert.deepEqual(await first.call(a,baseline+'open'),committed)
  assert.deepEqual(await first.call(a,baseline+'undo',{id:committed.id}),original)
  assert.equal((await other.call(a,baseline+'status')).id,original.id)
} finally { await Promise.all([first.close(),other.close()]) }
await unlink(paths[1]); assert.equal(await lastProject(profile).restore(),undefined)
console.log('PASS: last PBT, missing target, per-project snapshots, concurrent opens, cross-window commit/undo and restart')
// This fixture deliberately uses a Windows batch launcher. The prompt must be data on stdin, never shell source.
const cli = join(dir,'test cli.cmd'), js = join(dir,'fixture.cjs')
await writeFile(cli,'@echo off\r\n"'+process.execPath+'" "%~dp0fixture.cjs" %*\r\n')
await writeFile(js,`let input='';process.stdin.setEncoding('utf8').on('data',d=>input+=d).on('end',()=>{
const emit=v=>console.log(JSON.stringify(v));emit({type:'session',sessionId:'session-test'});
if(input==='hold'){setInterval(()=>{},1000);return}if(input==='fail'){emit({type:'final',reason:{kind:'error',error:{message:'fixture error'}},text:''});return}
const text=(process.argv.includes('--session-id')?'resume:':'first:')+input;emit({type:'text',text});emit({type:'final',text})})`)
process.env.DSH_CLI=cli
const store=join(dir,'history'), chats=await createChats(store,()=>{}), id=await chats.create(dir)
async function prompt(api,text) {
  await api.send(id,text); const limit=Date.now()+15000
  while (api.all()[0].running && Date.now()<limit) await new Promise(resolve=>setTimeout(resolve,25))
  assert.equal(api.all()[0].running,false); return api.all()[0].messages.at(-1)
}
const text='中文 & | %PATH%\n"quoted"'
assert.equal((await prompt(chats,text)).text,'first:'+text)
const restored=await createChats(store,()=>{})
assert.equal((await prompt(restored,'继续')).text,'resume:继续')
assert.equal((await prompt(restored,'fail')).error,'fixture error')
await restored.send(id,'hold'); await new Promise(resolve=>setTimeout(resolve,300)); restored.stop(id); await restored.dispose()
assert.match(restored.all()[0].messages.at(-1).error,/停止/)
console.log('PASS: source read/write/stale guard, project provider, PB9 catalog, UTF-8 stdin, persisted resume, CLI error and cancellation')


