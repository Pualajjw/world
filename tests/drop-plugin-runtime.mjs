/** Real browser -> DSH authenticated streaming upload -> native plugin manager, in a disposable Web profile without pbpkg. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, realpath, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { startProcess, waitFor } from '../../pbpkg/tests/browser-process.js'
import { dismissOnboarding, browserLaunchOptions } from '../../pbpkg/tests/browser-state.js'

const root = resolve(import.meta.dirname,'..'), run = await mkdtemp(join(await realpath(tmpdir()),'world-drop-runtime-'))
const home=join(run,'home'), profile=join(home,'profiles/web'), local=join(profile,'node_modules/@local')
await mkdir(local,{recursive:true});await symlink(root,join(local,'dsh-world'),process.platform==='win32'?'junction':'dir')
const profileFile=join(profile,'package.json')
await writeFile(profileFile,JSON.stringify({private:true,name:'drop-test',dependencies:{'@local/dsh-world':'link:'+root.replaceAll('\\','/')},
  dsh:{profile:{bundles:['@deepseek-ai/dsh-base','@deepseek-ai/dsh-web-app','@local/dsh-world']}}}))
await writeFile(join(profile,'pnpm-workspace.yaml'),'packages:\n  - .\nnodeLinker: hoisted\nautoInstallPeers: false\n')
const name='@local/world-drop-smoke', pkg=join(run,'package');await mkdir(pkg)
await writeFile(join(pkg,'package.json'),JSON.stringify({name,version:'1.2.3',type:'module',main:'index.js',dsh:{bundle:{patch:'./patch.yml'}}}))
await writeFile(join(pkg,'index.js'),'export function apply() {}\n');await writeFile(join(pkg,'patch.yml'),'- insert:\n    - name: "@local/world-drop-smoke"\n')
execFileSync('tar',['-czf','renamed.tgz','package'],{cwd:run,windowsHide:true})
const env={...process.env,DSH_HOME:home,WORLD_MOBILE_HOST:'127.0.0.1',WORLD_MOBILE_PORT:'0'};delete env.DSH_SOURCE;delete env.ELECTRON_RUN_AS_NODE
const host=startProcess(env.DSH_TEST_CLI || 'dsh',['--profile','web','--port','0','--no-open'],{cwd:run,env,logPath:join(run,'host.log')})
const {chromium}=createRequire(join(root,'../workflow-studio/package.json'))('playwright-core')
let browser
try {
  const url=await waitFor(host.ready,60000,undefined,'DSH startup');browser=await chromium.launch(browserLaunchOptions()); const page=await browser.newPage({locale:'zh-CN'})
  await dismissOnboarding(page);await page.goto(url,{waitUntil:'domcontentloaded'});await page.locator('.world-wall').waitFor({timeout:45000})
  await page.locator('.world-wall').evaluate((node,bytes)=>{
    const dt=new DataTransfer();dt.items.add(new File([new Uint8Array(bytes)],'renamed.tgz'))
    for (const type of ['dragenter','dragover','drop']) node.dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer:dt}))
  },[...await readFile(join(run,'renamed.tgz'))])
  const dialog=page.getByRole('alertdialog',{name:'安装 DSH 插件'}), error=page.locator('.world-toast [role=alert]')
  await dialog.or(error).waitFor(); if(await error.isVisible())throw Error(await error.innerText())
  await dialog.getByText('安装 @local/world-drop-smoke v1.2.3？').waitFor();await dialog.getByRole('button',{name:'安装',exact:true}).click()
  await page.locator('.world-toast').filter({hasText:'已安装 @local/world-drop-smoke v1.2.3'}).or(error).waitFor({timeout:90000});if(await error.isVisible())throw Error(await error.innerText())
  assert.match(JSON.parse(await readFile(profileFile,'utf8')).dependencies[name],/^file:/)
  console.log('Verified TGZ installed from Web into the isolated DSH profile:',run)
} finally {await browser?.close();await host.stop()}
