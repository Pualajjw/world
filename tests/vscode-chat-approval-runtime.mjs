/** Render the installed host's approval card with inert actions in a disposable VSCode chat. */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, writeFile, symlink } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'
import { startProcess, waitFor } from '../../pbpkg/tests/browser-process.js'
import { dismissOnboarding, browserLaunchOptions } from '../../pbpkg/tests/browser-state.js'

const root = resolve(import.meta.dirname, '..'), run = await mkdtemp(join(tmpdir(), 'world-approval-contrast-'))
const home = join(run, 'home'), profile = join(home, 'profiles/web'), local = join(profile, 'node_modules/@local')
const fixture = '@local/approval-preview', pkg = join(local, 'approval-preview')
await mkdir(pkg, { recursive: true }); await symlink(root, join(local, 'dsh-world'), process.platform === 'win32' ? 'junction' : 'dir')
await writeFile(join(pkg, 'package.json'), JSON.stringify({ name: fixture, version: '1.0.0', type: 'module', main: 'index.js',
  exports: { '.': './index.js', './client': './client.js', './package.json': './package.json' },
  dsh: { bundle: { patch: './patch.yml' }, client: { platform: 'web', inject: ['@deepseek-ai/dsh-client-ui-approval'] } } }))
await writeFile(join(pkg, 'index.js'), 'export function apply() {}\n'); await writeFile(join(pkg, 'patch.yml'), `- insert:\n    - name: '${fixture}'\n`)
await writeFile(join(pkg, 'client.js'), `window.__ModuleLoader__.load({id:'${fixture}',factory:()=>({inject:['slots'],apply(ctx){
  ctx.slots.inject('conversation.composer',()=>ctx.slots.register({name:'conversation.composer',priority:-100,select:()=>true},
    ({renderFactorySlot})=>renderFactorySlot('conversation.approval.card',{requestKey:'preview',title:'允许本次操作使用所请求的权限？',canAnswer:()=>false,onAllow:async()=>{},onReject:async()=>{}})))
}})})`)
await writeFile(join(profile, 'package.json'), JSON.stringify({ name:'world-approval-test', private:true, dependencies:{ '@local/dsh-world':`link:${root.replaceAll('\\','/')}`, [fixture]:'file:./node_modules/@local/approval-preview' },
  dsh:{profile:{bundles:['@deepseek-ai/dsh-base','@deepseek-ai/dsh-web-app','@local/dsh-world',fixture]}} }))
const env = {...process.env, DSH_HOME: home, WORLD_MOBILE_HOST:'127.0.0.1', WORLD_MOBILE_PORT:'0'}
delete env.DSH_SOURCE; delete env.ELECTRON_RUN_AS_NODE
const server = startProcess(env.DSH_TEST_CLI || 'dsh', ['--profile','web','--port','0','--no-open'],{cwd:run, env, logPath:join(run,'host.log')})
const {chromium} = createRequire(join(root,'../workflow-studio/package.json'))('playwright-core')
let browser
try {
  const address = await waitFor(server.ready,60000,undefined,'DSH startup')
  browser = await chromium.launch(browserLaunchOptions()); const page = await browser.newPage({viewport:{width:1280,height:800},colorScheme:'light',locale:'zh-CN'})
  await dismissOnboarding(page)
  await page.addInitScript(folder=>localStorage.setItem('dsh.world.desktop-session.v1',JSON.stringify({windows:[{id:'vscode:win1',state:'max',root:folder,rect:{x:8,y:8,w:76,h:76}}],stack:['vscode:win1'],active:'vscode:win1'})),run.replaceAll('\\','/'))
  await page.goto(address,{waitUntil:'domcontentloaded'})
  const win=page.locator('.world-vscode-window'); await win.getByRole('button',{name:'打开对话'}).click(); await win.locator('.world-vscode-chat-new').first().click()
  const card=win.locator('[data-approval-key="preview"]'), allow=card.getByRole('button',{name:'允许一次'}), reject=card.getByRole('button',{name:'拒绝'})
  await allow.waitFor(); const colors=el=>[getComputedStyle(el).color,getComputedStyle(el).backgroundColor]
  const [fg,bg]=await allow.evaluate(colors); const [rejectFg]=await reject.evaluate(colors)
  assert.equal(fg,'rgb(255, 255, 255)'); assert.notEqual(rejectFg,fg)
  const lum=bg.match(/\d+/g).slice(0,3).map(n=>Number(n)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4)
  const contrast=1.05/(.05+lum[0]*.2126+lum[1]*.7152+lum[2]*.0722); assert.ok(contrast>=4.5)
  const shot=join(run,'approval.png'); await card.screenshot({path:shot}); console.log({fg,bg,rejectFg,contrast:contrast.toFixed(2),shot})
} finally {await browser?.close(); await server.stop()}
