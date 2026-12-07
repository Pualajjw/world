import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createGitFixture } from './git-fixture.js'
import { createIndexReader } from '../git-index-reader.js'
import { lineChanges, rangeAt } from '../git-line-changes.js'
import { scanSrw } from '../world-vscode-pb/srw-model.js'
import { scriptBase } from '../world-vscode-pb/srw-git.js'
import { gitSourcePath } from '../world-vscode-pb/projects.js'

const parse = text => { const scan = scanSrw(text, 'w_test.srw'); let s; do { s = scan.next() } while (!s.done); return s.value }
test('native and CM gutters use logical lines, including BOF/EOF deletions', () => {
  const ranges = lineChanges('gone\nkeep\nx\ny\nz\nend', 'keep\nnew\ny\nz\ninsert\nend')
  assert.deepEqual([1,2,3,4,5,6].map(n => rangeAt(ranges,n)?.kind), ['deleted-top','modified',undefined,undefined,'added',undefined])
  assert.equal(rangeAt(lineChanges('a\nb','a'),1)?.kind,'deleted')
  assert.equal(rangeAt(lineChanges('a',''),1)?.kind,'deleted-top')
  assert.deepEqual(lineChanges('a','a'),[])
})
test('every marked line resolves to just its own before/after block and source line numbers', () => {
  const changes = lineChanges('首行\n保留\n旧一\n旧二\n中间\n末尾\n已删', '保留\n新一\n新二\n新三\n中间\n插入\n末尾')
  const preview = n => { const r = rangeAt(changes, n); return [r.oldLine, r.before, r.newLine, r.after] }
  assert.deepEqual(preview(1), [1, ['首行'], 1, []])
  assert.deepEqual(preview(3), [3, ['旧一','旧二'], 2, ['新一','新二','新三']])
  assert.equal(rangeAt(changes, 2), rangeAt(changes, 4))
  assert.equal(rangeAt(changes, 5), undefined)
  assert.deepEqual(preview(6), [6, [], 6, ['插入']])
  assert.deepEqual(preview(7), [7, ['已删'], 8, []])
})
test('a shifted or overloaded PB member compares only its own body', () => {
  const a = 'global type w_test from window\nend type\npublic function long f (long a);\nreturn 1\nend function\npublic function long f (string a);\nreturn 2\nend function\n'
  const b = '// preceding change\n'+a.replace('return 2','return 42')
  const model = parse(b), indexed = parse(a)
  assert.equal(scriptBase(a,indexed,model,model.scripts[1],false),'return 2')
  assert.match(scriptBase(a,indexed,model,model.scripts[1],true),/^public function long f \(string a\);/)
  const project = { root:'E:/mounted', pbtPath:'E:/origin/main.pbt', libraryNames:['app.pbl'], sourceGitRoot:'E:/origin' }
  assert.equal(gitSourcePath(project,'E:/mounted/app.pbl/w_test.srw','e:/origin'),'E:/origin/src/app.pbl/w_test.srw')
  assert.equal(gitSourcePath(project,'E:/mounted/app.pbl/w_test.srw','E:/other'),'E:/mounted/app.pbl/w_test.srw')
})
test('real GBK bytes: worktree/staged/history diff and index base from a subfolder', async t => {
  const f = await createGitFixture(); t.after(() => f.dispose())
  const dir = join(f.root,'src'); await mkdir(dir)
  const name = '中文 [test].srw', path = 'src/'+name, file = join(dir,name), paths = [path]
  const original = Buffer.from('d6d0cec40d0a','hex'), modified = Buffer.from('b2e2cad40d0a','hex') // 中文, 测试 (CP936)
  await writeFile(file,original); await f.git('add','--',path); await f.git('commit','-m','base')
  await writeFile(file,modified)
  const base = () => f.call('index-base',{root:dir,path:name})
  assert.deepEqual(await base(), {source:'中文\n'})
  const diff = await f.call('diff',{paths}); assert.match(diff.patch,/-中文\r?\n\+测试/u)
  assert.equal(diff.canStageHunks,false,'UTF-8 patch application cannot rewrite legacy bytes')
  await f.call('stage',{paths}); assert.deepEqual(await base(),{source:'测试\n'})
  assert.match((await f.call('diff',{paths,staged:true})).patch,/-中文\r?\n\+测试/u)
  await f.git('commit','-m','update'); const commit = (await f.git('rev-parse','HEAD')).trim()
  assert.match((await f.call('commit-diff',{paths,commit})).patch,/-中文\r?\n\+测试/u)
  await writeFile(file,original); assert.deepEqual(await base(),{source:'测试\n'})
  await writeFile(join(dir,'empty'),''); await f.git('add','--','src/empty')
  assert.deepEqual(await f.call('index-base',{root:dir,path:'empty'}),{source:''})
  assert.deepEqual(await f.call('index-base',{root:dir,path:'absent'}),{source:null})
  await assert.rejects(f.call('index-base',{root:dir,path:'../bad'}),{code:'GIT_INVALID_PATH'})
})

// Cache hits still validate the live index (not file mtimes or status letters).
test('conditional GBK index reads avoid retransmission and notice external stage / reset', async t => {
  const f = await createGitFixture(); t.after(() => f.dispose())
  const path = 'gutter.srw', file = join(f.root, path), replies = []
  const read = createIndexReader(async (path, knownBlob) => {
    const result = await f.call('index-base', {path, knownBlob}); replies.push(result); return result
  })
  await writeFile(file, Buffer.from('d6d0cec40d0a','hex')); await f.git('add','--',path)
  assert.equal(await read(path), '中文\n'); assert.equal(await read(path), '中文\n')
  const first = replies[0].blob; assert.match(first,/^[a-f\d]{40,64}$/)
  assert.deepEqual(replies[1], {blob:first, unchanged:true})
  await writeFile(file, Buffer.from('b2e2cad40d0a','hex')); await f.git('add','--',path)
  assert.equal(await read(path), '测试\n'); assert.notEqual(replies[2].blob,first)
  await f.git('rm','--cached','--',path); assert.equal(await read(path),null)
})

test('index reader bounds retention, handles empty text, abort and older hosts', async () => {
  const hints = [], ctl = new AbortController()
  const read = createIndexReader(async (path, hint) => {
    hints.push([path,hint])
    if (path === 'old') return {source:'old'}
    if (path === 'abort') ctl.abort()
    return hint ? {unchanged:true, blob:hint} : {source:path === 'empty' ? '' : path, blob:path}
  }, {maxEntries:2, maxChars:3})
  for (const path of ['aa','b','aa','empty','b','aa']) await read(path)
  assert.deepEqual(hints, [['aa',''],['b',''],['aa','aa'],['empty',''],['b',''],['aa','']])
  assert.equal(await read('empty'),''); assert.equal(await read('empty'),''); assert.equal(hints.at(-1)[1],'empty')
  for (const p of ['long','long','old','old']) assert.equal(await read(p),p)
  assert.deepEqual(hints.slice(-4).map(([,hint])=>hint),['','','',''])
  await assert.rejects(read('abort',ctl.signal),{name:'AbortError'})
})
