import assert from 'node:assert/strict'
import {test} from 'node:test'
import {copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile} from 'node:fs/promises'
import {dirname, join} from 'node:path'
import {tmpdir} from 'node:os'
import {createHash} from 'node:crypto'
import {buildZip,planZip} from './portable-zip.mjs'
import {releaseFiles} from './update-package.mjs'
import {buildReleaseAssets} from './update-release.mjs'
import {checkRelease, indexName, installUpdate, newestInstalled, patchName, planUpdate, validateIndex} from './incremental-update.mjs'

const digest = data => createHash('sha256').update(data).digest('hex')
test('ZIP plan compares contents, handles case and type changes, and rejects a mismatched index', () => {
  const meta = {size:1,length:1,method:0,offset:42,crc:7}, same = {size:1,crc:7,sha256:digest('x')}
  const old = new Map([['keep',meta],['edit',meta],['Old.txt',meta],['was-dir/',null],['was-file',meta]])
  const image = new Map([['keep',same],['edit',{...same,sha256:digest('y')}],['old.txt',same],['was-dir',same],['was-file/',null]])
  const index = {files:[...old].filter(([,v])=>v).map(([path])=>({path,...meta,sha256:same.sha256}))}
  assert.deepEqual(planZip(old,index,image),{remove:['edit','Old.txt','was-dir/','was-file'],add:['edit','old.txt','was-dir','was-file/'],reused:1,compressed:3})
  assert.throws(()=>planZip(old,{files:index.files.slice(1)},image),/清单/)
  assert.throws(()=>releaseFiles(old,image),/多出/)
  assert.throws(()=>releaseFiles(new Map([['keep',meta]]),new Map([['keep',{...same,crc:0}]])),/内容/)
})

// Integration coverage for the real 7-Zip CLI (tiny fixtures, never release/).
test('incremental ZIP updates a private copy and falls back on a corrupt baseline', async t => {
  const dir = await mkdtemp(join(tmpdir(),'world-zip-test-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const before = join(dir,'before'), after = join(dir,'after')
  async function fixture(stage, changed) {
    const image = join(stage,'world vscode')
    await mkdir(join(image,'resources/app'),{recursive:true})
    await mkdir(join(image,changed?'new empty':'old empty'))
    for (const [name,data] of [['world vscode.exe','unchanged'.repeat(500)],['resources/app/package.json','{}'],
      ['resources/app/editor.js',changed?'b':'a'],[changed?'小写.txt':'大写.txt','中文']]) await writeFile(join(image,name),data)
    return image
  }
  const first = await buildZip(await fixture(before,false)), original = await readFile(first.zip)
  const index = {format:1,version:'1.0.0',files:first.files,zipHash:digest(original)}
  await writeFile(join(before,'update-build.json'),JSON.stringify(index))
  const image = await fixture(after,true), messages = t.mock.method(console,'log',()=>{})
  const result = await buildZip(image,before)
  assert.ok(messages.mock.calls.some(c=>String(c.arguments[0]).includes('复用 2 个文件，仅压缩 2 个')))
  assert.ok(!messages.mock.calls.some(c=>String(c.arguments[0]).includes('全量压缩')))
  assert.deepEqual(original,await readFile(first.zip))
  const compressed = (bytes,files) => {const f=files.find(x=>x.path==='world vscode.exe'); return bytes.subarray(f.offset,f.offset+f.length)}
  assert.deepEqual(compressed(await readFile(result.zip),result.files),compressed(original,first.files))
  assert.equal(result.files.find(f=>f.path==='resources/app/editor.js').sha256,digest('b'))
  await writeFile(first.zip,'corrupt')
  const rebuilt = await buildZip(image,before)
  assert.deepEqual(rebuilt.files.map(f=>f.path).sort(),result.files.map(f=>f.path).sort())
  assert.ok(messages.mock.calls.some(c=>String(c.arguments[0]).includes('全量压缩')))
})

test('publish and apply a delta across ZIP and portable images using only local release responses',async t => {
  const dir = await mkdtemp(join(tmpdir(),'world-update-test-'))
  t.after(() => rm(dir,{recursive:true,force:true}))
  const image = join(dir,'world vscode'), old = join(dir,'old'), cache = join(dir,'cache'), out = join(dir,'out')
  await mkdir(out)
  const files = {'world vscode.exe':'shared runtime','resources/app/package.json':'', 'resources/app/editor.js':'new editor\n'.repeat(1000),
    'locales/简体中文.dat':'cross-version file','assets/empty file':''}
  async function writeImage(target, version, files) {
    for (const [path,text] of Object.entries(files)) {
      const file = join(target,path); await mkdir(dirname(file),{recursive:true})
      await writeFile(file,path === 'resources/app/package.json' ? JSON.stringify({name:'world-powerbuilder',version}) : text)
    }
  }
  const version = '1.2.0'
  await writeImage(image,version,files)
  await writeImage(old,'1.0.0',{...files,'locales/简体中文.dat':'older locale','resources/app/editor.js':'old','removed.js':'removed'})
  const {zip:zipFile,files:indexed} = await buildZip(image), zip = await readFile(zipFile)
  const build = {format:1,version,files:indexed,zipHash:digest(zip)}
  const first = await buildReleaseAssets(build,null,zipFile,out)
  assert.deepEqual(first,[join(out,indexName)])
  const previous = {version:'1.1.0',files:build.files.map(f => f.path.startsWith('resources/') ? {...f,sha256:digest('previous')} : f)}
  await buildReleaseAssets(build,previous,zipFile,out)
  const manifest = await readFile(join(out,indexName)), patch = await readFile(join(out,patchName))
  assert.ok(patch.length < zip.length)
  const bodies = new Map([[indexName,manifest],[patchName,patch],['world.vscode.zip',zip]])
  const meta = {tag_name:'v'+version,assets:[...bodies].map(([name,b]) => ({name,size:b.length,digest:'sha256:'+digest(b)}))}
  const transfers = []
  async function request(url, opts={}) {
    if (url.endsWith('/releases/latest')) return Response.json(meta)
    const name = url.split('/').at(-1), body = bodies.get(name)
    assert.ok(body)
    if (!opts.headers?.Range) { transfers.push([name,body.length]); return new Response(body) }
    const [,a,b] = /bytes=(\d+)-(\d+)/.exec(opts.headers.Range).map(Number)
    transfers.push([name,b-a+1]); return new Response(body.subarray(a,b+1),{status:206,headers:{'Content-Range':`bytes ${a}-${b}/${body.length}`}})
  }
  assert.equal(await checkRelease(version,request),null)
  const release = await checkRelease('1.0.0',request), plan = await planUpdate(old,release)
  assert.ok(plan.reuse.some(f => f.path === 'world vscode.exe'))
  assert.equal(plan.groups.filter(g => g.source === 'patch').length,1)
  assert.ok(plan.groups.some(g => g.source === 'zip'))
  assert.throws(() => validateIndex({...build,files:[{...build.files[0],path:'../outside'}]},version,zip.length,patch.length),/路径/)
  const apply = (req=request) => installUpdate({cache,image:old,release,plan,request:req})
  await assert.rejects(apply(async () => new Response('truncated')),/不完整|所需增量/)
  assert.deepEqual(await readdir(cache),[])
  const corrupt = Buffer.from(patch); corrupt[0] ^= 255; bodies.set(patchName,corrupt)
  await assert.rejects(apply()); assert.equal(await newestInstalled(cache,'1.0.0'),undefined)
  bodies.set(patchName,patch); transfers.length=0
  await apply(); assert.equal(transfers.reduce((sum,[,n]) => sum+n,0),plan.bytes)
  assert.equal(await newestInstalled(cache,'1.0.0'),version)
  await Promise.all([apply(),apply()])
  assert.deepEqual(await readdir(cache),[version]); assert.equal(await newestInstalled(cache,version),undefined)
  for (const f of build.files) assert.deepEqual(await readFile(join(cache,version,f.path)),await readFile(join(image,f.path)))
  await assert.rejects(readFile(join(cache,version,'removed.js')),{code:'ENOENT'})
  assert.equal(await readFile(join(old,'removed.js'),'utf8'),'removed')
  await copyFile(join(image,'locales/简体中文.dat'),join(old,'locales/简体中文.dat'))
  assert.deepEqual((await planUpdate(old,release)).groups.map(g => g.source),['patch'])
  bodies.set(indexName,Buffer.from('{}')); await assert.rejects(checkRelease('1.0.0',request),/SHA-256/)
})

test('publishing picks an older stable baseline and preserves it on a retry', async () => {
  const {previousIndex} = await import('./update-release.mjs')
  const gh = ([command,tag]) => {
    if (command === 'list') return JSON.stringify(['v1.10.0','v1.2.0','v1.1.0','v2.0.0-beta.1'].map(tagName => ({tagName})))
    if (command === 'view') return JSON.stringify({assets:[{name:indexName}]})
    assert.equal(command,'download')
    return JSON.stringify({format:1,version:tag.slice(1),base:tag === 'v1.3.0' ? '1.1.0' : null})
  }
  assert.equal(previousIndex(gh,null,'1.3.0').version,'1.2.0')
  const existing = {assets:[{name:indexName}]}
  assert.equal(previousIndex(gh,existing,'1.3.0').version,'1.1.0')
  assert.equal(previousIndex(gh,existing,'1.0.0'),null)
  assert.equal(previousIndex(gh,null,'1.0.0'),null)
})
