// Run against the actual checkout or the unpacked Windows distribution with PB9 runtime available.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {copyFile, mkdtemp, readFile, stat, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {pathToFileURL} from 'node:url'

const entry = resolve(process.argv[2] || import.meta.dirname)
const work = await mkdtemp(join(tmpdir(),'pb-native-build-'))
const pbt = join(work,'sample.pbt'), library = join(work,'source.pbl'), pbd = join(work,'source.pbd')
const digest = async path => createHash('sha256').update(await readFile(path)).digest('hex')
process.env.DSH_HOME = join(work,'dsh')
process.env.WORLD_VSCODE_PBD_DIR = join(work,'no-addon')
process.env.WORLD_VSCODE_PYTHON = join(work,'no-python.exe')
await copyFile(resolve(import.meta.dirname,'../../../../packages/p/pb90/rules/pbexe/pb.pbl'),library)
await writeFile(pbt,'Save Format v3.0(19990112)\r\nappname "test";\r\napplib "source.pbl";\r\nLibList "source.pbl";\r\ntype "pb";\r\n')
await import(pathToFileURL(join(entry,'imports.mjs')))
const {createEditorHost} = await import(pathToFileURL(join(entry,'host.mjs')))
const host = await createEditorHost(), original = await digest(library)
let root = work
host.bind('build-test',root)
try {
  assert.equal((await host.call('pbnpm-pbd-project/list',{})).ok,false)
  async function call(method,args) {
    const result = await host.call(method,{sessionId:'build-test',root,...args})
    assert.ok(result.ok,JSON.stringify(result.error)); return result.value
  }
  root = (await call('pbnpm-project/open',{path:pbt,pbVersion:90})).path
  host.bind('build-test',root)
  async function build(action,args) {
    let job = await call('world-vscode-pb/'+action,args)
    const deadline = Date.now()+60000
    while (job.running && Date.now()<deadline) {
      await new Promise(resolve=>setTimeout(resolve,30)); job = await call('world-vscode-pb/status')
    }
    assert.equal(job.running,false); assert.equal(job.error,''); assert.equal(job.diagnostics.exitCode,0)
  }
  for (const mode of ['embedded','external']) {
    const directory = join(work,mode)
    await build('build',{mode,directory})
    assert.equal((await readFile(join(directory,'sample.exe'))).subarray(0,2).toString(),'MZ')
    const sidecar = join(directory,'source.pbd')
    if (mode==='external') assert.equal((await readFile(sidecar)).subarray(0,4).toString(),'HDR*')
    else await assert.rejects(stat(sidecar),{code:'ENOENT'})
  }
  await build('build-pbd',{library:'source.pbl'})
  const confirmation = await call('world-vscode-pb/build-pbd',{library:'source.pbl'})
  assert.ok(confirmation.confirmOverwrite)
  await build('build-pbd',{library:'source.pbl',overwrite:confirmation.confirmOverwrite})
  assert.equal((await readFile(pbd)).subarray(0,4).toString(),'HDR*')
  assert.equal(await digest(library),original)
  const draft = await call('world-pb-packages/draft-create',{library:'empty',expectedVersion:90,expectedTarget:pbt})
  assert.deepEqual(draft.objects,[])
  console.log('PASS: standalone host built embedded EXE, external EXE/PBD, single PBD with overwrite confirmation, empty PBL; original PBL unchanged')
} finally {await host.dispose()}
