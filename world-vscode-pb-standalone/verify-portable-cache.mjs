// Exercise the actual NSIS script with a tiny payload rather than a second full Electron image.
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {mkdir, mkdtemp, readFile, realpath, rm, stat, utimes, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {dirname, join, resolve} from 'node:path'
import {promisify} from 'node:util'
import {buildPortable} from './portable-exe.mjs'

const run = promisify(execFile), compiler = process.argv[2]
if (!compiler) throw Error('Usage: node verify-portable-cache.mjs <path to makensis.exe>')
const decoder = resolve(dirname(compiler),'../../lzma/bin/7zr.exe')
const work = await mkdtemp(join(tmpdir(),'world-cache-check-')), payload = join(work,'payload')
const editor = 'resources/app/world/standalone/dist/editor.js', wrapper = join(work,'world vscode.exe')
const cacheRoot = resolve(process.env.LOCALAPPDATA,'World Vscode/portable'), caches = []
const opts = {windowsHide:true,timeout:30000}
try {
  await mkdir(dirname(join(payload,editor)),{recursive:true})
  await writeFile(join(payload,editor),'editor fixture')
  const fixture = join(work,'child.nsi')
  await writeFile(fixture,`Unicode true
OutFile "\${OUTPUT}"
RequestExecutionLevel user
SilentInstall silent
!include FileFunc.nsh
Section
  ReadEnvStr $0 CACHE_TEST_REPORT
  FileOpen $1 "$0" w
  ReadEnvStr $2 WORLD_VSCODE_PORTABLE_DIR
  ReadEnvStr $3 ELECTRON_RUN_AS_NODE
  \${GetParameters} $4
  FileWriteUTF16LE $1 "$EXEDIR|$2|$3|$4"
  FileClose $1
  SetErrorLevel 23
SectionEnd`)
  await run(compiler,['/V2',`/DOUTPUT=${join(payload,'world vscode.exe')}`,fixture],opts)
  async function build() {
    const id = randomUUID(), cache = join(cacheRoot,id)
    // Own a fresh directory under the per-user cache and only clean up directories this test created.
    await mkdir(cacheRoot,{recursive:true}); await mkdir(cache); caches.push(cache)
    await buildPortable({image:payload,output:wrapper,compiler,decoder,buildId:id})
    return cache
  }
  async function launch(cache) {
    const report = join(work,randomUUID()), argument = 'project with spaces.pbt'
    await assert.rejects(run(wrapper,[argument],{...opts,env:{...process.env,CACHE_TEST_REPORT:report,ELECTRON_RUN_AS_NODE:'1'}}),{code:23})
    const [childDir,publicDir,nodeMode,args] = (await readFile(report,'utf16le')).split('|')
    assert.equal(await realpath(childDir),await realpath(cache)); assert.equal(await realpath(publicDir),await realpath(work))
    assert.equal(nodeMode,''); assert.equal(args,`"${argument}"`)
  }
  const cache = await build(), js = join(cache,editor)
  // A decoder write error must not publish a cache hit.
  await writeFile(join(cache,'resources'),'not a directory')
  await assert.rejects(run(wrapper,['/S'],opts),{code:1})
  await assert.rejects(stat(join(cache,'.ready')),{code:'ENOENT'})
  await rm(join(cache,'resources'))
  // Interrupted extraction: files exist but no completion marker. Two launches must both recover.
  await mkdir(dirname(js),{recursive:true}); await writeFile(js,'incomplete')
  await Promise.all([launch(cache),launch(cache)])
  assert.equal(await readFile(js,'utf8'),'editor fixture'); await stat(join(cache,'.ready'))
  const stamp = new Date('2000-01-01T00:00:00Z'); await utimes(js,stamp,stamp)
  await launch(cache); assert.equal((await stat(js)).mtimeMs,stamp.getTime(),'cache hit must not rewrite payload')
  await launch(await build()); assert.equal((await stat(js)).mtimeMs,stamp.getTime(),'new build must not overwrite old cache')
  console.log('PASS: interrupted cache, concurrent launches, warm reuse, new build, portable directory, arguments and exit code')
} finally {
  for (const dir of caches) await rm(dir,{recursive:true,force:true})
  await rm(work,{recursive:true,force:true})
}
