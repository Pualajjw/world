/** The search view reads the session workspace twice as fast as a user can type; keep its contract pinned. */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test } from 'node:test'
import { registerHooks } from 'node:module'
import { buildMatcher, clipLine, compileGlob, createVscodeSearch, matchText, parseGlobList, SKIPPED_DIRS } from '../vscode-search.js'

import {searchMatches, replaceText} from '../workspace-matches.js'

const harness = process.env.DSH_SOURCE ?? 'E:/deepseek-harness'
const modules = {
  '@deepseek-ai/dsh-fs': 'packages/fs/fs/lib/index.js',
  '@deepseek-ai/dsh-sandbox': 'packages/sandbox/sandbox/lib/index.js',
}
registerHooks({ resolve(name, context, next) {
  return modules[name] ? { url: pathToFileURL(join(harness, modules[name])).href, shortCircuit: true } : next(name, context)
} })
const load = path => import(pathToFileURL(join(harness, path)))
const { Context } = await load('vendor/cordis/lib/index.js')
const { default: LocalFs } = await load('packages/fs/fs-local/lib/index.js')
const { FsError } = await load('packages/fs/fs/lib/index.js')

test('globs cover basenames, nested paths and brace lists', () => {
  assert.equal(compileGlob('*.js').re.test('a.js'), true)
  assert.equal(compileGlob('*.js').basenameOnly, true)
  assert.equal(compileGlob('src/**').basenameOnly, false)
  assert.equal(compileGlob('src/**').re.test('src/a/b.ts'), true)
  assert.equal(compileGlob('src/**').re.test('test/a.ts'), false)
  assert.equal(compileGlob('**/test/**').re.test('a/test/b.js'), true)
  assert.equal(compileGlob('*.{ts,tsx}').re.test('view.tsx'), true)
  assert.equal(compileGlob('*.{ts,tsx}').re.test('view.ts'), true)
  assert.equal(compileGlob('*.{ts,tsx}').re.test('view.js'), false)
  assert.deepEqual(parseGlobList(''), [])
  assert.equal(parseGlobList('*.js, *.md').length, 2)
})

test('matchers honour case and regex flags and reject broken patterns', () => {
  assert.ok(buildMatcher({ query: 'todo' }).test('TODO'))
  assert.equal(buildMatcher({ query: 'todo', caseSensitive: true }).test('TODO'), false)
  assert.ok(buildMatcher({ query: 'a+b', regex: true }).test('aaab'))
  assert.equal(buildMatcher({ query: 'a+b' }).test('aaab'), false)
  assert.throws(() => buildMatcher({ query: '([a-z', regex: true }), { code: 'SEARCH_INVALID_PATTERN' })
})

test('matchText reports line numbers, columns and visible ranges', () => {
  const hits = matchText('one\ntwo TODO here\nTODO\n', buildMatcher({ query: 'todo' }))
  assert.deepEqual(hits.map(hit => hit.line), [2, 3])
  assert.equal(hits[0].column, 4)
  assert.deepEqual(hits[0].ranges, [[4, 8]])
  assert.equal(hits[0].text, 'two TODO here')
})

test('each same-line occurrence has its own exact column and independently clipped preview', () => {
  const text = 'a'.repeat(480) + '中中中', matcher = buildMatcher({query:'中'})
  const found = searchMatches(text, matcher)
  assert.equal(found.count,3)
  assert.deepEqual(found.matches.map(m => [m.line,m.column]), [[1,480],[1,481],[1,482]])
  for (const hit of found.matches) assert.equal(hit.text.slice(...hit.ranges[0]), '中')
  const dense = searchMatches('x'.repeat(100000), buildMatcher({query:'x'}))
  assert.equal(dense.count,100000); assert.equal(dense.matches.length,50)
})

test('line regex, captures and CRLF have identical find/replace semantics', () => {
  const text = 'one\r\ntwo\r\n', matcher = buildMatcher({query:'^(?<first>.)',regex:true})
  assert.equal(searchMatches(text,matcher).count,2)
  assert.deepEqual(replaceText(text,matcher,'$<first>$1$$',true),{text:'oo$ne\r\ntt$wo\r\n',count:2})
  assert.throws(() => replaceText('a'.repeat(500), /a/gu, "$'".repeat(1000),true,1200),/过大/)
})

test('empty Unicode regex matches advance past emoji and still find later text', () => {
  for (const query of ['^', '$', '(?:)', '(?=.)']) {
    assert.deepEqual(matchText('😀 hello\n中文😀', buildMatcher({ query, regex: true })), [])
  }
  const hits = matchText('😀 hello', buildMatcher({ query: '(?=.)|hello', regex: true }))
  assert.deepEqual(hits, [])
  const mixed = matchText('😀 hello', buildMatcher({ query: '^|hello', regex: true }))
  assert.equal(mixed[0].column, 3)
  assert.deepEqual(mixed[0].ranges, [[3, 8]])
})

test('clipLine keeps the hit visible in a very long line', () => {
  const line = `${'x'.repeat(2000)}NEEDLE${'y'.repeat(2000)}`
  const clipped = clipLine(line, [[2000, 2006]])
  assert.equal(clipped.text.length, 400)
  assert.equal(clipped.prefix, true)
  assert.equal(clipped.suffix, true)
  const [start, end] = clipped.ranges[0]
  assert.equal(clipped.text.slice(start, end), 'NEEDLE')
})

test('search walks the workspace and skips noise, binaries and filters', async t => {
  const workspace = await mkdtemp(join(tmpdir(), 'world-search-'))
  await mkdir(join(workspace, 'src', 'deep'), { recursive: true })
  await mkdir(join(workspace, 'node_modules', 'pkg'), { recursive: true })
  await writeFile(join(workspace, 'src', 'app.js'), 'const a = 1\nconst TODO = "fix"\n')
  await writeFile(join(workspace, 'src', 'deep', 'notes.md'), 'todo: 写文档\n')
  await writeFile(join(workspace, 'node_modules', 'pkg', 'index.js'), 'todo\n')
  await writeFile(join(workspace, 'assets.bin'), Buffer.from([0x74, 0x6f, 0x64, 0x6f, 0x00]))

  const context = new Context()
  await context.plugin(LocalFs, { cwd: workspace })
  const session = { header: { cwd: workspace } }
  const service = createVscodeSearch({
    fs: context.fs,
    sessions: { get: id => id === 'session' ? session : undefined },
    get: () => undefined,
    sandboxPolicy: { resolve: () => ({ mode: 'danger-full-access' }) },
  }, { FsError })
  t.after(async () => {
    service.dispose()
    await context.fiber.dispose()
    await rm(workspace, { recursive: true, force: true })
  })

  const all = await service.call('find', { sessionId: 'session', query: 'todo' })
  assert.deepEqual(all.files.map(file => file.path), ['src/app.js', 'src/deep/notes.md'])
  assert.equal(all.total, 2)
  assert.equal(all.files[0].matches[0].line, 2)
  assert.equal(all.files[0].matches[0].column, 6)
  assert.equal(all.truncated, false)

  const exact = await service.call('find', { sessionId: 'session', query: 'todo', caseSensitive: true })
  assert.deepEqual(exact.files.map(file => file.path), ['src/deep/notes.md'])

  const onlyJs = await service.call('find', { sessionId: 'session', query: 'todo', include: '*.js' })
  assert.deepEqual(onlyJs.files.map(file => file.path), ['src/app.js'])

  const withoutDeep = await service.call('find', { sessionId: 'session', query: 'todo', exclude: 'src/deep/**' })
  assert.deepEqual(withoutDeep.files.map(file => file.path), ['src/app.js'])

  const asRegex = await service.call('find', { sessionId: 'session', query: 'TO+DO|todo', regex: true })
  assert.equal(asRegex.total, 2)

  assert.ok(SKIPPED_DIRS.has('node_modules'))
  // 打开文件夹后只搜那个文件夹：路径相对新根，越界（文件当根）要拒绝
  const scoped = await service.call('find', { sessionId: 'session', query: 'todo', root: join(workspace, 'src') })
  assert.deepEqual(scoped.files.map(file => file.path), ['app.js', 'deep/notes.md'])
  await assert.rejects(service.call('find', {
    sessionId: 'session', query: 'todo', root: join(workspace, 'src', 'app.js'),
  }), { code: 'SEARCH_NO_WORKSPACE' })
  await assert.rejects(service.call('find', { sessionId: 'session', query: 'todo', root: join(workspace, 'missing') }), { code: 'SEARCH_NO_WORKSPACE' })
  await assert.rejects(service.call('find', { sessionId: 'session', query: '' }), { code: 'SEARCH_EMPTY' })
  await assert.rejects(service.call('find', { sessionId: 'session', query: '(' , regex: true }), { code: 'SEARCH_INVALID_PATTERN' })
  await assert.rejects(service.call('find', { sessionId: 'missing', query: 'x' }), { code: 'SEARCH_NO_SESSION' })
  await assert.rejects(service.call('find', { sessionId: 'session', query: 'x'.repeat(400) }), { code: 'SEARCH_TOO_LONG' })
})

test('excluded files are never read and excluded subtrees are never listed', async () => {
  const calls = { list: [], read: [] }, root = '/workspace'
  const service = createVscodeSearch({fs:{
    resolve: async p => p, processPath: p => p, stat: async () => ({type:'directory'}),
    listDir: async p => {
      calls.list.push(p)
      return p === root ? [['app.srw','file'],['app.tmp','file'],['app.BAK','file'],['lib','directory']]
        .map(([name,type]) => ({name,type,target:`${p}/${name}`})) :
        [{name:'backup',type:'directory',target:p+'/backup'}].filter(() => p === root+'/lib')
    },
    readBytes: async p => { calls.read.push(p); return Buffer.from('hello') },
  }, sessions:{get:() => ({header:{cwd:root}})}}, {FsError})
  try {
    const req = {sessionId:'s',query:'hello',exclude:'*.{bak,tmp}, **/backup/**'}
    const found = await service.call('find',req)
    assert.deepEqual(found.files.map(f => f.path), ['app.srw'])
    assert.deepEqual(calls, {list:[root,root+'/lib'], read:[root+'/app.srw']})
    await assert.rejects(service.call('find',{...req,exclude:'x'.repeat(1001)}), /1000/)
  } finally { service.dispose() }
})

test('multi-root search distinguishes identical relative paths, prunes nested roots and skips draft disk reads',async t=>{
  const top=await mkdtemp(join(tmpdir(),'world-multi-find-')), a=join(top,'a'), b=join(top,'b'), nested=join(a,'sub')
  const roots=[a,b,nested];for (const root of roots) {await mkdir(root,{recursive:true});await writeFile(join(root,'same.srw'),'needle')}
  const context=new Context();await context.plugin(LocalFs,{cwd:top})
  const service=createVscodeSearch({fs:context.fs,sessions:{get:()=>({header:{cwd:a}})}},{FsError})
  t.after(async()=>{service.dispose();await context.fiber.dispose();await rm(top,{recursive:true,force:true})})
  const request={sessionId:'s',root:a,folders:[b,nested,b],query:'needle'}
  const all=await service.call('find',request)
  assert.equal(all.scanned,3);assert.deepEqual(all.files.map(f=>join(f.root,f.path)).sort(),roots.map(r=>join(r,'same.srw')).sort())
  const masked=await service.call('find',{...request,draftPaths:[join(b,'same.srw')]})
  assert.equal(masked.scanned,2);assert.equal(masked.files.some(f=>f.root===b),false)
})

test('file lookup matches names and paths without reading contents, including binary, GBK and large files', async t => {
  const workspace = await mkdtemp(join(tmpdir(), 'world-filenames-'))
  await mkdir(join(workspace, 'src/deep'), { recursive: true })
  await mkdir(join(workspace, 'node_modules/pkg'), { recursive: true })
  await writeFile(join(workspace, 'src/中文窗口.srw'), Buffer.from([0xd6, 0xd0, 0xce, 0xc4]))
  await writeFile(join(workspace, 'src/deep/Report.PDF'), Buffer.alloc(2_000_000))
  await writeFile(join(workspace, 'body.txt'), 'only-in-content')
  await writeFile(join(workspace, 'node_modules/pkg/Report.js'), 'ignored')
  const context = new Context()
  await context.plugin(LocalFs, { cwd: workspace })
  const service = createVscodeSearch({ fs: {
    resolve: (...args) => context.fs.resolve(...args), stat: (...args) => context.fs.stat(...args),
    listDir: (...args) => context.fs.listDir(...args), contains: (...args) => context.fs.contains(...args),
    processPath: (...args) => context.fs.processPath(...args),
    readBytes() { assert.fail('file name search must not read file contents') },
  }, sessions: { get: () => ({ header: { cwd: workspace } }) }, get: () => undefined }, { FsError })
  t.after(async () => { service.dispose(); await context.fiber.dispose(); await rm(workspace, { recursive: true, force: true }) })
  assert.deepEqual((await service.call('files', { sessionId: 's', query: 'report' })).files, [{ path: 'src/deep/Report.PDF' }])
  assert.deepEqual((await service.call('files', { sessionId: 's', query: '中文' })).files, [{ path: 'src/中文窗口.srw' }])
  assert.equal((await service.call('files', { sessionId: 's', query: 'only-in-content' })).fileCount, 0)
  assert.deepEqual((await service.call('files', { sessionId: 's', query: 'deep\\report' })).files, [{ path: 'src/deep/Report.PDF' }])
  assert.deepEqual((await service.call('files', { sessionId: 's', query: 'report', root: join(workspace, 'src/deep') })).files, [{ path: 'Report.PDF' }])
  await assert.rejects(service.call('files', { sessionId: 's', query: '' }), { code: 'SEARCH_EMPTY' })
  await assert.rejects(service.call('files', { sessionId: 's', query: 'x'.repeat(301) }), { code: 'SEARCH_TOO_LONG' })
})

test('Ctrl+P finds PB initials, keeps late exact matches ahead of 700 fuzzy paths and never opens files', async () => {
  const root='/workspace', names=[...Array.from({length:700},(_,i)=>`w_customer_order_${i}.srw`),'wco','wco.srd','aWco.sru','word_customer','order_customer_w']
  let reads=0
  const service=createVscodeSearch({fs:{resolve:async p=>p,stat:async()=>({type:'directory'}),processPath:p=>p,
    contains:()=>true,listDir:async()=>names.map(name=>({name,type:'file',target:`${root}/${name}`})),readBytes(){reads++}},
    sessions:{get:()=>({header:{cwd:root}})}},{FsError})
  try {
    const r=await service.call('files',{sessionId:'s',query:'WCO'})
    assert.deepEqual(r.files.slice(0,3).map(f=>f.path),['wco','wco.srd','aWco.sru'])
    assert.ok(r.files.some(f=>f.path.startsWith('w_customer_order'))); assert.equal(r.fileCount,200)
    assert.equal(r.scanned,names.length); assert.equal(r.truncated,true); assert.equal(reads,0)
  } finally { service.dispose() }
})

test('file lookup enforces result limits, directory boundaries and cancellation', async () => {
  let cancel
  const service = createVscodeSearch({ fs: {
    resolve: async value => value, stat: async () => ({ type: 'directory' }), processPath: value => value,
    contains: (root, target) => target.startsWith(root + '/'),
    listDir: async (_root, signal) => {
      if (cancel) { cancel.abort(); signal.throwIfAborted() }
      return [{ name: 'match-outside', type: 'file', target: '/elsewhere/file' },
        ...Array.from({ length: 250 }, (_, index) => ({ name: `match-${index}.js`, type: 'file', target: `/workspace/match-${index}.js` }))]
    },
  }, sessions: { get: () => ({ header: { cwd: '/workspace' } }) }, get: () => undefined }, { FsError })
  try {
    const found = await service.call('files', { sessionId: 's', query: 'match' })
    assert.equal(found.fileCount, 200); assert.equal(found.truncated, true); assert.equal(found.skipped, 1)
    cancel = new AbortController()
    await assert.rejects(service.call('files', { sessionId: 's', query: 'match' }, cancel.signal), { name: 'AbortError' })
  } finally { service.dispose() }
})

test('replace only touches listed files, keeps CRLF and expands regex captures', async t => {
  const workspace = await mkdtemp(join(tmpdir(), 'world-replace-'))
  const src = join(workspace, 'src')
  await mkdir(src, { recursive: true })
  const app = join(src, 'app.js')
  const notes = join(workspace, 'notes.md')
  await writeFile(app, 'const TODO = 1\r\n// todo again\r\n')
  await writeFile(notes, 'todo\n')

  const context = new Context()
  await context.plugin(LocalFs, { cwd: workspace })
  const session = { header: { cwd: workspace } }
  const service = createVscodeSearch({
    fs: context.fs,
    sessions: { get: id => id === 'session' ? session : undefined },
    get: () => undefined,
    sandboxPolicy: { resolve: () => ({ mode: 'danger-full-access' }) },
  }, { FsError })
  t.after(async () => {
    service.dispose()
    await context.fiber.dispose()
    await rm(workspace, { recursive: true, force: true })
  })

  const found = await service.call('find', { sessionId: 'session', query: 'todo' })
  const paths = found.files.map(file => file.path)
  // A stale path list must not bypass the server-side exclusions at write time.
  const filtered = await service.call('replace', {sessionId:'session', query:'todo', replacement:'NO', paths,
    exclude:'src, *.{md,bak}'})
  assert.deepEqual(filtered.files, [])
  assert.deepEqual(filtered.skipped.map(f => f.path).sort(), ['notes.md','src/app.js'])
  assert.ok(filtered.skipped.every(f => f.reason.includes('排除')))
  const replaced = await service.call('replace', {
    sessionId: 'session', query: 'todo', replacement: 'DONE', paths,
  })
  assert.equal(replaced.replacements, 3)
  assert.deepEqual(replaced.files.map(file => file.path).sort(), ['notes.md', 'src/app.js'])
  assert.equal(await readFile(app, 'utf8'), 'const DONE = 1\r\n// DONE again\r\n')
  assert.equal(await readFile(notes, 'utf8'), 'DONE\n')

  await writeFile(app, 'some '.repeat(80))
  const many = await service.call('find',{sessionId:'session',query:'some'})
  assert.equal(many.total,80); assert.equal(many.files[0].count,80)
  assert.equal(many.truncated,true); assert.equal(many.files[0].matches.length,50)
  const pageReq={sessionId:'session',query:'some',path:'src/app.js',offset:50,limit:50}
  const page=await service.call('page',pageReq)
  assert.equal(page.count,80);assert.equal(page.matches.length,30)
  assert.deepEqual(page.matches.map(m=>m.column),Array.from({length:30},(_,i)=>(i+50)*5))
  await assert.rejects(service.call('page',{...pageReq,exclude:'src/**'}))
  await assert.rejects(service.call('page',{...pageReq,path:'../escape.js'}))
  const req = {sessionId:'session',query:'some',replacement:'other',paths:['src/app.js']}
  const stale = await service.call('replace',{...req,expected:[['src/app.js',79]]})
  assert.equal(stale.replacements,0); assert.equal(await readFile(app,'utf8'),'some '.repeat(80))
  const ok = await service.call('replace',{...req,expected:[['src/app.js',80]]})
  assert.equal(ok.replacements,80); assert.equal(await readFile(app,'utf8'),'other '.repeat(80))

  // 有草稿的文件由前端点名跳过；正则替换支持捕获组
  await writeFile(app, 'const TODO = 2\n')
  const skipped = await service.call('replace', {
    sessionId: 'session', query: 'todo', replacement: 'X', paths: ['src/app.js'], skip: [app],
  })
  assert.equal(skipped.replacements, 0)
  assert.match(skipped.skipped[0].reason, /未保存/u)
  assert.equal(await readFile(app, 'utf8'), 'const TODO = 2\n')

  await writeFile(app, 'const count = 41\n')
  const captured = await service.call('replace', {
    sessionId: 'session', query: 'const (\\w+) = (\\d+)', regex: true,
    replacement: 'let $1 = $2 + 1', paths: ['src/app.js'],
  })
  assert.equal(captured.replacements, 1)
  assert.equal(await readFile(app, 'utf8'), 'let count = 41 + 1\n')

  await assert.rejects(service.call('replace', {
    sessionId: 'session', query: 'a*', regex: true, replacement: 'x', paths: ['src/app.js'],
  }), { code: 'SEARCH_INVALID_PATTERN' })

  const outside = await service.call('replace', {
    sessionId: 'session', query: 'todo', replacement: 'x', paths: ['../outside.txt'],
  })
  assert.equal(outside.replacements, 0)
  assert.equal(outside.skipped.length, 1)

  const readOnly = createVscodeSearch({
    fs: context.fs,
    sessions: { get: id => id === 'session' ? session : undefined },
    get: () => undefined,
    sandboxPolicy: { resolve: () => ({ mode: 'read-only' }) },
  }, { FsError })
  t.after(() => readOnly.dispose())
  await assert.rejects(readOnly.call('replace', {
    sessionId: 'session', query: 'value', replacement: 'x', paths: ['src/app.js'],
  }), { code: 'FS_SANDBOX_DENIED' })
})

// A mapped PBL is a directory only in the composed filesystem. Its backing file can
// live elsewhere; search results and filters must use the workspace alias throughout.
function mappedPblFixture(t) {
  const root = join(tmpdir(), 'search.workspace'), lib = join(root, 'mapped.pbl')
  const sources = new Map([['m_menu.srm', '\ufeff影像接口\r\n  影像接口'], ['w_form.srw', '影像接口'],
    ['too_big.srw', '影'.repeat(400_001) + '影像接口']])
  const reads = [], listings = [], snapshots = []
  const fixture = { sources, reads, listings, snapshots }
  const fs = {
    resolve: async path => path, processPath: path => path, stat: async () => ({ type: 'directory' }),
    listDir: async path => {
      listings.push(path)
      if (path === root) return [{ type: 'directory', name: 'mapped.pbl', target: lib }]
      assert.equal(path, lib)
      return Array.from(sources.keys(), name => ({ type: 'file', name, target: name }))
    },
    readBytes: async (name, _signal, cap) => {
      reads.push(name)
      const bytes = Buffer.from(sources.get(name))
      if (bytes.length > cap) throw new Error('too large')
      return bytes
    },
  }
  const overlay = { isVirtual: target => target === lib && !fixture.unowned,
    async *sources(target, signal) {
      snapshots.push(target)
      for (const [name, text] of sources) {
        if (fixture.failAt === name) throw new Error('unreadable snapshot entry')
        if (fixture.abortAt === name) { fixture.controller.abort(); signal.throwIfAborted() }
        yield { path: join(lib, name), text }
      }
    },
  }
  fs[Symbol.for('@local/dsh-pbnpm/filesystem')] = { records: new Map([['pbnpm', { overlay }]]) }
  const search = createVscodeSearch({ fs, sessions: { get: () => ({ header: { cwd: root } }) } }, { FsError })
  t.after(() => search.dispose())
  return Object.assign(fixture, { root, lib, find: (options, signal) => search.call('find', {
    sessionId: 's', query: '影像接口', ...options,
  }, signal) })
}

test('mapped PBL search uses one fresh snapshot, with the same hits, filters and byte cap as object reads', async t => {
  const f = mappedPblFixture(t)
  const bulk = await f.find()
  assert.deepEqual(f.snapshots, [f.lib]); assert.deepEqual(f.listings, [f.root]); assert.deepEqual(f.reads, [])
  assert.deepEqual(bulk.files.map(file => [file.path, file.matches.map(hit => [hit.line, hit.column])]), [
    ['mapped.pbl/m_menu.srm', [[1, 0], [2, 2]]], ['mapped.pbl/w_form.srw', [[1, 0]]],
  ])
  assert.equal(bulk.skipped, 1); assert.equal(bulk.truncated, false)
  f.unowned = true // A regular .pbl directory is NOT a mounted library.
  const ordinary = await f.find()
  assert.deepEqual(ordinary.files, bulk.files); assert.equal(ordinary.skipped, bulk.skipped)
  assert.equal(f.snapshots.length, 1); assert.equal(f.reads.length, 3)
  f.unowned = false
  f.sources.set('w_form.srw', 'revised')
  const filtered = await f.find({ query: '^revis.d$', regex: true, include: 'mapped.pbl/*.srw', exclude: 'too_big.srw' })
  assert.equal(filtered.files[0].path, 'mapped.pbl/w_form.srw'); assert.equal(filtered.scanned, 1)
})

test('a partial PBL snapshot resumes via object reads, without dropping or duplicating hits', async t => {
  const f = mappedPblFixture(t)
  f.failAt = 'w_form.srw'
  const result = await f.find()
  assert.equal(result.total, 3); assert.equal(result.scanned, 3); assert.equal(result.skipped, 1)
  assert.deepEqual(f.reads, ['w_form.srw', 'too_big.srw'])
})

test('aborting a partial PBL snapshot does not start a fallback traversal', async t => {
  const f = mappedPblFixture(t)
  f.abortAt = 'w_form.srw'; f.controller = new AbortController()
  await assert.rejects(f.find({}, f.controller.signal), { name: 'AbortError' })
  assert.deepEqual(f.snapshots, [f.lib]); assert.deepEqual(f.listings, [f.root]); assert.deepEqual(f.reads, [])
})

// Real ENT*/DAT* chains: place the Chinese match across the first 502-byte block boundary.
function searchLibrary(unicode, body) {
  const node = unicode ? 1536 : 1024, start = node + 3072, header = unicode ? 28 : 24
  const name = Buffer.from('w_demo.srw\0', unicode ? 'utf16le' : 'ascii')
  const bytes = Buffer.alloc(start + Math.ceil(body.length / 502) * 512)
  bytes.write('HDR*'); if (!unicode) bytes.write('FRE*', 512)
  bytes.write('NOD*', node); bytes.writeUInt16LE(1, node + 20)
  const entry = node + 32; bytes.write('ENT*', entry)
  bytes.writeUInt32LE(start, entry + (unicode ? 12 : 8)); bytes.writeUInt32LE(body.length, entry + (unicode ? 16 : 12))
  bytes.writeUInt16LE(name.length, entry + header - 2); name.copy(bytes, entry + header)
  for (let i = 0; i * 502 < body.length; i++) {
    const pos = start + i * 512, chunk = body.subarray(i * 502, (i + 1) * 502)
    bytes.write('DAT*', pos); bytes.writeUInt32LE((i + 1) * 502 < body.length ? pos + 512 : 0, pos + 4)
    bytes.writeUInt16LE(chunk.length, pos + 8); chunk.copy(bytes, pos + 10)
  }
  return bytes
}

for (const unicode of [false, true]) test(`versioned ${unicode ? 'UTF-16' : 'GBK'} PBL index joins prefetch, matches across DAT blocks and refreshes edits`, async t => {
  const root = join(tmpdir(), 'cache.workspace'), base = join(root, 'mapped.pbl'), target = { targetKey: 'mount' }
  const enc = unicode ? 'utf16le' : 'ascii', phrase = unicode ? Buffer.from('影像接口', enc) : Buffer.from('d3b0cff1bdd3bfda', 'hex')
  let bytes = searchLibrary(unicode, Buffer.concat([Buffer.from('x'.repeat(unicode ? 250 : 501), enc), phrase, Buffer.from('\r\nAlpha', enc)]))
  let reads = 0, version = 1
  const io = { resolve: () => ({ targetKey: 'backing-file' }), stat: () => ({ type: 'file', size: bytes.length, version }),
    processPath: () => 'not-a-host-path', readBytes: async () => { reads++; await new Promise(r => setTimeout(r, 5)); return bytes } }
  const overlay = { isVirtual: t => t === target, sources: () => assert.fail('unexpected provider fallback') }
  const record = { overlay, view: { resolve: () => target }, config: { pluginName: 'pbnpm', searchMaxBytes: 1e6, maxSourceBytes: 1e6,
    maxEntries: 8, maxIndexNodes: 4, FsError, projects: { at: () => true, library: () => ({ path: 'registered' }) } } }
  const entries = [{ name: 'mapped.pbl', type: 'directory', target }]
  const fs = { [Symbol.for('@local/dsh-pbnpm/filesystem')]: { io, records: new Map([['pbnpm', record]]) },
    resolve: () => root, stat: () => ({ type: 'directory' }), processPath: t => t === target ? base : root, listDir: () => entries }
  const service = createVscodeSearch({ fs, sessions: { get: () => ({ header: { cwd: root } }) } }, { FsError })
  t.after(() => service.dispose())
  const find = (query, flags) => service.call('find', { sessionId: 's', query, ...flags })
  service.preparePbl(root, entries)
  const result = await find('影像接口'); assert.equal(result.total, 1); assert.equal(result.files[0].matches[0].column, unicode ? 250 : 501)
  assert.equal((await find('alpha')).total, 1); assert.equal((await find('alpha', { caseSensitive: true })).total, 0)
  assert.equal((await find('^A.ph', { regex: true })).total, 1); assert.equal(reads, 1)
  bytes = searchLibrary(unicode, Buffer.from('changed', enc)); version++
  assert.equal((await find('影像接口')).total, 0); assert.equal((await find('changed')).total, 1); assert.equal(reads, 2)
})
