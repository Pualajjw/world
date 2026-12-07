import { checkDesignTabPath } from './design-tab-path-browser.mjs'
import { checkPackages } from './pb-packages-browser.mjs'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { mountWorkspacePickerFixture } from './workspace-picker-fixture.mjs'

/**
 * 别的插件挂上来的目录：IMA 知识库、PowerBuilder 的 .pbt / .exe 工程。
 * 这里用假宿主验证两件事——侧栏里能看见并选得到，选中后根真的切过去。
 */
const IMA = 'C:/ima/knowledge.workspace'
const PBT_ROOT = 'E:/pb/tj.workspace'
const EXE_ROOT = 'E:/pb/tj.pbd.workspace'

const scan = {
  ima: { available: true, path: IMA, label: 'IMA', error: '' },
  projects: [
    { id: 'pbnpm:E:/pb/tj.pbt', plugin: 'pbnpm', kind: 'pbt', name: 'tj.pbt', root: PBT_ROOT, pbtPath: 'E:/pb/tj.pbt', pbVersion: 90, libraries: 26 },
    { id: 'pbnpm-pbd:E:/pb/tj.exe', plugin: 'pbnpm-pbd', kind: 'exe', name: 'tj.exe', root: EXE_ROOT, pbtPath: 'E:/pb/tj.exe', pbVersion: 90, libraries: 26 },
  ],
  tools: [{ name: 'pbnpm', dir: 'C:/plugins/dsh-pbnpm/bin', exe: 'C:/plugins/dsh-pbnpm/bin/pbnpm.exe' }],
  truncated: false,
}

const listing = (path, entries) => ({ ok: true, value: { path, parent: '', entries, truncated: false } })

const workspaceList = payload => {
  if (payload.path === '/workspace') return listing('/workspace', [
    { name: 'src', type: 'directory' },
    { name: 'README.md', type: 'file' },
    { name: 'tj.exe', type: 'file' },
  ])
  if (payload.path === '/workspace/src') return listing(payload.path, ['Sales.PBT', 'Sales.EXE', 'docs.zip', 'notes.txt'].map(name => ({ name, type: 'file' })))
  if (payload.path === IMA) return listing(IMA, [
    { name: 'knowledge-bases', type: 'directory' },
    { name: 'notes', type: 'directory' },
    { name: '.ima-recent.md', type: 'file' },
  ])
  if (payload.path === PBT_ROOT) return listing(PBT_ROOT, [
    { name: 'tj.pbl', type: 'directory' },
    { name: 'utils.pbl', type: 'directory' },
    { name: 'w_main.srw', type: 'file' },
  ])
  if (payload.path === PBT_ROOT + '/utils.pbl') return listing(payload.path, [{ name: 'u_service.sru', type: 'file' }])
  if ([PBT_ROOT + '/tj.pbl', EXE_ROOT + '/tj.exe.pbd'].includes(payload.path)) {
    const files = ['w_order.srw','d_order.srd','f_order.srf','startup.sra'].map(name => ({name, type:'file'}))
    return {ok:true, value:{path:payload.path, parent:'', entries:files, recentObjects: [files[1],files[0]]}}
  }
  if (payload.path === EXE_ROOT) return listing(EXE_ROOT, [
    { name: 'tj.exe.pbd', type: 'directory' },
    { name: 'w_main.srw', type: 'file' },
  ])
  return listing(String(payload.path || ''), [])
}

export async function checkPluginRoots(browser, bundleText) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const opened = [], projects = scan.projects.map(project => ({...project}))
  let server
  try {
    const actions = [], results = new Map()
    let linuxRun = false
    await page.exposeBinding('__worldPbAction', (_source, op, payload) => {
      if (op === 'status') return results.get(payload.root) || null
      if (op === 'stop') {
        const job = results.get(payload.root); assert.equal(payload.id,job.diagnostics.id)
        job.running = false; actions.push({op,...payload}); return {running:false}
      }
      actions.push({op, ...payload}); const result = { action: op, running: false, output: 'demo.exe',
        diagnostics: {id: `test-${actions.length}`, spawned:true, temp:'private', exitCode:0, elapsedMs:23} }
      if (linuxRun && op === 'run') {
        result.running = true; results.set(payload.root, result)
        return { ...result, viewerUrl: process.env.WORLD_NOVNC_TEST_URL || 'http://127.0.0.1:6080/?' + new URLSearchParams({token:'fixture'}), waitForWorker: true }
      }
      results.set(payload.root, result); return result
    })
    let enabled = ['pbnpm','pbnpm-pbd'], verifyRegistration = false
    const registrations = [], versionWrites = []
    await page.exposeBinding('__worldRegisterCall', (_source, method, payload) => {
      const [plugin, operation] = method.split('-project/')
      if (!enabled.includes(plugin)) return { ok:false, error:{message:'Plugin is disabled'} }
      if (operation === 'list') return { ok:true, value:projects.filter(p => p.plugin === plugin) }
      if (operation === 'set-version') {
        const project = projects.find(p => p.plugin === plugin && p.pbtPath === payload.path)
        versionWrites.push([plugin, payload])
        if (!project || payload.pbVersion === 105) return {ok:false, error:{message:'测试：无法保存'}}
        project.pbVersion = payload.pbVersion
        return {ok:true, value:{path:project.root, pbVersion:project.pbVersion}}
      }
      if (verifyRegistration) {
        registrations.push([plugin,payload]); return {ok:true,value:{path:payload.path + '.workspace'}}
      }
      return null
    })
    const indexReads = []
    let finishFirstIndex
    const firstIndex = new Promise(resolve => { finishFirstIndex = resolve })
    const otherReads=[]
    await page.exposeBinding('__worldRootsCall', async (_src, op, {root,directory}) => {
      if (op==='other-files') {
        otherReads.push([root,directory]);const project='E:/pb'
        if(directory) return {entries:['nested.txt',...Array.from({length:205},(_,i)=>`note-${i}.txt`)].map(name=>({name,type:'file',path:directory+'/'+name}))}
        return {entries:[{name:'docs',type:'directory',path:project+'/docs'},
          ...[project,root].map((base,i)=>({name:'config.ini',type:'file',path:base+'/config.ini',note:i?'工作空间':'工程目录'})),
          {name:'w_main.srw',type:'file',path:root+'/w_main.srw'}]}
      }
      if (op === 'objects') {
        indexReads.push(root)
        if (indexReads.length === 1) await firstIndex
        return { libraries: root === PBT_ROOT ? [['tj.pbl', ['W_HOME.srw', 'w_home.srs', 'w_home2.sru']],
          ['utils.pbl', ['w_home.srs', 'n_fp.sru', 'FP_CaptuteImage.srf']]] : [['tj.exe.pbd', [['w_home.srf', 'w_home.fun'], ['w_home.srw', 'w_home.win'], ['n_fp.sru', 'n_fp.udo']]]], skipped: [] }
      }
      const p = projects.find(p => p.root === root)
      return {...scan, projects, currentProject: p && {...p, sourceGitRoot: p.root === PBT_ROOT ? 'E:/pb/src' : '', libraryNames: p.kind === 'exe' ? ['tj.exe.pbd','z_last.pbd','a_core.pbd'] : ['utils.pbl','tj.pbl']}}
    })
    await page.exposeBinding('__worldWorkspaceList', async (_source, payload) => workspaceList(payload))
    await page.exposeBinding('__worldPbdCall', async (_source, operation, payload) => {
      if (operation === 'application') return { ok: true, value: { library: payload.root === EXE_ROOT ? 'tj.exe.pbd' : 'tj.pbl', name: 'startup.sra' } }
      opened.push(payload?.path)
      const target = String(payload?.path || '').toLowerCase()
      if (!target.endsWith('.pbt') && !target.endsWith('.exe')) {
        return { ok: false, error: { code: 'pbnpm-pbd/project', message: '所选文件不是 PBT 或 EXE' } }
      }
      if (target.startsWith('/workspace/src/')) {
        const name = payload.path.split('/').at(-1), root = `${payload.path}.workspace`
        if (!projects.some(p => p.root === root)) projects.push({ id: payload.path, plugin: 'pbnpm-pbd', kind: target.endsWith('.exe') ? 'exe' : 'pbt', name, root, pbtPath: payload.path, pbVersion: 90, libraries: 1 })
        return { ok: true, value: { path: root } }
      }
      const root = target.endsWith('.exe') ? EXE_ROOT : PBT_ROOT
      return { ok: true, value: { path: root, pbtPath: payload.path, pbVersion: 90, libraries: [] } }
    })
    // A real loopback response gives Chromium the correct address space for optional LAN WebSocket checks.
    server = createServer((_req, res) => {
      res.setHeader('content-type', 'text/html; charset=utf-8')
      res.end('<!doctype html><html style="--dsh-windows-titlebar-height:40px"><head><style>body{margin:0}#root{height:100vh;width:100vw}.app-frame{position:relative;height:100%}#host-ui{position:absolute;inset:40px 0 0}</style></head><body><div id="root"><div class="app-frame"><main id="host-ui"></main><div id="overlay-root" data-shell-overlay></div></div></div></body></html>')
    })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    await page.goto(`http://127.0.0.1:${server.address().port}/world-roots-fixture`)
    const themeCss = await readFile(join(process.env.WORLD_DSH_SOURCE || 'E:/deepseek-harness',
      'packages/client/ui-theme/src/styles/design-platform.css'), 'utf8')
    await page.addStyleTag({ content: themeCss })
    if (process.env.WORLD_PACKAGES_INSTALLED) {
      await page.evaluate(()=>{window.__worldBuiltModules=new Map();window.__ModuleLoader__={load:def=>window.__worldBuiltModules.set(def.id,def)}})
      for (const name of ['dsh-world','dsh-world-vscode-pb']) await page.addScriptTag({content:await readFile(join(process.env.WORLD_PACKAGES_INSTALLED,name,'client.js'),'utf8')})
    }
    await page.addScriptTag({ content: bundleText })

    // VSCode 是可选应用：先从开始菜单装上，再打开窗口
    await page.locator('.world-start-button').click()
    const card = page.locator('[data-world-app-card="vscode"]')
    await card.waitFor()
    const install = card.locator('.world-app-install')
    if (await install.count()) await install.first().click()
    const open = card.locator('.world-app-open')
    await open.waitFor()
    await open.first().click()
    await page.locator('.world-vscode-window').waitFor()
    // 侧栏默认是资源管理器、默认展开；只有上一次的状态把它收起了才需要展开
    if (!(await page.locator('.world-vscode-sidebar').count())) {
      await page.getByRole('button', { name: '展开侧栏' }).click()
    }
    await page.waitForSelector('.world-vscode-explorer-list')

    const fileNames = () => page.locator('.world-vscode-file-name').allTextContents()

    assert.equal(await page.getByRole('button', {name:'运行', exact:true}).count(), 0)
    assert.equal(await page.locator('.world-vscode-window').evaluate(el => el.dispatchEvent(new KeyboardEvent('keydown', {key:'F5',bubbles:true,cancelable:true}))), true)
    // 1. 侧栏的「插件位置」：IMA 与两个 PowerBuilder 工程都在
    const roots = page.locator('.world-vscode-roots').filter({has:page.getByRole('button',{name:'新增 PB 工程',exact:true})})
    await roots.waitFor()
    assert.equal(await roots.locator('.world-vscode-roots-head').textContent(), '插件位置')
    const entries = await roots.locator('.world-vscode-root-entry .world-vscode-file-name').allTextContents()
    assert.deepEqual(entries, ['IMA', 'tj.pbt', 'tj.exe'])
    assert.match(await roots.locator('.world-vscode-root-entry').nth(1).textContent(), /26库/u)
    const version = (list, name) => list.getByRole('button', { name: new RegExp('^' + name.replace('.', '\\.') + ' 的 PB 版本：') })
    const versionMenu = list => list.getByRole('menu', { name: /的 PB 版本$/ })
    const pbtVersion = version(roots, 'tj.pbt')
    assert.equal(await roots.locator('[aria-haspopup="menu"]').count(), 2)
    assert.match(await pbtVersion.textContent(), /PB 9.0/)
    const initialRoot = await page.locator('.world-vscode-status-root').getAttribute('title')
    const row = roots.locator('.world-vscode-project-location').first(), rowHeight = (await row.boundingBox()).height
    assert.equal(rowHeight, (await roots.locator('.world-vscode-root-entry').first().boundingBox()).height)
    await pbtVersion.click()
    const sidebarMenu = versionMenu(roots)
    await sidebarMenu.getByRole('menuitemradio', {name:'PB 9.0', checked:true}).waitFor()
    assert.equal((await row.boundingBox()).height, rowHeight)
    const shot = async theme => {
      const dir = process.env.WORLD_VERSION_SCREENSHOTS
      if (!dir) return
      const list = await roots.boundingBox(), pop = await sidebarMenu.boundingBox()
      const x = Math.max(0, Math.floor(Math.min(list.x,pop.x)-8)), y = Math.max(0, Math.floor(Math.min(list.y,pop.y)-8))
      await page.screenshot({path:join(dir, `pb-version-${theme}.png`), clip:{x,y,
        width:Math.ceil(Math.max(list.x+list.width,pop.x+pop.width)-x+8), height:Math.ceil(Math.max(list.y+list.height,pop.y+pop.height)-y+8)}})
    }
    const light = await sidebarMenu.evaluate(el => getComputedStyle(el).backgroundColor)
    await shot('light')
    await page.evaluate(() => document.body.setAttribute('data-ds-dark-theme', ''))
    await page.waitForFunction(() => document.body.dataset.worldTheme === 'dark')
    assert.notEqual(await sidebarMenu.evaluate(el => getComputedStyle(el).backgroundColor), light)
    await shot('dark')
    await page.evaluate(() => document.body.removeAttribute('data-ds-dark-theme'))
    await page.keyboard.press('Escape'); await sidebarMenu.waitFor({state:'hidden'})
    assert.ok(await pbtVersion.evaluate(el => el === document.activeElement))
    await pbtVersion.press('ArrowDown'); await sidebarMenu.waitFor(); await page.keyboard.press('ArrowUp'); await page.keyboard.press('Enter')
    await roots.getByRole('button',{name:'tj.pbt 的 PB 版本：PB 8.0',disabled:false}).waitFor()
    assert.equal(await page.locator('.world-vscode-status-root').getAttribute('title'), initialRoot)
    assert.deepEqual(versionWrites, [['pbnpm', {path:'E:/pb/tj.pbt', pbVersion:80}]])

    // 2. 树里的 .exe 是工程入口，不是普通二进制文件
    const treeExe = page.locator('.world-vscode-file.is-project')
    assert.equal(await treeExe.count(), 1)
    assert.equal(await treeExe.locator('.world-vscode-file-icon.is-pb').count(), 1)

    // 3. 点 IMA：根切到云端工作区，树里换成知识库/笔记
    await roots.locator('.world-vscode-root-entry').first().click()
    await page.waitForFunction(root => (document.querySelector('.world-vscode-status-root')?.title || '').includes(root), IMA)
    await page.waitForFunction(() => [...document.querySelectorAll('.world-vscode-file-name')].some(node => node.textContent === 'notes'))
    assert.ok((await fileNames()).includes('knowledge-bases'))
    // 当前所在的位置高亮出来，避免「到底打开了哪个」要靠记忆
    assert.equal(await roots.locator('.world-vscode-root-entry.is-current').count(), 1)

    // 4. 打开文件夹对话框里也有同一份快捷入口，点一行就切过去
    await page.locator('.world-vscode-sidebar-act[title="打开文件夹"]').click()
    const picker = page.locator('.world-vscode-picker')
    await picker.waitFor()
    assert.equal(await picker.locator('.world-vscode-picker-root').count(), 3)
    assert.match(await version(picker, 'tj.pbt').textContent(), /PB 8.0/)
    const exeVersion = version(picker, 'tj.exe')
    const pickerRow = picker.locator('.world-vscode-project-location').last(), pickerHeight = (await pickerRow.boundingBox()).height
    await exeVersion.click(); assert.equal((await pickerRow.boundingBox()).height, pickerHeight)
    assert.equal(pickerHeight, (await picker.locator('.world-vscode-picker-root').first().boundingBox()).height)
    await page.keyboard.press('Escape'); await versionMenu(picker).waitFor({state:'hidden'}); assert.ok(await picker.isVisible())
    await exeVersion.click(); await picker.locator('.world-vscode-picker-title').click(); await versionMenu(picker).waitFor({state:'hidden'})
    await exeVersion.click(); await versionMenu(picker).getByRole('menuitemradio',{name:'PB 10.5',exact:true}).click()
    await picker.getByRole('alert').filter({hasText:'测试：无法保存'}).waitFor()
    assert.match(await exeVersion.textContent(), /PB 9.0/, '保存失败后仍显示已登记版本')
    await exeVersion.click(); await versionMenu(picker).getByRole('menuitemradio',{name:'PB 12.5',exact:true}).click()
    await picker.getByRole('button',{name:'tj.exe 的 PB 版本：PB 12.5',disabled:false}).waitFor()
    assert.equal(await picker.getByRole('alert').count(), 0)
    assert.match(await version(roots, 'tj.exe').textContent(), /PB 12.5/)
    assert.deepEqual(versionWrites.slice(1), [105,125].map(pbVersion => ['pbnpm-pbd',{path:'E:/pb/tj.exe', pbVersion}]))
    assert.ok((await page.locator('.world-vscode-status-root').getAttribute('title')).includes(IMA))
    console.log(`World PB version menus: both themes, keyboard, dismissal, both owners, failed save/retry and unchanged root passed. Row heights: sidebar ${rowHeight}px, picker ${pickerHeight}px.`)
    if (process.env.WORLD_VERSION_MENU_ONLY) { assert.deepEqual(errors, []); return }
    await picker.locator('.world-vscode-picker-root').filter({ hasText: 'tj.pbt' }).click()
    await page.waitForFunction(root => (document.querySelector('.world-vscode-status-root')?.title || '').includes(root), PBT_ROOT)
    await page.waitForFunction(() => [...document.querySelectorAll('.world-vscode-file-name')].some(node => node.textContent === 'tj.pbl'))
    assert.deepEqual(opened, [], '选择已登记的工程不该再走一次解析')

    const btn = name => page.getByRole('button', {name, exact: true})
    const app = btn('应用程序 · startup.sra')
    const tree = page.locator('.world-vscode-explorer-list')
    await page.evaluate(() => {
      const saved = new Map()
      window.__worldSourceSave = async ({path, source, version}) => {
        const prev = saved.get(path)?.version || 'v1'
        if (prev !== version || window.rejectNextSave) {
          window.rejectNextSave = false; return {ok:false,error:{message:'SRA version conflict'}}
        }
        const value = {path, source, version:`v${Number(prev.slice(1)) + 1}`,eol:'LF',encoding:'UTF-8'}
        saved.set(path, value); return {ok:true,value}
      }
      const sets=['uo_json','string','int','uint','long','ulong','longlong','double','decimal','real','boolean','blob'].map(t=>
        `function boolean Set(readonly string key, ${t} items[]) system library "PbIdea.dll" alias for "Set"`)
      sets.push('function boolean Set(readonly string key, any val) system library "PbIdea.dll" alias for "Set" //json节点',
        'function boolean Set(readonly string key, any val, int SetType) system library "PbIdea.dll" alias for "Set" //json节点')
      window.__worldSourceOpen = async ({path}) => ({ok:true,value:saved.get(path) || {path, source: path.endsWith('.sra')
      ? 'global type startup from application\nstring appname = "startup"\nend type\nglobal variables\nstring gs_app\n// second declaration\nlong gl_count\nend variables\ntype prototypes\nfunction long AppTick() library "clock.dll"\nsubroutine AppReset() library "clock.dll"\nend prototypes\nevent open;\nopen(w_home)\n' + (path.includes('tj.exe.pbd/') ? '// W_HOME.WIN\n// w_home.srf\nn_fp fp\nfp.FP_CaptuteImage()\nfp.DriverCall()\nfp.DeclaredOnly()\nfp.AddAppPathToEnv(true)\n' : '') + 'end event'
      : path.endsWith('n_fp.sru') ? 'global type n_fp from nonvisualobject\nend type\ntype prototypes\nfunction long first_external() library "fp.dll"\nfunction long DriverCall() library "fp.dll"\n//将当前目录添加到PATH环境变量中去\\\n//省略号，表示可选的其他目录，字符型 \\\nsubroutine AddAppPathToEnv(boolean addSubPath, ...) system library "PbIdea.dll" alias for "AddAppPathToEnv"\n'+sets.join('\\\n')+'\nend prototypes\nforward prototypes\npublic function long DeclaredOnly()\npublic function long fp_captuteimage()\nend prototypes\npublic function long first_script();return 0\nend function\npublic function long fp_captuteimage();return 1\nend function'
      : path.endsWith('.sru') ? 'global type u_service from nonvisualobject\nend type'
      : path.endsWith('.srw') ? 'global type w from window\nend type\nglobal variables\ninteger gi_window\nend variables\ntype prototypes\nglobal function long WindowGlobal() library "clock.dll"\nfunction long WindowTick() library "clock.dll"\nend prototypes' : '', version:'v1',eol:'LF',encoding:'UTF-8',readOnly:path.includes('tj.exe.pbd/')}}) })
    const checkApp = async lib => {
      await app.waitFor()
      assert.equal(await tree.locator('.world-vscode-file').first().getAttribute('aria-label'), '应用程序 · startup.sra')
      const expected = lib.startsWith(EXE_ROOT) ? ['tj.exe.pbd','z_last.pbd','a_core.pbd'] : ['utils.pbl','tj.pbl']
      assert.deepEqual((await fileNames()).filter(name => /\.pb[ld]$/i.test(name)), expected)
      await app.click()
      const panes = page.locator('.world-srw-panes')
      await panes.locator('[data-srw-view="script"]').getByText('open(w_home)', {exact:true}).waitFor()
      assert.equal(await panes.getByText('Layout', {exact:true}).count(), 0)
      assert.equal(await panes.locator('[data-srw-view="properties"] input[aria-label="AutoInstantiate"]').count(), 0)
      assert.equal(await page.evaluate(() => window.__worldTesting.calls.filter(c => c.method === 'world-vscode-source/open').at(-1).payload.path), `${lib}/startup.sra`)
    }
    await checkApp(PBT_ROOT + '/tj.pbl')
    if (process.env.WORLD_FILE_CATEGORIES_ONLY) {
      finishFirstIndex()
      const { checkFileCategories } = await import('./file-categories-browser.mjs')
      await checkFileCategories(page, roots, PBT_ROOT + '/tj.pbl/startup.sra')
      assert.deepEqual(errors, []); return
    }
    if (process.env.WORLD_PROJECT_EDITOR_CHECK) {
      finishFirstIndex()
      const {checkProjectEditor} = await import('./project-editor-regression.mjs')
      await checkProjectEditor(page, PBT_ROOT)
      await btn('资源管理器').click(); await roots.locator('.world-vscode-root-entry.is-exe').click(); await checkApp(EXE_ROOT+'/tj.exe.pbd')
      assert.deepEqual(errors, []); return
    }
    if(process.env.WORLD_DESIGN_TAB_PATHS_ONLY){
      const parent=label=>page.locator('[data-parent-tab]').filter({has:page.getByText(`${label} · 设计`,{exact:true})})
      for(const [root,library] of [[PBT_ROOT,'tj.pbl'],[EXE_ROOT,'tj.exe.pbd']]){
        if(root===EXE_ROOT){await roots.locator('.world-vscode-root-entry.is-exe').click();await checkApp(root+'/'+library)}
        const appTab=parent('startup.sra');await appTab.dblclick()
        await checkDesignTabPath(page,appTab,root,library+'/startup.sra')
        await checkDesignTabPath(page,page.locator('.world-srw-pane-tabs:visible [data-tab-id$=":script"]'),root,library+'/startup.sra')
        await tree.getByRole('button',{name:library,exact:true}).click();await tree.getByRole('button',{name:'窗口',exact:true}).click();await tree.getByRole('button',{name:'w_order.srw',exact:true}).dblclick()
        await parent('w_order.srw').waitFor()
        await checkDesignTabPath(page,page.locator('.world-srw-pane-tabs:visible [data-tab-id$=":layout"]'),root,library+'/w_order.srw')
        await checkDesignTabPath(page,appTab,root,library+'/startup.sra');assert.match(await parent('w_order.srw').getAttribute('class'),/ active/)
      }
      console.log('PB design tabs: PBL/PBD parent, Script and Layout tooltip + full and workspace-relative clipboard strings passed; inactive owner stayed inactive.')
      assert.deepEqual(errors,[]);return
    }
    if (process.env.WORLD_OTHER_FILES_ONLY) {
      for(const root of [PBT_ROOT,EXE_ROOT]) {
        if(root===EXE_ROOT) await roots.locator('.world-vscode-root-entry.is-exe').click()
        const other=tree.getByRole('button',{name:'其他文件',exact:true}),nested=tree.getByRole('button',{name:'nested.txt',exact:true})
        await other.waitFor();assert.equal(await other.getAttribute('aria-expanded'),'false');assert.ok(!otherReads.some(([r])=>r===root))
        assert.equal(await tree.getByRole('button',{name:'w_main.srw',exact:true}).count(),0)
        await other.click();await tree.getByRole('button',{name:'docs',exact:true}).waitFor();assert.deepEqual(otherReads.filter(([r])=>r===root),[[root,'']]);assert.equal(await nested.count(),0)
        for(const [base,label] of [['E:/pb','工程目录'],[root,'工作空间']]) {
          const same=tree.getByRole('button',{name:'config.ini',exact:true}).filter({hasText:label});await same.click()
          await page.waitForFunction(([root,path])=>window.__worldTesting.calls.some(c=>c.method==='world-vscode-source/open' && c.payload.path===path && c.payload.root===root),[base,base+'/config.ini'])
        }
        await tree.getByRole('button',{name:'docs',exact:true}).click();await nested.click()
        await page.waitForFunction(()=>window.__worldTesting.calls.some(c=>c.method==='world-vscode-source/open' && c.payload.path==='E:/pb/docs/nested.txt' && c.payload.root==='E:/pb'))
        const last=tree.getByRole('button',{name:'note-204.txt',exact:true});assert.equal(await last.count(),0)
        await tree.getByRole('button',{name:'显示更多（200 / 206）'}).click();await last.waitFor()
        assert.deepEqual(otherReads.filter(([r])=>r===root),[[root,''],[root,'E:/pb/docs']])
        await other.click();const reload=page.getByRole('button',{name:'刷新目录',exact:true});await reload.click();assert.equal(await nested.count(),0);assert.equal(otherReads.filter(([r])=>r===root).length,2)
        await other.click();await tree.getByRole('button',{name:'docs',exact:true}).waitFor();assert.equal(otherReads.filter(([r])=>r===root).length,3)
        if(process.env.WORLD_OTHER_SHOT && root===EXE_ROOT) await tree.screenshot({path:process.env.WORLD_OTHER_SHOT})
      }
      assert.deepEqual(errors,[]);console.log('Other files: both PBT and EXE; no reads while collapsed, duplicate names keep distinct roots, lazy nested listing & refresh passed.');return
    }
    if (process.env.WORLD_PACKAGE_MENU_ONLY) { await checkPackages(page,{roots,projects,pbt:PBT_ROOT,exe:EXE_ROOT,opened}); assert.deepEqual(errors,[]); return }
    await page.waitForFunction(() => window.__worldTesting.calls.some(c => c.method === 'world-vscode-git/status' && c.payload.root === 'E:/pb/src'))
    assert.ok((await page.locator('.world-vscode-status-root').getAttribute('title')).includes(PBT_ROOT), 'SCM binding does not switch the open project')

    // Register from the host filesystem, not a browser upload. Keep the open editor and root.
    const add = roots.getByRole('button', {name:'新增 PB 工程'}), registration = page.getByRole('dialog', {name:'新增 PB 工程'})
    const pathBox = registration.getByLabel('工程或文件夹路径'), submit = registration.getByRole('button', {name:'登记',exact:true})
    const heading = await roots.locator('.world-vscode-roots-head').boundingBox(), button = await add.boundingBox()
    assert.ok(button.x > heading.x + heading.width / 2 && button.y >= heading.y && button.y + button.height <= heading.y + heading.height)
    if (process.env.WORLD_REGISTER_SHOT) await roots.screenshot({path:process.env.WORLD_REGISTER_SHOT})
    await add.click()
    await pathBox.fill('/workspace'); await pathBox.press('Enter')
    await registration.getByRole('button', {name:'src',exact:true}).click()
    const files = registration.locator('.world-vscode-picker-row'); await files.first().waitFor()
    assert.deepEqual(await files.allTextContents(), ['Sales.PBT', 'Sales.EXE'])
    assert.equal(await submit.isDisabled(), true)
    await files.first().click(); assert.equal(await pathBox.inputValue(), '/workspace/src/Sales.PBT')
    // Unmodified RC5 directory flow, no workspace.directory.browser factory and no PB footer provider.
    await mountWorkspacePickerFixture(page, {rc5:true})
    const rc5Browse = registration.getByRole('button', { name:'浏览工程文件' }), rc5Dialog = page.getByRole('dialog',{name:'选择工作区目录',exact:true})
    await rc5Browse.click(); await rc5Dialog.getByRole('button', {name:'显示隐藏文件'}).waitFor()
    assert.equal(await rc5Dialog.getByRole('button', {name:'PB 工程…'}).count(),0)
    if (process.env.WORLD_RC5_DIRECTORY_SHOT) await rc5Dialog.screenshot({path:process.env.WORLD_RC5_DIRECTORY_SHOT})
    await rc5Dialog.getByRole('button',{name:'取消'}).click(); assert.equal(await pathBox.inputValue(),'/workspace/src/Sales.PBT')
    await rc5Browse.click(); await rc5Dialog.getByRole('button',{name:'打开',exact:true}).click()
    await page.waitForFunction(()=>document.querySelector('.world-vscode-picker-input')?.value==='/workspace/src')
    await files.filter({hasText:'Sales.EXE'}).click(); assert.equal(await pathBox.inputValue(),'/workspace/src/Sales.EXE')
    assert.deepEqual(opened,[])
    console.log('RC5 stock directory dialog: cancel preserves draft; folder selection lists PBT/EXE without a PB provider.')
    await page.evaluate(()=>{ window.__rc5Selections = [null,'/workspace/src']; window.__rc5ChooseDir = async () => window.__rc5Selections.shift(); window.__installRc5Native() })
    await rc5Browse.click(); await page.waitForFunction(()=>!document.querySelector('[data-world-directory-flow]'))
    assert.equal(await pathBox.inputValue(),'/workspace/src/Sales.EXE')
    await rc5Browse.click(); await page.waitForFunction(()=>document.querySelector('.world-vscode-picker-input')?.value==='/workspace/src')
    assert.equal(await page.evaluate(()=>window.__rc5Selections.length),0)
    await page.evaluate(()=>window.__worldTesting.setDirectoryEntry(null))
    await files.first().click()
    if (await mountWorkspacePickerFixture(page)) {
      const native = registration.getByRole('button', {name:'浏览工程文件'}), nativeDialog = page.getByRole('dialog', {name:'选择工作区目录', exact:true})
      await native.click(); await nativeDialog.getByRole('button', {name:'PB 工程…'}).waitFor()
      const hiddenBox = await nativeDialog.getByRole('button', {name:'显示隐藏文件'}).boundingBox(), pbButton = nativeDialog.getByRole('button', {name:'PB 工程…'}), pbBox = await pbButton.boundingBox()
      assert.ok(pbBox.x >= hiddenBox.x + hiddenBox.width && Math.abs((pbBox.y+pbBox.height/2)-(hiddenBox.y+hiddenBox.height/2))<1)
      console.log(`Native directory footer: PB button follows Show hidden by ${Math.round(pbBox.x-hiddenBox.x-hiddenBox.width)}px`)
      if (process.env.WORLD_DIRECTORY_SHOT) await nativeDialog.screenshot({path:process.env.WORLD_DIRECTORY_SHOT})
      await pbButton.click(); const pbDialog = page.getByRole('dialog', {name:'打开 PB 工程',exact:true})
      await pbDialog.getByRole('combobox', {name:'工程类型'}).selectOption('pbnpm-pbd')
      await pbDialog.getByRole('combobox', {name:'选择工程文件'}).selectOption('/workspace/src/Sales.EXE')
      await page.keyboard.press('Escape'); await pbDialog.waitFor({state:'hidden'})
      await nativeDialog.getByRole('button', {name:'取消'}).click(); assert.equal(await pathBox.inputValue(), '/workspace/src/Sales.PBT')
      assert.deepEqual(opened, [], 'cancelling through both native layers never registers a project')
      await native.click(); await nativeDialog.getByRole('button', {name:'打开',exact:true}).click()
      await registration.getByRole('button', {name:'Sales.EXE',exact:true}).waitFor()
      assert.equal(await pathBox.inputValue(), '/workspace/src')
      await native.click(); await pbButton.click(); await pbDialog.getByRole('combobox', {name:'选择工程文件'}).selectOption('/workspace/src/Sales.PBT')
      await pbDialog.getByRole('button', {name:'打开 PBT',exact:true}).click()
    } else {
      // RC5 has no workspace.directory.browser factory; register the selected PBT through World's dialog.
      await submit.click()
    }
    await registration.waitFor({state:'hidden'}); await roots.locator('.world-vscode-root-entry').filter({hasText:'Sales.PBT'}).waitFor()
    assert.deepEqual(opened, ['/workspace/src/Sales.PBT'], 'the extension already registered the project; World does not reopen it')
    await add.click(); await registration.getByRole('button', {name:'tj.pbl',exact:true}).waitFor()
    await pathBox.fill('/workspace/src/docs.zip'); assert.equal(await submit.isDisabled(), true)
    await pathBox.fill('/workspace/src/Sales.EXE'); await submit.click()
    await roots.locator('.world-vscode-root-entry').filter({hasText:'Sales.EXE'}).waitFor()
    assert.ok((await page.locator('.world-vscode-status-root').getAttribute('title')).includes(PBT_ROOT))
    await page.locator('[data-srw-view="script"]').getByText('open(w_home)', {exact:true}).waitFor()
    assert.deepEqual(opened, ['/workspace/src/Sales.PBT','/workspace/src/Sales.EXE'])
    console.log(`Register PB project: ${button.width}×${button.height}px, right inset ${heading.x + heading.width - button.x - button.width}px; cancel, filter, PBT/EXE registration and editor retention passed.`)
    // Registration uses the live providers, never leftover projects from disabled plugins.
    verifyRegistration = true
    const versionSelect = registration.getByRole('combobox', {name:'PBVM 版本'})
    for (const [plugins, name, version, winner] of [
      [[], 'Sales.PBT', '', null],
      [['pbnpm'], 'Sales.PBT', '90', 'pbnpm'],
      [['pbnpm-pbd'], 'Sales.PBT', '', 'pbnpm-pbd'],
      [['pbnpm-pbd'], 'Sales.EXE', '105', 'pbnpm-pbd'],
      [['pbnpm','pbnpm-pbd'], 'Sales.PBT', '125', 'pbnpm'],
      [['pbnpm','pbnpm-pbd'], 'Sales.EXE', '80', 'pbnpm-pbd'],
    ]) {
      enabled = plugins
      await add.click(); await registration.getByRole('button',{name:'tj.pbl',exact:true}).waitFor()
      await pathBox.fill('/workspace/src'); await pathBox.press('Enter')
      await files.filter({hasText:'Sales.PBT'}).waitFor()
      const pbtOnly = plugins.length === 1 && plugins[0] === 'pbnpm'
      assert.deepEqual(await files.allTextContents(), pbtOnly ? ['Sales.PBT'] : ['Sales.PBT','Sales.EXE'])
      if (pbtOnly) {
        await pathBox.fill('/workspace/src/MANUAL.ExE'); assert.equal(await submit.isDisabled(),true)
        await pathBox.press('Enter'); await registration.getByText('当前只有 pbnpm；登记 .exe 需要 pbnpm-pbd。').waitFor()
        assert.deepEqual(registrations,[])
      }
      await registration.getByRole('button',{name,exact:true}).click()
      if (!winner) {
        assert.equal(await submit.isDisabled(),true); assert.equal(await versionSelect.isDisabled(),true)
        await registration.getByRole('button',{name:'取消'}).click(); continue
      }
      if (version) await versionSelect.selectOption(version)
      else assert.equal(await versionSelect.inputValue(),'')
      if (process.env.WORLD_REGISTER_VERSION_SHOT && version === '125') await registration.screenshot({path:process.env.WORLD_REGISTER_VERSION_SHOT})
      await submit.click(); await page.waitForFunction(()=>!document.querySelector('.world-vscode-status-msg[title^="正在打开"]'))
      assert.deepEqual(registrations.pop(), [winner, {path:`/workspace/src/${name}`, ...(version ? {pbVersion:Number(version)} : {})}]); assert.deepEqual(registrations,[])
    }
    verifyRegistration = false
    console.log('Registration: provider matrix, extension filtering, pasted path, PBVM selection and saved/default omission passed.')
    const scriptPoint = async (word, row = 'open(w_home)') => {
      const line = page.locator('[data-srw-view=script]:visible .cm-line').filter({ hasText: row }).first()
      return line.evaluate((node, word) => {
        const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
        let text
        while ((text = walker.nextNode())) {
          const i = text.data.indexOf(word); if (i < 0) continue
          const r = document.createRange(); r.setStart(text, i); r.setEnd(text, i + 1)
          const box = r.getBoundingClientRect(); return [box.x + box.width / 2, box.y + box.height / 2]
        }
      }, word)
    }
    const rightClickScript = async (...args) => page.mouse.click(...await scriptPoint(...args), {button:'right'})
    const checkMember = async (target) => {
      const reads = () => page.evaluate(() => window.__worldTesting.calls.filter(c => c.method === 'world-vscode-source/open').length)
      const call = 'fp.AddAppPathToEnv(true)', tip = page.getByRole('tooltip').filter({hasText:'PbIdea.dll'})
      const hover = async () => page.mouse.move(...await scriptPoint('AddAppPathToEnv', call))
      const cold = await reads(), tabCount = await page.locator('[data-parent-tab]').count()
      await hover(); await page.waitForTimeout(900)
      assert.equal(await tip.count(),0); assert.equal(await reads(),cold, 'no target RPC on a passing pointer')
      await page.mouse.move(0,0); await page.waitForTimeout(1200)
      assert.equal(await reads(),cold, 'leave cancels the dwell timer')
      if (!target.includes('.pbd/')) {
        // Simulate a slow export finishing AFTER the pointer has left the Script.
        await page.evaluate(() => {
          const open = window.__worldSourceOpen
          window.__worldSourceOpen = async payload => {
            if (payload.path.endsWith('n_fp.sru')) {
              window.__worldSourceOpen = open
              await new Promise(resolve => {window.releaseHover = resolve})
            }
            return open(payload)
          }
        })
        await hover(); await page.waitForFunction(() => typeof window.releaseHover === 'function')
        await page.mouse.move(0,0); await page.evaluate(() => window.releaseHover()); await page.waitForTimeout(100)
        assert.equal(await tip.count(),0,'a late response must not reopen a dismissed hint')
      }
      const started = Date.now(); await hover(); await tip.waitFor({timeout:8000})
      assert.ok(Date.now()-started >= 1980)
      assert.equal(await tip.textContent(), '//将当前目录添加到PATH环境变量中去\\\n//省略号，表示可选的其他目录，字符型 \\\nsubroutine AddAppPathToEnv(boolean addSubPath, ...) system library "PbIdea.dll" alias for "AddAppPathToEnv"')
      assert.equal(await reads(),cold+1); assert.equal(await page.locator('[data-parent-tab]').count(),tabCount)
      await page.mouse.move(0,0); await tip.waitFor({state:'hidden'})
      if (!target.includes('.pbd/')) {
        const body=page.locator('[data-srw-view=script]:visible .cm-content'), original=await body.innerText()
        await body.fill('n_fp options\noptions'); await body.press('Control+End'); await page.keyboard.type('.')
        const list=page.locator('.world-srw-suggestions:visible')
        await list.getByText('Set',{exact:true}).waitFor(); assert.equal(await list.getByText('Set',{exact:true}).count(),1)
        await list.getByText('14 个重载',{exact:true}).waitFor()
        if (process.env.WORLD_CALLABLE_LIST_SHOT) await page.screenshot({path:process.env.WORLD_CALLABLE_LIST_SHOT})
        await page.keyboard.type('Se')
        await list.getByText('Set',{exact:true}).click()
        assert.match(await body.innerText(),/options\.Set$/)
        const sig=page.locator('.world-srw-signature[role=tooltip]')
        await page.keyboard.type('('); await sig.waitFor({timeout:1500}) // not the 2s hover timer
        await sig.getByText('14 个候选 · 1/14').waitFor(); await sig.getByText('第 1 个参数：readonly string key').waitFor()
        await sig.getByRole('button',{name:'下一个重载'}).click()
        await page.keyboard.type('"items,more"'); await sig.getByText('14 个候选 · 2/14').waitFor()
        await page.keyboard.type(', '); await sig.getByText(/^第 2 个参数：string/).waitFor()
        await page.keyboard.type('options.first_script('); await sig.getByText('无参数',{exact:true}).waitFor()
        await page.keyboard.type(')'); await sig.getByText(/^第 2 个参数/).waitFor()
        await page.keyboard.type(', '); await sig.getByText('第 3 个参数：int SetType').waitFor()
        if (process.env.WORLD_SIGNATURE_SHOT) await page.screenshot({path:process.env.WORLD_SIGNATURE_SHOT})
        await page.keyboard.type('1)'); await sig.waitFor({state:'hidden'})
        await body.fill('n_fp options\noptions.set'); await body.press('Control+End'); await page.keyboard.type('(""'); await sig.waitFor()
        await body.press('Escape'); await sig.waitFor({state:'hidden'}); await page.keyboard.type(','); await sig.getByText(/^第 2 个参数/).waitFor()
        const caret=()=>body.evaluate(el=>{
          const sel=el.ownerDocument.getSelection(), r=el.ownerDocument.createRange()
          r.selectNodeContents(el); r.setEnd(sel.focusNode,sel.focusOffset); return [r.toString().length,sel.isCollapsed,el===document.activeElement]
        })
        const beforeArrows=await caret()
        await body.press('ArrowDown'); await sig.getByText('14 个候选 · 2/14').waitFor()
        await sig.getByText(/^第 2 个参数：string/).waitFor()
        await body.press('ArrowUp'); await sig.getByText('14 个候选 · 1/14').waitFor()
        await body.press('ArrowUp'); assert.deepEqual(await caret(),beforeArrows,'paging, including at a boundary, keeps the caret and focus')
        if (process.env.WORLD_COMMA_SHOT) await page.screenshot({path:process.env.WORLD_COMMA_SHOT})
        await body.press('Escape'); await sig.waitFor({state:'hidden'}); await page.keyboard.type('"text,')
        assert.equal(await sig.count(),0,'a comma inside a string must not reopen the hint')
        await page.keyboard.type('more",'); await sig.getByText('第 3 个参数：int SetType').waitFor()
        await page.keyboard.type('1)'); await sig.waitFor({state:'hidden'})
        const closedCaret=await caret(); await body.press('ArrowUp'); assert.notDeepEqual(await caret(),closedCaret,'ordinary cursor movement resumes after closing')
        // The key confirms the overload *on screen*, not a local-variable completion.
        await body.fill('n_fp options\noptions.set'); await body.press('Control+End'); await page.keyboard.type('('); await sig.waitFor()
        for (let i=1;i<14;i++) await body.press('ArrowDown')
        await sig.getByText('14 个候选 · 14/14').waitFor(); await body.press('Enter'); await sig.waitFor({state:'hidden'})
        assert.equal(await body.innerText(),'n_fp options\noptions.set(key, val, SetType)')
        if (process.env.WORLD_OVERLOAD_ACCEPT_SHOT) await page.screenshot({path:process.env.WORLD_OVERLOAD_ACCEPT_SHOT})
        await body.press('Control+z'); assert.equal(await body.innerText(),'n_fp options\noptions.set(')
        await body.fill('n_fp options\noptions.Set("")'); await body.press('Control+End'); await body.press('ArrowLeft')
        await page.keyboard.type(', '); await sig.waitFor(); await body.press('ArrowDown'); await body.press('Enter')
        assert.equal(await body.innerText(),'n_fp options\noptions.Set("", items)') // reuse existing close and keep the literal
        await body.press('Enter'); assert.equal(await body.locator('.cm-line').count(),3,'Enter outside a signature remains newline')
        assert.equal(await reads(),cold+1,'parameter hints share the same receiver index as completion')
        await body.fill('n_fp options\nlong ids[]\noptions.Set("k", ids)\noptions.Set("k", mystery)\noptions.Set("k", mystery, 1)')
        const point = async row => { await page.mouse.move(0,0); await page.mouse.move(...await scriptPoint('Set',row)) }
        await point('"k", ids'); await tip.waitFor(); assert.match(await tip.textContent(),/long items\[\]/); assert.equal(await tip.getByRole('button').count(),0)
        await point('mystery)'); await tip.getByText('13 个候选 · 1/13').waitFor()
        if (process.env.WORLD_OVERLOAD_SHOT) await page.screenshot({path:process.env.WORLD_OVERLOAD_SHOT})
        await body.press('ArrowDown'); await tip.getByText('13 个候选 · 2/13').waitFor()
        await tip.getByRole('button',{name:'上一个重载'}).click(); await tip.getByText('13 个候选 · 1/13').waitFor()
        await point('mystery, 1'); await tip.waitFor(); assert.match(await tip.textContent(),/int SetType/)
        assert.equal(await reads(),cold+1,'completion, narrowing, hover and paging share one target export')
        await page.mouse.move(0,0); await body.fill(original)
      }
      const before = await reads()
      await rightClickScript('CaptuteImage', 'fp.FP_CaptuteImage()') // inside the member, not the insertion caret
      const link = page.getByRole('menuitem', {name:'打开 n_fp.FP_CaptuteImage',exact:true})
      await link.waitFor()
      assert.equal(await link.getAttribute('title'), target)
      assert.equal(await reads(), before, 'showing member links must not read target sources')
      await link.click()
      const box = page.getByLabel('编辑 n_fp.fp_captuteimage', {exact:true})
      await box.waitFor(); assert.match(await box.innerText(), /return 1/)
      assert.equal(await reads(), before + 1, 'only the selected source is read once')
      const readOnly = target.includes('.pbd/')
      const original = await box.innerText()
      if (!readOnly) await box.fill('// unsaved in painter')
      await app.click()
      await rightClickScript('DriverCall', 'fp.DriverCall()')
      await page.getByRole('menuitem', {name:'打开 n_fp.DriverCall',exact:true}).click()
      const external = page.getByLabel('编辑 Local External Functions', {exact:true}); await external.waitFor()
      await page.waitForFunction(() => window.getSelection()?.anchorNode?.parentElement.closest('.cm-line')?.textContent.includes('DriverCall'))
      if (!readOnly) {
        const originalDecl = await external.innerText()
        await external.fill('// extra declaration line\n' + originalDecl.replace('//将当前目录', '//未保存：将当前目录'))
        await app.click(); await hover(); await tip.waitFor()
        assert.match(await tip.textContent(), /未保存：/); assert.equal(await reads(),before+1,'an open target uses its live draft without RPC')
        await page.mouse.move(0,0); await rightClickScript('DriverCall', 'fp.DriverCall()')
        await page.getByRole('menuitem', {name:'打开 n_fp.DriverCall',exact:true}).click()
        await external.waitFor()
        await page.waitForFunction(() => window.getSelection()?.anchorNode?.parentElement.closest('.cm-line')?.textContent.includes('DriverCall'))
        await external.fill(originalDecl)
      }
      await app.click(); await rightClickScript('CaptuteImage', 'fp.FP_CaptuteImage()'); await link.click(); await box.waitFor()
      if (!readOnly) { assert.equal(await box.innerText(), '// unsaved in painter'); await box.fill(original) }
      assert.equal(await reads(), before + 1, 'reuses the open painter and preserves declaration/script drafts')
      // A forward-only declaration has no painter page; reveal it on the original source as before.
      await app.click(); await rightClickScript('DeclaredOnly', 'fp.DeclaredOnly()')
      await page.getByRole('menuitem',{name:'打开 n_fp.DeclaredOnly',exact:true}).click()
      await page.waitForFunction(() => {
        const el = document.activeElement
        return el.matches('textarea.world-vscode-textarea') && el.value.slice(el.selectionStart).startsWith('public function long DeclaredOnly()')
      })
      if (!readOnly) {
        const source = page.locator('.world-vscode-textarea:focus'), saved = await source.inputValue()
        await source.fill(saved.replace('return 1','return 77')); await app.click()
        await rightClickScript('CaptuteImage','fp.FP_CaptuteImage()'); await link.click(); await box.waitFor()
        assert.match(await box.innerText(),/return 77/, 'promote an existing source tab using its unsaved text')
        assert.equal(await reads(), before + 1)
        await btn('返回源码').click(); await page.locator('.world-vscode-textarea:visible').last().fill(saved)
      }
      await app.click()
    }
    const objectMenu = async () => {
      await rightClickScript('w_home')
      await page.getByRole('menuitem', {name:/^打开 w_home/i}).first().waitFor()
      return page.getByRole('menuitem')
    }
    assert.deepEqual(indexReads, [], 'no indexing just to open a project or a Script')
    await rightClickScript('open')
    await page.getByText('正在查找工程对象…').waitFor(); await page.keyboard.press('Escape')
    await rightClickScript('w_home'); finishFirstIndex()
    const menu = page.getByRole('menuitem')
    await menu.filter({ hasText: 'utils.pbl/w_home.srs' }).waitFor()
    const labels = await menu.allTextContents()
    assert.ok(labels.includes('复制'))
    assert.deepEqual(labels.slice(-3), ['打开 W_HOME（tj.pbl/W_HOME.srw）','打开 w_home（tj.pbl/w_home.srs）','打开 w_home（utils.pbl/w_home.srs）'])
    await page.keyboard.press('Escape')
    await rightClickScript('open'); assert.equal(await menu.count(), 0, 'an unknown word keeps the native menu')
    await rightClickScript(')'); assert.equal(await menu.count(), 0, 'punctuation is not its neighbour')
    await objectMenu()
    assert.deepEqual(indexReads, [PBT_ROOT], 'repeat lookups use the name index')
    await menu.last().click()
    await page.waitForFunction(path => window.__worldTesting.calls.some(c => c.method === 'world-vscode-source/open' && c.payload.path === path), `${PBT_ROOT}/utils.pbl/w_home.srs`)
    await app.click()
    if (process.env.WORLD_SRA_SHOT) await page.locator('.world-vscode-window').screenshot({ path: process.env.WORLD_SRA_SHOT })
    const script = page.locator('[data-srw-view=script] .cm-content')
    // Hover/quick-open tests use short scripts. Exercise the *last* line of a scrolled
    // Script in a floating window smaller than the browser, where viewport clamping fails.
    await script.fill(['n_fp fp', ...Array(100).fill('// padding'), 'fp.FP_CaptuteImage()', 'open(w_home)'].join('\n'))
    await script.press('Control+End')
    await objectMenu()
    const bottomMenu = page.locator('.world-vscode-tab-menu'), lastLink = bottomMenu.getByRole('menuitem').last()
    const menuGeometry = () => bottomMenu.evaluate(menu => {
      const r = menu.getBoundingClientRect(), s = menu.closest('.world-vscode-window').getBoundingClientRect()
      return {height:r.height, bottomGap:s.bottom-r.bottom, topGap:r.top-s.top, scrollable:menu.scrollHeight > menu.clientHeight}
    })
    const normal = await menuGeometry()
    assert.ok(normal.bottomGap >= 0 && normal.topGap >= 0, 'menu must fit the editor, not the whole screen: ' + JSON.stringify(normal))
    await lastLink.click({trial:true})
    if (process.env.WORLD_SCRIPT_MENU_SHOT) await page.screenshot({path:process.env.WORLD_SCRIPT_MENU_SHOT})
    await page.keyboard.press('Escape')
    await rightClickScript('CaptuteImage','fp.FP_CaptuteImage()') // The member link is added asynchronously.
    await bottomMenu.getByRole('menuitem',{name:'打开 n_fp.FP_CaptuteImage',exact:true}).click({trial:true})
    assert.ok((await menuGeometry()).bottomGap >= 0)
    await page.keyboard.press('Escape'); await objectMenu()
    const shell = page.locator('.world-vscode-window:visible')
    await shell.evaluate(node => { node.style.minHeight = '0'; node.style.height = '220px' })
    try {
      await page.waitForFunction(() => {
        const menu = document.querySelector('.world-vscode-tab-menu'), shell = menu?.closest('.world-vscode-window')
        return menu && menu.scrollHeight > menu.clientHeight && menu.getBoundingClientRect().bottom <= shell.getBoundingClientRect().bottom
      }, undefined, {timeout:3000})
      console.log('Script bottom context menu (px):', normal, await menuGeometry())
      await lastLink.click() // Playwright scrolls the menu, then hit-tests the actual object link.
      await bottomMenu.waitFor({state:'hidden'})
    } finally { await shell.evaluate(node => { node.style.removeProperty('height'); node.style.removeProperty('min-height') }) }
    await app.click()
    await script.fill('n_fp fp\nfp.FP_CaptuteImage()\nfp.DriverCall()\nfp.DeclaredOnly()\nfp.AddAppPathToEnv(true)')
    await checkMember('utils.pbl/n_fp.sru')
    assert.deepEqual(indexReads, [PBT_ROOT])
    await script.fill('open(w_changed)')
    await btn('tj.pbl').click()
    await btn('应用程序').click(); await btn('startup.sra').click()
    assert.equal(await page.locator('[data-parent-tab]').count(), 1, 'shortcut and library entry share the design group')
    assert.equal(await script.innerText(), 'open(w_changed)')
    await btn('保存').click()
    const save = await page.evaluate(() => window.__worldTesting.calls.find(c => c.method === 'world-vscode-source/save').payload)
    assert.equal(save.path, `${PBT_ROOT}/tj.pbl/startup.sra`); assert.match(save.source, /event open;\nopen\(w_changed\)\nend event/)
    const variables = page.locator('[data-srw-view=variables]:visible')
    const openVars = async () => page.locator('.world-srw-panes:visible').getByRole('tab', {name:'Variables'}).click()
    const checkBottomGap = async () => {
      const gap = await variables.evaluate(p => p.getBoundingClientRect().bottom - p.querySelector('.cm-scroller').getBoundingClientRect().bottom)
      assert.ok(Math.abs(gap) <= 1, `SRA editor bottom gap: ${gap}px`)
      return gap
    }
    await openVars()
    for (const name of ['Global', 'Shared', 'Instance']) {
      await variables.getByRole('button', {name, exact:true}).click()
      await variables.getByLabel(`编辑 ${name} Variables`).waitFor()
      console.log(`SRA ${name} editor bottom gap: ${await checkBottomGap()}px`)
      if (name === 'Global' && process.env.WORLD_SRA_VARIABLES_SHOT) await page.locator('.world-vscode-window:visible').screenshot({ path: process.env.WORLD_SRA_VARIABLES_SHOT })
    }
    await variables.getByRole('button', {name:'Global External', exact:true}).click()
    assert.match(await variables.getByLabel('编辑 Global External Functions').innerText(), /AppTick/)
    await variables.getByRole('button', {name:'Local External', exact:true}).click()
    assert.equal(await variables.locator('.cm-content').count(), 0)

    await btn('其他文件').click(); await btn('w_main.srw').click(); await openVars()
    await variables.getByRole('button', {name:'Global', exact:true}).click()
    const appVars = variables.getByLabel('startup.sra · Global Variables')
    const assertOnlySra = async (box, expected) => {
      assert.equal(await box.innerText(), expected)
      assert.equal(await box.getAttribute('aria-readonly'), 'false')
      assert.equal(await variables.locator('.cm-content').count(), 1)
      assert.doesNotMatch(await variables.innerText(), /当前对象声明|gi_window|WindowGlobal|WindowTick/)
      await checkBottomGap()
    }
    const expectedVars = 'string gs_app\n// second declaration\nlong gl_count'
    const expectedFunctions = 'function long AppTick() library "clock.dll"\nsubroutine AppReset() library "clock.dll"'
    await assertOnlySra(appVars, expectedVars)
    const changedVars = expectedVars + '\nstring gs_added'
    await appVars.fill(changedVars); await appVars.press('Control+s')
    const lastSave = () => page.evaluate(() => window.__worldTesting.calls.filter(c => c.method === 'world-vscode-source/save').at(-1).payload)
    await page.waitForFunction(() => window.__worldTesting.calls.some(c => c.method === 'world-vscode-source/save' && c.payload.source.includes('gs_added')))
    const varSave = await lastSave()
    assert.equal(varSave.path, save.path); assert.equal(varSave.version, 'v2')
    assert.equal(varSave.source, save.source.replace(expectedVars, changedVars)); assert.ok(varSave.spans?.length)
    if (process.env.WORLD_SRA_GLOBALS_SHOT) await variables.screenshot({ path: process.env.WORLD_SRA_GLOBALS_SHOT })
    await variables.getByRole('button', {name:'Global External', exact:true}).click()
    const appFunctions = variables.getByLabel('startup.sra · Global External Functions')
    await assertOnlySra(appFunctions, expectedFunctions)
    await variables.getByRole('button', {name:'Local External', exact:true}).click()
    assert.match(await variables.innerText(), /WindowTick/); assert.doesNotMatch(await variables.innerText(), /AppTick/)
    await variables.getByLabel('编辑 Local External Functions').fill('function long WindowTick2() library "clock.dll"')
    await btn('保存').click()
    const savedWindow = await page.evaluate(() => window.__worldTesting.calls.filter(c => c.method === 'world-vscode-source/save').at(-1).payload)
    assert.equal(savedWindow.path, `${PBT_ROOT}/w_main.srw`)
    assert.match(savedWindow.source, /WindowTick2/); assert.match(savedWindow.source, /gi_window/); assert.match(savedWindow.source, /WindowGlobal/)
    assert.doesNotMatch(savedWindow.source, /gs_app|AppTick/)
    await btn('utils.pbl').click(); await btn('用户对象').click(); await btn('u_service.sru').click()
    await openVars(); await variables.getByRole('button', {name:'Global', exact:true}).click()
    await assertOnlySra(appVars, changedVars)
    await variables.getByRole('button', {name:'Global External', exact:true}).click()
    await assertOnlySra(appFunctions, expectedFunctions)
    const changedFns = expectedFunctions.replace('AppReset', 'AppResetAll')
    await appFunctions.fill(changedFns)
    await page.evaluate(() => { window.rejectNextSave = true }); await btn('保存').click()
    await page.getByText('SRA version conflict', {exact:true}).first().waitFor()
    assert.equal(await appFunctions.innerText(), changedFns)
    await variables.getByRole('button', {name:'Global', exact:true}).click(); await btn('保存').click()
    const fnSave = await lastSave()
    assert.equal(fnSave.path, save.path); assert.equal(fnSave.version, 'v3')
    assert.equal(fnSave.source, varSave.source.replace(expectedFunctions, changedFns)); assert.ok(fnSave.spans?.length)
    await variables.getByRole('button', {name:'Global External', exact:true}).click(); await assertOnlySra(appFunctions, changedFns)
    if (process.env.WORLD_SRU_GLOBAL_EXTERNAL_SHOT) await variables.screenshot({ path: process.env.WORLD_SRU_GLOBAL_EXTERNAL_SHOT })
    await btn('utils.pbl').click()
    await btn('应用程序').click()
    await btn('最近修改').click()
    assert.ok(await btn('d_order.srd').isVisible()); assert.ok(await btn('w_order.srw').isVisible())
    await btn('最近修改').click()
    await btn('窗口').click()
    await btn('w_order.srw').click()
    await page.waitForFunction(() => window.__worldTesting.calls.some(c => c.method === 'world-vscode-source/open' && c.payload.path.endsWith('/tj.pbl/w_order.srw')))
    const activeFiles = tree.locator('.world-vscode-file.selected .world-vscode-file-name')
    await page.locator('[data-srw-view=layout]:visible').waitFor()
    assert.deepEqual(await activeFiles.allTextContents(), ['w_order.srw'], 'Layout selects its SRW in the PBT explorer')
    await openVars(); await variables.waitFor()
    assert.deepEqual(await activeFiles.allTextContents(), ['w_order.srw'], 'switching design views keeps the owning file selected')
    const rowBackground = () => btn('w_order.srw').evaluate(row => getComputedStyle(row).backgroundColor)
    assert.equal(await rowBackground(), 'rgb(194, 223, 255)', 'light theme keeps a blue file row after focus leaves the tree')
    await page.evaluate(() => document.body.setAttribute('data-ds-dark-theme', ''))
    await page.waitForFunction(() => document.body.dataset.worldTheme === 'dark')
    assert.equal(await rowBackground(), 'rgb(9, 71, 113)', 'dark theme keeps its own blue file row')
    await page.evaluate(() => document.body.removeAttribute('data-ds-dark-theme'))
    await page.waitForFunction(() => document.body.dataset.worldTheme === 'light')
    assert.equal(await btn('其他').count(), 0)
    await btn('全局函数').click()
    await btn('f_order.srf').click()
    const input = page.locator('.world-vscode-textarea:visible').last()
    assert.deepEqual(await activeFiles.allTextContents(), ['f_order.srf'], 'opening another file moves the explorer selection')
    const original = await input.inputValue()
    await input.fill('// unsaved')
    await input.press('F5')
    await page.getByRole('alertdialog').getByRole('button', {name:'取消'}).click()
    assert.equal(actions.length, 0, 'cancelled dirty run never reaches the host')
    assert.equal(await input.inputValue(), '// unsaved')
    await input.fill(original)
    await btn('资源管理器').click()
    await btn('运行').click()
    assert.equal(actions.length, 0, 'opening the run panel must never launch a program')
    await btn('运行项目 (F5)').click()
    await page.getByText('程序已退出。', {exact:true}).waitFor()
    linuxRun = true
    await page.keyboard.press('F5')
    await page.waitForFunction(() => window.__worldTesting.calls.filter(c => c.method === 'world-vscode-pb/run').length === 2)
    const runView = page.locator('.world-browser-window')
    await runView.locator('iframe[title="noVNC 远程桌面"]').waitFor()
    assert.equal(await runView.getByRole('tab').count(), 1)
    const chrome = runView.locator('.world-vscode-titlebar, .world-browser-toolbar')
    assert.equal(await chrome.count(), 0, 'only F5-owned tabs hide browser chrome')
    const reload = runView.getByRole('button', {name:'刷新',exact:true})
    const previous = await runView.locator('iframe').elementHandle()
    await reload.click()
    await page.waitForFunction(node => !node.isConnected, previous)
    const refreshed = await runView.locator('iframe').elementHandle()
    await runView.getByRole('button', {name:'新建标签'}).click()
    await runView.getByRole('textbox', {name:'地址栏'}).waitFor()
    const heights = await chrome.evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect().height))
    assert.ok(heights.length === 2 && heights.every(h => h > 0))
    // Leave the ordinary tab open: a manual close of the last PB tab must dismiss the whole window.
    await runView.getByRole('tab', {name:/PB · 远程桌面/}).click()
    assert.equal(await chrome.count(), 0)
    assert.ok(await refreshed.evaluate(node => node.isConnected), 'switching tabs keeps the RFB viewer alive')
    console.log(`F5 browser title/address bar heights: ${heights.join('/')} px on ordinary tab, 0/0 px on PB tab.`)
    if (process.env.WORLD_NOVNC_TEST_URL) {
      const frame = runView.frameLocator('iframe'); await frame.locator('#status').waitFor({state:'hidden'})
      const size = await frame.locator('#screen canvas').evaluate(c => [c.width, c.height])
      assert.ok(size.every(n => n > 0)); console.log('F5: live noVNC framebuffer', size.join(' × '))
    }
    await runView.getByRole('tab', {selected:true}).getByRole('button', {name:'关闭标签'}).click()
    linuxRun = false
    await runView.waitFor({state:'detached'})
    await page.getByText('程序已退出。', {exact:true}).waitFor()
    assert.ok(await btn('运行项目 (F5)').isEnabled())
    await page.locator('.world-vscode-pb-panel summary').click()
    await btn('开始打包').click()
    await page.getByText('已生成：demo.exe', {exact:true}).waitFor()
    assert.deepEqual(actions.map(item => [item.op, item.root]), [['run',PBT_ROOT],['run',PBT_ROOT],['stop',PBT_ROOT],['build',PBT_ROOT]])
    await btn('资源管理器').click()

    // 5. 回工作区，点树里的 tj.exe：交给 pbnpm-pbd 打开，然后跟到它的 workspace
    await page.locator('.world-vscode-sidebar-act[title="打开文件夹"]').click()
    await picker.locator('.world-vscode-picker-input').fill('/workspace')
    await picker.locator('.world-vscode-picker-input').press('Enter')
    await page.waitForFunction(() => document.querySelector('.world-vscode-picker-input')?.value === '/workspace')
    await picker.getByRole('button', { name: '打开', exact: true }).click()
    await page.waitForFunction(() => (document.querySelector('.world-vscode-status-root')?.title || '').includes('/workspace'))
    await page.locator('.world-vscode-file.is-project').click()
    await page.waitForFunction(root => (document.querySelector('.world-vscode-status-root')?.title || '').includes(root), EXE_ROOT, { timeout: 10000 })
    assert.deepEqual(opened, ['/workspace/src/Sales.PBT','/workspace/src/Sales.EXE','/workspace/tj.exe'])
    await page.waitForFunction(() => [...document.querySelectorAll('.world-vscode-file-name')].some(node => node.textContent === 'tj.exe.pbd'))

    await checkApp(EXE_ROOT + '/tj.exe.pbd')
    await checkMember('tj.exe.pbd/n_fp.sru')
    const exeMenu = await objectMenu()
    assert.deepEqual((await exeMenu.allTextContents()).slice(-2), ['打开 w_home（tj.exe.pbd/w_home.srf）', '打开 w_home（tj.exe.pbd/w_home.srw）'])
    assert.ok((await exeMenu.allTextContents()).includes('切换回源代码'), 'read-only scripts retain their design menu')
    await page.keyboard.press('Escape')
    for (const [row, glyph, target] of [['W_HOME.WIN','W_HOME','w_home.srw'], ['w_home.srf','srf','w_home.srf'], ['W_HOME.WIN','WIN','w_home.srw']]) {
      await rightClickScript(glyph, row)
      const link = page.getByRole('menuitem', {name:'打开 w_home', exact:true})
      await link.waitFor()
      assert.equal(await link.getAttribute('title'), `tj.exe.pbd/${target}`)
      if (glyph === 'WIN') {
        await link.click()
        await page.waitForFunction(path => window.__worldTesting.calls.some(c => c.method === 'world-vscode-source/open' && c.payload.path === path), `${EXE_ROOT}/tj.exe.pbd/w_home.srw`)
      } else await page.keyboard.press('Escape')
    }
    assert.equal(indexReads.filter(root => root === EXE_ROOT).length, 1)
    await btn('运行').click()
    assert.equal(await btn('打包 EXE').isDisabled(), true)
    await page.keyboard.press('F5')
    await page.getByText('程序已退出。', {exact:true}).waitFor()
    assert.equal(actions.at(-1).root, EXE_ROOT)
    await btn('资源管理器').click(); await btn('tj.exe.pbd').click()
    await btn('数据窗口').click(); assert.ok(await btn('d_order.srd').isVisible()); await btn('数据窗口').click()
    await btn('最近修改').click(); await btn('w_order.srw').waitFor()
    const gitCalls = [], bound = '/separate-repo'
    await page.exposeBinding('__worldGitCall', (_ctx, op, request) => {
      gitCalls.push([op,request.root,request.path]); const repo = request.root === bound
      return {ok:true,value:op === 'status' ? {repo, root:repo ? bound : '', branch:'bound-test', files:repo ? [{path:'actual.txt',open:'actual.txt',index:' ',worktree:'M',unstaged:true}] : []}
        : op === 'log' ? {commits:[]} : {patch:''}}
    })
    await btn('源代码管理').click(); await btn('刷新 Git 状态').click(); await btn('选择 Git 文件夹').click()
    const dialog = page.getByRole('dialog',{name:'选择 Git 文件夹'}), gitInput = dialog.getByLabel('文件夹路径')
    await gitInput.fill('/not-a-repo'); await dialog.getByRole('button',{name:'绑定 Git 目录'}).click()
    await dialog.getByText('所选文件夹不在 Git 仓库中。').waitFor()
    await gitInput.fill(bound); await gitInput.press('Enter'); await dialog.getByRole('button',{name:'绑定 Git 目录'}).click()
    await page.locator('.world-vscode-git-branch-name').filter({hasText:'bound-test'}).waitFor()
    assert.ok((await page.locator('.world-vscode-status-root').getAttribute('title')).includes(EXE_ROOT))
    await page.locator('[data-git-path="actual.txt"]').dblclick()
    await page.waitForFunction(root => window.__worldTesting.calls.some(c => c.method==='world-vscode-source/open' && c.payload.root===root && c.payload.path===root+'/actual.txt'),bound)
    assert.ok(gitCalls.some(([op,root])=>op==='diff' && root===bound))
    // Opening actual.txt may also read its index blob to paint the editor gutter.
    assert.ok(gitCalls.every(([op,root,path])=>['status','log','diff'].includes(op) ||
      (op==='index-base' && root===bound && path==='actual.txt')), JSON.stringify(gitCalls))
    await btn('解除绑定').click(); await btn('选择 Git 文件夹').waitFor()

    // Inspect a PB trace captured *before* the log window opened; copy includes stages hidden by filters.
    await page.locator('.world-start-button').click()
    await page.locator('[data-world-app-card="world-debug-log"] .world-app-open').click()
    const logs = page.getByRole('region',{name:'调试日志',exact:true})
    await logs.getByLabel('全部应用').selectOption('PB')
    await logs.getByLabel('日志关键词').fill('退出码')
    await logs.getByText('任务结束 · 退出码 0').first().waitFor()
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', {configurable:true, value:{writeText: async s=>{ window.copiedWorldLog=s }}}))
    await logs.locator('tbody button').first().click()
    const copied = await page.evaluate(() => window.copiedWorldLog)
    assert.match(copied,/运行项目（F5）/u); assert.match(copied,/启动 PB worker/u); assert.match(copied,/使用任务专用临时目录/u)
    assert.ok(!copied.includes(EXE_ROOT)); assert.ok(!copied.includes('demo.exe'))
    console.log('Debug log: start-menu window, filtered PB trace and copy passed.', await logs.evaluate(n=>({width:n.clientWidth,height:n.clientHeight})))
    assert.deepEqual(errors, [])
    console.log('VSCode plugin roots passed: IMA entry, PBT/EXE projects, picker shortcuts, .exe opened as a project.')
  } finally {
    await page.close(); server?.close()
  }
}
