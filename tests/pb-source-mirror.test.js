import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { saveProjectSource, sourceRepository } from '../world-vscode-pb/source-mirror.js'

const exec = promisify(execFile)
const git = (cwd, ...args) => exec('git', args, { cwd, windowsHide: true })
const host = { processPathFromHostPath: p => p }
async function fixture(t) {
  const registeredDir = await mkdtemp(join(tmpdir(), 'World PB 源码 '))
  const dir = await realpath(registeredDir) // writableRoots supplies physical roots; the registry need not.
  t.after(() => rm(dir, { recursive: true, force: true }))
  const src = join(dir, 'src'), root = join(dir, 'demo.workspace'), lib = 'main.pbl', obj = 'w_一.srw'
  const project = { kind: 'pbt', pbtPath: join(registeredDir,'demo.pbt'), root, libraryNames:[lib] }
  const path = join(root, lib, obj), target = join(src, lib, obj)
  let writes = 0
  const save = (request = {}, registered = project) => saveProjectSource({ path, beforeSource: 'old\n', content:'中文\n',
    policy:{mode:'workspace-write',workspaceRoot:dir}, write: async () => { writes++; return {version:'next',after:'中文\n'} }, ...request },
    { fs:host, project:async r => r === root ? registered : null, writableRoots:policy => [policy.workspaceRoot] })
  return { dir, src, root, lib, obj, project, target, save, writes:() => writes }
}

test('PBT detection accepts a worktree/ancestor but not missing, ignored, unmounted or EXE sources', async t => {
  const f = await fixture(t), detect = () => sourceRepository(f.project, host)
  assert.equal(await detect(), null)
  await mkdir(f.src); assert.equal(await detect(), null)
  await git(f.dir, 'init','-q'); assert.equal((await detect()).root, f.dir)
  await writeFile(join(f.dir,'.gitignore'),'/src/\n'); assert.equal(await detect(), null)
  await writeFile(join(f.src,'tracked.sru'),'x'); await git(f.src,'add','-f','tracked.sru'); assert.equal((await detect()).root, f.dir)
  await git(f.src, 'init','-q'); assert.equal((await detect()).root, f.src)
  assert.equal(await sourceRepository({...f.project,kind:'exe'},host),null)
  assert.equal(await sourceRepository(f.project,{}),null)
})

test('a registered project alias binds Git and mirrors only within the physical writable root', async t => {
  const f = await fixture(t), other = await fixture(t), alias = join(other.dir, 'project')
  await mkdir(f.src); await git(f.dir, 'init', '-q')
  await symlink(f.dir, alias, process.platform === 'win32' ? 'junction' : 'dir')
  const registered = { ...f.project, pbtPath:join(alias, 'demo.pbt') }
  assert.deepEqual(await sourceRepository(registered, host), { root:f.dir, src:f.src })
  await mkdir(join(f.src, f.lib)); await writeFile(f.target, 'old\r\n')
  await assert.rejects(f.save({policy:{mode:'workspace-write',workspaceRoot:other.dir}}, registered), /可写目录/)
  assert.equal(f.writes(), 0)
  await f.save({}, registered)
  assert.deepEqual(await readFile(f.target), Buffer.from('d6d0cec40d0a', 'hex'))
})

test('a link at src itself is not a mirror', async t => {
  const f = await fixture(t), exports = join(f.dir, 'exports')
  await mkdir(exports); await git(f.dir, 'init', '-q')
  await symlink(exports, f.src, process.platform === 'win32' ? 'junction' : 'dir')
  assert.equal(await sourceRepository(f.project, host), null)
  await f.save({beforeSource:null}); assert.deepEqual(await readdir(exports), [])
})

test('only registered PBL objects synchronize, without a stage or lossy GBK substitutions', async t => {
  const f = await fixture(t)
  await mkdir(f.src); await f.save(); assert.deepEqual(await readdir(f.src), [])
  await git(f.src,'init','-q')
  await f.save({}, {...f.project,kind:'exe'}); await f.save({path:join(f.root,'other.pbl',f.obj)})
  assert.deepEqual(await readdir(f.src), ['.git'])
  await f.save({content:'😀', policy:{mode:'workspace-write', workspaceRoot:f.root}}); assert.deepEqual(await readdir(f.src), ['.git'])
  const dir = join(f.src,f.lib); await mkdir(dir); await f.save(); assert.deepEqual(await readdir(dir), [])
  await writeFile(f.target, 'old\r\n')
  const writes = f.writes()
  await assert.rejects(f.save({content:'😀'}), /GBK/)
  assert.equal(f.writes(), writes)
  await f.save(); assert.deepEqual(await readFile(f.target),Buffer.from('d6d0cec40d0a','hex'))
  assert.equal((await git(f.src,'diff','--cached','--name-only')).stdout,'')
  await writeFile(f.target,'$PBExportHeader$w.srw\nold\n')
  await f.save({write:async () => ({after:'中文!\n'})})
  assert.equal(new TextDecoder('gbk').decode(await readFile(f.target)),'$PBExportHeader$w.srw\n中文!\n')
})

test('agent writes never recreate a tracked deletion or overwrite a non-GBK export', async t => {
  const f = await fixture(t); await mkdir(f.src); await git(f.src,'init','-q')
  const dir = join(f.src,f.lib); await mkdir(dir); await writeFile(f.target,'old\n')
  await git(f.src,'add','--all'); await rm(f.target); await f.save()
  assert.deepEqual(await readdir(dir), [])
  for (const bytes of [Buffer.from('\uFEFF中文'), Buffer.from('中文'), Buffer.from('\uFEFF中文','utf16le')]) {
    await writeFile(f.target,bytes); await f.save(); assert.deepEqual(await readFile(f.target),bytes)
  }
})

test('new object publishes compiler output only on success; denied or racing creates cannot clobber src', async t => {
  const f = await fixture(t), dir = join(f.src,f.lib)
  const create = opts => f.save({ beforeSource:null, ...opts })
  await mkdir(f.src); await git(f.src,'init','-q')
  await assert.rejects(create({policy:{mode:'read-only'}}), /可写目录/)
  await assert.rejects(create({content:'😀'}), /GBK/)
  assert.equal(f.writes(),0)
  await assert.rejects(create({write:async () => { throw Error('bad script') }}), /bad script/)
  assert.deepEqual(await readdir(f.src),['.git'])
  await create({write:async () => ({after:'中文!\n'})})
  assert.deepEqual(await readFile(f.target),Buffer.from('d6d0cec4210d0a','hex'))
  assert.equal((await git(f.src,'diff','--cached','--name-only')).stdout,'')
  await assert.rejects(create(), /不一致/)
  await rm(f.target)
  await assert.rejects(create({write:async () => { await writeFile(f.target,'other'); return {after:'ok'} }}), /PBL 已保存.*未回写/)
  assert.deepEqual(await readdir(dir),[f.obj]); assert.equal(await readFile(f.target,'utf8'),'other')
})

test('policy, compile errors, concurrent src edits and redirected library paths cannot clobber the export', async t => {
  const f = await fixture(t); await mkdir(f.src); await git(f.src,'init','-q')
  const dir = join(f.src,f.lib); await mkdir(dir); await writeFile(f.target,'old\n')
  await assert.rejects(f.save({policy:{mode:'read-only'}}), /可写目录/)
  await assert.rejects(f.save({write:async () => { throw new Error('compile failed') }}), /compile failed/)
  assert.equal(await readFile(f.target,'utf8'),'old\n'); assert.deepEqual(await readdir(dir),[f.obj])
  await assert.rejects(f.save({write:async () => { await writeFile(f.target,'external\n'); return {version:'done'} }}), /PBL 已保存.*未回写/)
  await assert.rejects(f.save(), /本地修改/); assert.equal(await readFile(f.target,'utf8'),'external\n')
  await rm(dir,{recursive:true}); const outside = join(f.dir,'outside'); await mkdir(outside)
  await symlink(outside,dir,process.platform === 'win32' ? 'junction' : 'dir')
  await assert.rejects(f.save(), /普通目录|链接/); assert.deepEqual(await readdir(outside),[])
})
