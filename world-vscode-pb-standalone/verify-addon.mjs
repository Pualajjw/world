import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtemp} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'

// Optional smoke-test: pass a real unpacked add-on, never a private DSH desktop profile.
const addon=process.argv[2] && resolve(process.argv[2])
if (!addon) throw Error('用法: node verify-addon.mjs <完整的 pbnpm-pbd 目录>')
const temp=await mkdtemp(join(tmpdir(),'world-pb-addon-'))
async function probe(sidecar) {
  const script=`import {createEditorHost} from './host.mjs'; const h=await createEditorHost(); try {console.log(JSON.stringify((await h.call('pbnpm-pbd-project/list',{})).ok))} finally {await h.dispose()}`
  const env={...process.env,DSH_HOME:temp,WORLD_VSCODE_PBD_DIR:sidecar}
  delete env.WORLD_VSCODE_PYTHON
  return execFileSync(process.execPath,['--import','./imports.mjs','--input-type=module','-e',script],{cwd:import.meta.dirname,env,windowsHide:true,encoding:'utf8'}).trim()
}
assert.equal(await probe(join(temp,'missing')),'false');assert.equal(await probe(addon),'true')
console.log('PASS: pbnpm-pbd absent by default and discovered when supplied externally')

