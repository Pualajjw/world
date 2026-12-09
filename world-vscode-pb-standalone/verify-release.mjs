// Extract the actual ZIP outside the checkout and test with no system Git, PB cache, Node or Python on PATH.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {copyFile, mkdir, mkdtemp, readFile, stat} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {verifyIcon} from './verify-icon.mjs'
import {join, resolve} from 'node:path'
import seven from '7zip-bin'
const zip = resolve(process.argv[2] || join(import.meta.dirname,'release','world vscode.zip'))
const base = await mkdtemp(join(tmpdir(),'pb-zip-check-')), cwd = join(base,'项目')
await mkdir(cwd)
execFileSync(seven.path7za,['x','-y','-bso0',`-o${base}`,zip],{windowsHide:true})
const image = join(base,'world vscode'), app = join(image,'resources','app'), entry = join(app,'world/standalone')
for (const [source,packaged] of [
  ['NOTICE.txt','NOTICE.txt'],
  ...['NOTICE','LICENSE','pypower/LICENSE'].map(file => ['../../../../'+file,'licenses/pbhelp/'+file]),
]) {
  assert.deepEqual(await readFile(join(image,packaged)),await readFile(join(import.meta.dirname,source)),packaged)
}
const native = join(app,'pbnpm'), win = process.env.SystemRoot
const env = {...process.env, USERPROFILE:cwd, DSH_HOME:join(cwd,'dsh'), ELECTRON_RUN_AS_NODE:'1'}
for(const key of Object.keys(env)) if(['PATH','WORLD_VSCODE_PYTHON','WORLD_VSCODE_PBD_DIR','PBNPM_PB_RUNTIME_ROOT','WORLD_PB80_IDE'].includes(key.toUpperCase())) delete env[key]
env.Path=[join(image,'resources/git/cmd'),join(win,'System32'),win].join(';')
const run = (exe,args,folder=cwd) => execFileSync(exe,args,{cwd:folder,env,windowsHide:true,encoding:'utf8'})
for (const path of [join(app,'pbnpm-pbd'),join(native,'python34_full'),join(native,'runtime'),join(image,'resources/pb80')]) {
  await assert.rejects(stat(path),{code:'ENOENT'},`must not ship: ${path}`)
}
const exe=join(image,'world vscode.exe'), pe=await readFile(exe)
assert.equal(pe.readUInt16LE(pe.readUInt32LE(60)+4),0x14c,'x86 machine')
for (const file of [exe,join(import.meta.dirname,'release/world vscode.exe')]) console.log('verified embedded icon:',await verifyIcon(file,join(import.meta.dirname,'dist/app.ico')), 'images')
const result=run(exe,['--import','./imports.mjs','--input-type=module','-e',`
import assert from 'node:assert/strict'; import {readFile,writeFile} from 'node:fs/promises'; import {join} from 'node:path'; import {createEditorHost} from './host.mjs';
const host=await createEditorHost(), root=process.env.USERPROFILE, sessionId='zip-check'; host.bind(sessionId,root);
const call=async(m,p)=>{const r=await host.call(m,{root,sessionId,...p});assert.ok(r.ok,JSON.stringify(r));return r.value};
try{const path=join(root,'window.srw'); await writeFile(path,'forward\\r\\nend forward\\r\\n'); const doc=await call('world-vscode-source/open',{path});
await call('world-vscode-source/save',{path,version:doc.version,source:doc.source+'// saved\\n'});assert.match(await readFile(path,'utf8'),/saved/);
const list=await call('world-vscode-source/list',{path:root});assert.ok(list.entries.some(e=>e.name==='window.srw'));
assert.equal((await host.call('pbnpm-pbd-project/list',{})).ok,false);assert.deepEqual(await call('pbnpm-project/list',{}),[]);const v=JSON.parse(await readFile('../world-vscode-pb/runtime-api/versions.json')); await call('world-vscode-pb-api/catalog',{version:90,revision:v[90]});console.log('offline editor OK',process.arch,Object.keys(v).length,'catalogs');
}finally{await host.dispose()}`],entry)
console.log(result.trim()); assert.match(result,/offline editor OK ia32/)
// Read an existing PB9 fixture with the shipped CLI; listing a PBL needs neither Python nor SDK DLLs.
const fixture=join(cwd,'fixture.pbl')
await copyFile(resolve(import.meta.dirname,'../../../../packages/p/pb90/rules/pbexe/pb.pbl'),fixture)
assert.ok(JSON.parse(run(join(native,'bin/pbnpm.exe'),['pbl','list',fixture,'--json'])).includes('test.sra'))
console.log(run(join(image,'resources/git/cmd/git.exe'),['--version']).trim()); console.log('PASS:',image)


