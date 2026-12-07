import assert from 'node:assert/strict'
import { createHerMessage } from '../her-message.js'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const require = createRequire(resolve(root, '../workflow-studio/package.json'))
const { build } = require('esbuild'), { chromium } = require('playwright-core')
const fixture = await build({ absWorkingDir: root, entryPoints: ['tests/browser-entry.js'], bundle: true, write: false,
  format: 'iife', platform: 'browser', loader: {'.css':'text'}, nodePaths: [resolve(root, '../workflow-studio/node_modules')] })
const browser = await chromium.launch({ headless: true, executablePath: process.env.WORLD_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' })
try {
  const page = await browser.newPage({ viewport: {width:1440, height:950}, reducedMotion:'reduce' })
  page.setDefaultTimeout(8000)
  const errors = []
  page.on('pageerror', error => { console.error(error); errors.push(error.message) })
  await page.route('http://localhost/world', route => route.fulfill({ contentType:'text/html',
    body:'<!doctype html><div id="root"><div class="app-frame"><main></main><div id="overlay-root" data-shell-overlay></div></div></div>' }))
  await page.goto('http://localhost/world')
  let lastPrompt
  const messages = createHerMessage({brain:{get:async () => ({sessionId:'fixed',profile:{}})},
    controller:{prompt:async request => { lastPrompt = request }} })
  await page.exposeBinding('__worldHerMessage', (_page, op, payload) => messages.call(op, payload))
  const objectQuote = async () => {
    const taskbar = page.locator('[data-world-her-message] input:visible')
    await taskbar.click(); await taskbar.fill('当前对象？'); await taskbar.press('Enter')
    await page.locator('.world-her-message[data-world-her-message="ready"]:visible').waitFor()
    return JSON.parse(lastPrompt.content[1].text.split('\n')[1])
  }
  await page.evaluate(projectMode => {
    localStorage.setItem('dsh.world.apps','["vscode"]')
    window.__worldWithoutPB = true
    window.__worldBuiltModules = new Map()
    window.__ModuleLoader__ = { load: definition => window.__worldBuiltModules.set(definition.id, definition) }
    window.__worldBrainCall = () => ({sessionId:'session-1',setupRequired:false})
    window.__worldDesktopCall = op => op === 'poll' ? new Promise(() => {}) : {}
    const files = { 'main.js':'const value = 1', 'demo.md':'```pbtest\nsubroutine test_a()\nend subroutine\n```',
      'w_test.srw':'global type w_test from window\ninteger width = 900\ninteger height = 600\nend type\nevent open;return\nend event\npublic function integer of_save();return 41\nend function\nevent ue_refresh;return 42\nend event\ntype dw_1 from datawindow within w_test\ninteger width = 500\ninteger height = 200\nstring dataobject = "D_Orders"\nend type\nevent clicked;long total\ntotal = 123\nend event',
      'n_orders.SRU':'global type n_orders from nonvisualobject\nend type\ntype variables\nstring label = "orders"\nend variables\npublic function long of_lookup(long id);return 1\nend function\npublic function long of_lookup(string id);return 2\nend function',
      'm_edit.srm':'global type m_edit from menu\nend type\ntype m_copy from menu within m_edit\nstring text = "Copy"\nend type',
      'app.sra':'global type app from application\nstring appname = "orders"\nend type',
      'd_orders.srd':'release 9; datawindow(units=0) detail(height=40)\ntext(band=detail name=subtitle text="Orders" x=1 y=1 width=40 height=20)' }
    window.__worldContentSearch = async ({query}) => {
      const results = Object.entries(files).filter(([path]) => /\.sr\w$/i.test(path)).map(([path, source]) => ({path,
        matches: source.split('\n').flatMap((text, i) => {
          const column = text.indexOf(query)
          return column < 0 ? [] : [{line:i+1, column, text, ranges:[[column,column+query.length]]}]
        })
      })).filter(file => file.matches.length)
      return {ok:true, value:{query,files:results,fileCount:results.length,total:results.reduce((n,f) => n+f.matches.length,0)}}
    }
    if(projectMode) {
      window.__worldGitCall=()=>({ok:true,value:{repo:false,files:[]}})
      let committed=false
      const head=()=>({id:committed ? 'baseline-2' : 'baseline-1',canUndo:committed})
      window.__worldPbBaseline=(op,p)=>{
        if(op==='open') return window.__baselineReady ? head() : new Promise(r=>{window.__releaseBaseline=()=>{window.__baselineReady=true;r(head())}})
        if(op==='status')return {...head(),files:committed ? [] : [{path:'lib.pbl/w_test.srw',worktree:'M',unstaged:true}]}
        if(p.id!==head().id)throw Error('stale baseline')
        if(op==='commit' || op==='undo'){committed=op==='commit';return head()}
        if(op==='source')return {source:files['w_test.srw']}
        if(op==='diff')return {patch:committed && !p.draft ? '' : '@@ -1 +1 @@\n-return '+(committed ? '2' : '1')+'\n+'+(p.draft ? 'total = 999' : 'return 2')+'\n'}
        return {}
      }
    }
    window.__worldFileSearch = async () => ({ok:true,value:{files:['app.pbl/d_orders.srd','lib.pbl/d_orders.srd','d_orders.srd.bak'].map(path=>({path}))}})
    window.__worldWorkspaceList = ({path}) => ({ok:true,value:{path,entries:[...Object.keys(files).map(name=>({name,type:'file'})),
      ...['lib.pbl','unregistered.pbl','binary.pbd'].map(name=>({name,type:'directory'}))]}})
    let buildJob = null
    window.__worldPbAction = (op,payload) => op === 'import-source' ? (payload.version ? {name:payload.name} : {confirmVersion:'object-version'}) : op === 'status' ? buildJob : !payload.overwrite
      ? {confirmOverwrite:'existing',output:'E:/actual/lib.pbd'} : (buildJob={action:'build-pbd',output:'E:/actual/lib.pbd',running:false})
    window.__worldRootsCall = (op, {root}) => op === 'objects'
      ? {libraries:[['lib.pbl',['d_orders.srd','d_orders.sru']],['app.pbl',['d_orders.srd']]],skipped:[]}
      : {ima:null, projects:[], currentProject:projectMode ? {id:'orders',name:'orders.pbt',kind:'pbt',pbVersion:90,plugin:'pbnpm',root,libraryNames:['lib.pbl','app.pbl']} : null, tools:[]}
    window.__worldSourceOpen = async ({path}) => ({ok:true,value:{path,source:files[path.split('/').pop()],version:'1',encoding:'UTF-8'}})
  }, process.argv.includes('--project'))
  await page.addScriptTag({content:await readFile(resolve(root,'client.js'),'utf8')})
  await page.addScriptTag({content:fixture.outputFiles[0].text})
  await page.locator('[data-world-icon-id=vscode]').dblclick()
  const editor = page.locator('[data-world-vscode-key]')
  const open = name => editor.getByRole('button',{name,exact:true}).dblclick()
  const text = name => editor.getByRole('textbox',{name:'编辑 '+name,exact:true})
  const createProject = editor.getByRole('button',{name:'新增 PB 工程'})
  await open('main.js'); await text('main.js').fill('unsaved')
  const find = editor.getByRole('search',{name:'当前文件查找替换'})
  const query = find.getByRole('textbox',{name:'当前文件查找'})
  await text('main.js').press('Control+f')
  await query.fill('unsaved')
  const findAppearance = () => find.evaluate(el => [el, ...el.querySelectorAll('input,button,[role=status]')].map(node => {
    const css = getComputedStyle(node)
    return [css.font, css.color, css.backgroundColor]
  }))
  const sourceAppearance = {}
  for (const theme of ['light','dark']) {
    await page.evaluate(t => { document.body.dataset.worldTheme = t },theme)
    sourceAppearance[theme] = await findAppearance()
  }
  await query.press('Escape')
  await open('demo.md')
  const md = text('demo.md')
  await md.press('Control+Home'); await md.press('ArrowRight')
  await md.press('Control+p'); const goLine = editor.locator('.world-vscode-quickopen input')
  await goLine.fill(':2'); await goLine.press('Enter')
  await page.waitForFunction(() => document.activeElement?.selectionStart === '```pbtest\n'.length)
  await md.press('Alt+ArrowLeft'); assert.equal(await md.evaluate(n => n.selectionStart),1)
  await md.press('Alt+ArrowRight'); assert.equal(await md.evaluate(n => n.selectionStart),'```pbtest\n'.length)
  await open('main.js'); await text('main.js').waitFor()
  await editor.getByRole('button',{name:'关闭标签 demo.md',exact:true}).click()
  await editor.getByRole('button',{name:'后退',exact:true}).click(); await md.waitFor()
  await page.waitForFunction(() => document.activeElement?.selectionStart === '```pbtest\n'.length)
  assert.equal(await editor.getByRole('button',{name:'文件内单元测试',exact:true}).count(),0)
  await open('w_test.srw'); await text('w_test.srw').waitFor()
  assert.equal(await createProject.count(),0)
  await text('w_test.srw').press('F5')
  assert.ok(!await page.evaluate(() => window.__worldTesting.calls.some(c => /world-vscode-pb\/|pbnpm(?:-pbd)?-project\//.test(c.method))))

  await page.addScriptTag({content:await readFile(resolve(root,'world-vscode-pb/client.js'),'utf8')})
  await page.evaluate(() => window.__worldTesting.enablePowerBuilder())
  await createProject.waitFor()
  await editor.getByRole('button',{name:'设计视图',exact:true}).click()
  await editor.locator('.world-srw-panes:visible').waitFor()
  const dw = editor.locator('[data-srw-view=layout]:visible [data-srw-object=dw_1]')
  await dw.getByText('Orders',{exact:true}).waitFor()
  await dw.click()
  const properties = editor.locator('[data-srw-view=properties]:visible')
  if(process.argv.includes('--project')) {
    // Keep the capture RPC unresolved through opening the painter AND rendering its dependent DataWindow.
    await page.waitForFunction(()=>!!window.__releaseBaseline)
    assert.equal(await page.evaluate(()=>window.__worldTesting.calls.filter(c=>/world-vscode-pb-baseline\/(status|source|diff)$/.test(c.method)).length),0)
    await page.evaluate(()=>window.__releaseBaseline())
    await editor.getByRole('button',{name:'源代码管理',exact:true}).click()
    await editor.locator('[data-git-path="lib.pbl/w_test.srw"]').click()
    await editor.locator('.world-vscode-diff').filter({hasText:'return 2'}).first().waitFor()
    assert.equal(await editor.getByRole('button',{name:'暂存文件',exact:true}).count(),0)
    const commit=editor.getByRole('button',{name:'提交',exact:true}),undo=editor.getByRole('button',{name:'撤销上次提交',exact:true})
    assert.ok(await undo.isDisabled());await commit.click()
    await editor.getByText('相对当前临时基线：0 项已保存更改').waitFor();assert.ok(await commit.isDisabled())
    assert.equal(await editor.locator('[data-git-path]').count(),0);await editor.getByText('没有可显示的差异').first().waitFor()
    await undo.click();await editor.locator('[data-git-path="lib.pbl/w_test.srw"]').waitFor()
    await editor.locator('.world-vscode-diff').filter({hasText:'return 1'}).first().waitFor();assert.ok(await undo.isDisabled())
    await editor.getByRole('button',{name:'资源管理器',exact:true}).click(); await open('w_test.srw');await dw.click()
    console.log('Unbound PB project: editor usable while snapshot withheld; SCM object list and read-only diff passed.')
  }
  const layoutQuote = await objectQuote()
  assert.deepEqual(layoutQuote.openObjects, ['w_test']); assert.equal(layoutQuote.activeObject, 'w_test')
  const key = properties.locator('dt').filter({hasText:/^dataobject$/i})
  await page.context().grantPermissions(['clipboard-read'], {origin:'http://localhost'})
  for (const cell of [key, key.locator('+ dd')]) {
    await cell.scrollIntoViewIfNeeded()
    const line = await cell.evaluate(node => {
      const range = document.createRange(); range.selectNodeContents(node)
      const r = range.getBoundingClientRect(); return {left:r.left, right:r.right, y:r.top+r.height/2, text:range.toString()}
    })
    await page.mouse.move(line.left+0.2, line.y); await page.mouse.down(); await page.mouse.move(line.right-0.2, line.y, {steps:8}); await page.mouse.up()
    assert.equal(await page.evaluate(() => getSelection().toString()), line.text)
    assert.ok(await cell.evaluate(n => n.dispatchEvent(new MouseEvent('contextmenu', {bubbles:true, cancelable:true}))), 'selected properties keep the native Copy menu')
    await page.keyboard.press('Control+c'); assert.equal(await page.evaluate(() => navigator.clipboard.readText()), line.text)
  }
  await dw.click({button:'right'})
  await editor.getByRole('menuitem',{name:'打开 DataObject · app.pbl/d_orders.srd'}).waitFor()
  assert.equal(await editor.getByRole('menuitem',{name:/^打开 DataObject/}).count(),2)
  await editor.getByRole('menuitem',{name:'打开 DataObject · lib.pbl/d_orders.srd'}).click()
  await editor.locator('.world-srd-sheet:visible').waitFor()
  const dataQuote = await objectQuote()
  assert.deepEqual(dataQuote.openObjects, ['d_orders','w_test']); assert.equal(dataQuote.activeObject, 'd_orders')
  assert.ok(await page.evaluate(() => window.__worldTesting.calls.some(c => c.method === 'world-vscode-source/open' && c.payload.path.endsWith('/lib.pbl/d_orders.srd'))))
  await open('w_test.srw')
  await editor.locator('.world-srw-window[aria-label="窗口 w_test"]').click({position:{x:170,y:90}})
  await editor.locator('.world-srw-panes:visible .world-vscode-tab').filter({has:page.getByText('open',{exact:true})}).click()
  const script = editor.locator('[data-srw-view=script]:visible .cm-content')
  const scroller = editor.locator('[data-srw-view=script]:visible .cm-scroller')
  const before = await scroller.boundingBox()
  await script.press('Control+f')
  await query.fill('return')
  await find.getByRole('status').filter({hasText:'1/1'}).waitFor()
  for (const theme of ['light','dark']) {
    await page.evaluate(t => { document.body.dataset.worldTheme = t },theme)
    assert.deepEqual(await findAppearance(),sourceAppearance[theme],theme+' source and PB search styles')
  }
  const box = await find.boundingBox()
  assert.ok(box.y >= before.y && box.y <= before.y+8 && Math.abs(box.x+box.width - before.x-before.width+6) < 2)
  assert.deepEqual(await scroller.boundingBox(),before,'floating find bar should leave the code viewport intact')
  await find.getByRole('button',{name:'展开替换'}).click()
  await find.getByRole('textbox',{name:'当前文件替换为'}).fill('return 1')
  await find.getByRole('button',{name:'替换',exact:true}).click()
  assert.equal(await script.innerText(),'return 1')
  await query.press('Escape')
  assert.equal(await script.evaluate(n => n === document.activeElement),true)
  await script.press('Control+a'); await page.keyboard.insertText('return 2')
  await script.press('Control+p')
  const quick = editor.locator('.world-vscode-quickopen'), input = quick.locator('input')
  await quick.getByRole('option', {name:'w_test.srw',exact:true}).waitFor()
  await input.fill(':1'); await input.press('Enter'); await quick.waitFor({state:'detached'})
  assert.ok(await script.evaluate(n => n === document.activeElement))
  await script.press('Shift+End'); assert.equal(await page.evaluate(() => getSelection().toString()), 'return 2')
  await script.press('ArrowRight')
  await script.press('Control+Slash'); assert.equal(await script.innerText(),'// return 2')
  await script.press('Control+z'); assert.equal(await script.innerText(),'return 2')
  // The clicked call belongs to the open painter, in both loose-folder and PB project mode.
  const rightClickCall = async (row, word) => {
    const xy = await script.locator('.cm-line').filter({hasText:row}).first().evaluate((line, word) => {
      const walker = document.createTreeWalker(line,NodeFilter.SHOW_TEXT)
      for (let n; (n=walker.nextNode());) {
        const i=n.textContent.indexOf(word); if (i < 0) continue
        const r=document.createRange(); r.setStart(n,i+1); r.setEnd(n,i+2)
        const b=r.getBoundingClientRect(); return [b.x+b.width/2,b.y+b.height/2]
      }
      throw Error('missing call: '+word)
    },word)
    await page.mouse.click(...xy,{button:'right'})
  }
  const jump = word => editor.getByRole('menuitem',{name:'打开 '+word,exact:true})
  const draft='return 2\nOF_Save()\nother.event ue_refresh()\n// of_save()\n"of_save()"'
  await script.fill(draft)
  for (const [row,word] of [['other.event','ue_refresh'],['// of_save','of_save'],['"of_save','of_save']]) {
    await rightClickCall(row,word); assert.equal(await jump(word).count(),0); await page.keyboard.press('Escape')
  }
  await rightClickCall('OF_Save()', 'OF_Save'); await jump('OF_Save').click()
  assert.equal(await editor.getByLabel('编辑 w_test.of_save',{exact:true}).innerText(),'return 41')
  const back = editor.getByRole('button',{name:'后退',exact:true}), forward = editor.getByRole('button',{name:'前进',exact:true})
  const scriptBody = name => editor.getByLabel('编辑 w_test.'+name,{exact:true})
  const atCaret = () => page.evaluate(() => {
    const sel = getSelection(), line = sel.anchorNode?.parentElement.closest('.cm-line')
    if (!line) return null
    const range = document.createRange(); range.selectNodeContents(line); range.setEnd(sel.anchorNode,sel.anchorOffset)
    return [line.textContent,range.toString().length]
  })
  await back.click(); await scriptBody('open').waitFor(); assert.equal(await script.innerText(),draft)
  assert.equal((await atCaret())[0],'OF_Save()')
  await page.keyboard.press('Alt+ArrowRight'); await scriptBody('of_save').waitFor()
  await script.press('Control+End'); await script.press('ArrowLeft'); const memberCaret = await atCaret()
  await open('main.js'); await text('main.js').waitFor()
  await text('main.js').press('Home'); await text('main.js').press('ArrowRight')
  await page.keyboard.press('Alt+ArrowLeft'); await scriptBody('of_save').waitFor()
  assert.deepEqual(await atCaret(),memberCaret)
  await forward.click(); await text('main.js').waitFor()
  assert.equal(await text('main.js').evaluate(n => n.selectionStart),1)
  await back.click(); await scriptBody('of_save').waitFor()
  await back.click(); await scriptBody('open').waitFor()
  await open('main.js'); await text('main.js').waitFor(); assert.ok(await forward.isDisabled())
  await back.click(); await scriptBody('open').waitFor()
  await rightClickCall('OF_Save()', 'OF_Save'); await jump('OF_Save').click(); await scriptBody('of_save').waitFor()
  await script.fill('this.event ue_refresh()'); await rightClickCall('this.event','ue_refresh'); await jump('ue_refresh').click()
  assert.equal(await editor.getByLabel('编辑 w_test.ue_refresh',{exact:true}).innerText(),'return 42')
  await script.fill('this.of_save()'); await rightClickCall('this.of_save','of_save'); await jump('of_save').click()
  assert.equal(await script.innerText(),'this.event ue_refresh()', 'jump reuses the unsaved function body')
  const eventName = 'ue_refresh'
  console.log('Navigation: keyboard and title buttons, source line jump, closed tab, PB call site, member caret and forward branch passed.')
  for (const row of [eventName, 'this.post event ue_refresh', 'PostEvent( "ue_refresh" )',
    "this.TriggerEvent('ue_refresh', 1, 0)", 'TriggerEvent( this, "ue_refresh" )', 'postevent( &\n"UE_REFRESH")']) {
    const word = row.includes('UE_REFRESH') ? 'UE_REFRESH' : eventName
    await script.fill(row); await rightClickCall(row.split('\n').at(-1),word); await jump(word).click()
    assert.equal(await editor.getByLabel('编辑 w_test.ue_refresh',{exact:true}).innerText(),'this.of_save()')
    await rightClickCall('this.of_save','of_save'); await jump('of_save').click()
    assert.equal(await script.innerText(),row)
  }
  for (const [row,word] of [
    ['of_save','of_save'], ['PostEvent("of_save")','of_save'], ['other.PostEvent("ue_refresh")',eventName],
    ['string ue_refresh',eventName], ['ue_refresh = 1',eventName], ['other.event ue_refresh',eventName],
    ['MessageBox("ue_refresh", "")',eventName], ['PostEvent("other", "ue_refresh")',eventName],
    ['PostEvent("ue_refresh" + suffix)',eventName], ['PostEvent("ue_refresh" &\n + suffix)',eventName], ['// TriggerEvent("ue_refresh")',eventName],
    [`ls_text = 'PostEvent("ue_refresh")'`,eventName], ['other. &\nPostEvent("ue_refresh")',eventName],
  ]) {
    await script.fill(row); await rightClickCall(row.split('\n').find(line => line.includes(word)),word); assert.equal(await jump(word).count(),0,row)
    await page.keyboard.press('Escape')
  }
  await editor.getByLabel('事件或函数',{exact:true}).selectOption({label:'event open'})
  assert.equal(await script.innerText(), draft); await script.fill('return 2')
  console.log('Script context menu: function and event navigation, no-parens events, PostEvent/TriggerEvent literals, draft retention and non-local exclusions passed.')
  await page.evaluate(() => window.__worldTesting.disablePowerBuilder())
  await createProject.waitFor({state:'hidden'})
  await text('w_test.srw').waitFor()
  assert.match(await text('w_test.srw').inputValue(),/event open;return 2/)
  await editor.locator('.world-vscode-tab').filter({has:page.getByText('main.js',{exact:true})}).click()
  assert.equal(await text('main.js').inputValue(),'unsaved')
  await editor.getByRole('button',{name:'搜索',exact:true}).click()
  await editor.getByRole('textbox',{name:'搜索工作区中的文本'}).fill('=')
  const hits = name => editor.locator('.world-vscode-search-file').filter({has:page.getByText(name,{exact:true})}).locator('.world-vscode-search-hit')
  const windowHits = hits('w_test.srw')
  await windowHits.first().click()
  await text('w_test.srw').waitFor()
  await page.evaluate(() => window.__worldTesting.enablePowerBuilder())
  await hits('app.sra').first().click(); await text('app.sra').waitFor()
  for (const name of ['w_test.srw','n_orders.SRU','d_orders.srd','m_edit.srm']) {
    await hits(name).first().click()
    await editor.locator('[data-parent-tab].active').filter({hasText:name}).waitFor()
    await editor.getByRole('button',{name:'返回源码',exact:true}).waitFor()
  }
  await editor.locator('.world-srm-label[title=m_copy][aria-pressed=true]:visible').waitFor()
  await hits('n_orders.SRU').first().click()
  const variables = editor.locator('[data-srw-view=variables]:visible .cm-content')
  await variables.waitFor(); await page.waitForFunction(() => document.activeElement?.closest('[data-srw-view=variables]'))
  const beforeCaret = () => page.evaluate(() => {
    const sel=getSelection(), r=document.createRange(); r.selectNodeContents(sel.anchorNode.parentElement.closest('.cm-line'))
    r.setEnd(sel.anchorNode,sel.anchorOffset); return r.toString()
  })
  assert.equal(await beforeCaret(),'string label ')
  await hits('d_orders.srd').last().click()
  await editor.locator('.world-srd-object[aria-pressed=true]:visible').waitFor()
  assert.match(await editor.getByRole('combobox',{name:'属性对象'}).inputValue(),/subtitle$/)
  await windowHits.first().click()
  await windowHits.filter({hasText:'dataobject'}).click()
  await editor.locator('[data-srw-object=dw_1][aria-pressed=true]:visible').waitFor()
  // Reuse the existing designer, then reveal the latest hit in the live source draft.
  await windowHits.last().click()
  await editor.locator('[data-parent-tab].active').filter({hasText:'w_test.srw'}).waitFor()
  assert.equal(await editor.locator('[data-parent-tab]').filter({hasText:'w_test.srw'}).count(),1)
  await editor.locator('[data-srw-view=script]:visible .cm-content').filter({hasText:'total = 123'}).waitFor()
  await page.waitForFunction(() => getSelection()?.anchorNode?.textContent === 'total = 123' || getSelection()?.anchorNode?.parentElement?.closest('.cm-line')?.textContent === 'total = 123')
  assert.equal(await beforeCaret(),'total ')
  await editor.getByRole('button',{name:'返回源码',exact:true}).click()
  const sourceHit = await text('w_test.srw').evaluate(node => ({pos:node.selectionStart, source:node.value}))
  assert.equal(sourceHit.pos, sourceHit.source.lastIndexOf('='))
  assert.match(sourceHit.source,/event open;return 2/)
  // Edit the painter, not the backing source. The host never sees the new search text as file contents.
  await editor.getByRole('button',{name:'设计视图',exact:true}).click()
  await windowHits.last().click(); await editor.locator('[data-srw-view=script]:visible .cm-content').filter({hasText:'total = 123'}).waitFor()
  await script.press('Control+End');await script.press('Enter');await page.keyboard.insertText('// local_draft_only')
  const searchBox=editor.getByRole('textbox',{name:'搜索工作区中的文本'})
  await searchBox.fill('local_draft_only');await windowHits.first().click()
  await page.waitForFunction(()=>document.activeElement?.closest('[data-srw-view=script]'))
  assert.equal(await beforeCaret(),'// ')
  await editor.getByRole('button',{name:'切换替换',exact:true}).click()
  await editor.getByRole('textbox',{name:'替换为',exact:true}).fill('updated_in_memory')
  await editor.locator('.world-vscode-search-file-replace').first().click()
  await editor.locator('.world-vscode-search-notice').filter({hasText:'未保存草稿'}).waitFor()
  assert.equal(await page.evaluate(()=>window.__worldTesting.calls.filter(c=>c.method==='world-vscode-search/replace'||c.method==='world-vscode-source/save').length),0)
  await searchBox.fill('updated_in_memory');await windowHits.first().click()
  await page.waitForFunction(()=>document.activeElement?.closest('[data-srw-view=script]'))
  assert.equal(await beforeCaret(),'// '); assert.match(await script.innerText(),/updated_in_memory/)
  await editor.getByRole('button',{name:'资源管理器',exact:true}).click()
  await open('n_orders.SRU')
  await editor.locator('.world-srw-panes:visible .world-vscode-tab').filter({has:page.getByText('of_lookup',{exact:true})}).click()
  await editor.getByLabel('事件或函数',{exact:true}).selectOption({label:'public function long of_lookup(string id)'})
  await script.press('Control+End'); await script.press('ArrowLeft')
  const overloadCaret = await atCaret()
  await open('main.js'); await text('main.js').waitFor()
  const painterTab=editor.locator('[data-parent-tab]').filter({hasText:'n_orders.SRU'})
  await painterTab.locator('.world-vscode-tab-close').click(); await painterTab.waitFor({state:'detached'})
  await back.click(); await script.filter({hasText:'return 2'}).waitFor()
  assert.equal(await editor.getByLabel('事件或函数',{exact:true}).locator('option:checked').textContent(),'public function long of_lookup(string id)')
  assert.deepEqual(await atCaret(),overloadCaret)
  await forward.click(); await text('main.js').waitFor()
  await painterTab.locator('.world-vscode-tab-close').click(); await painterTab.waitFor({state:'detached'})
  await editor.getByRole('button',{name:'搜索',exact:true}).click(); await searchBox.fill('return 2')
  await hits('n_orders.SRU').first().click(); await script.filter({hasText:'return 2'}).waitFor()
  await back.click(); await text('main.js').waitFor()
  await forward.click(); await script.filter({hasText:'return 2'}).waitFor()
  console.log('Closed PB painter and cross-file search: restored the target overload and caret without an intermediate history entry.')
  await editor.getByRole('button',{name:'资源管理器',exact:true}).click()
  const menuBuild=editor.getByRole('menuitem',{name:'编译成PBD',exact:true})
  const menuImport=editor.getByRole('menuitem',{name:'导入源代码',exact:true})
  for (const path of ['binary.pbd','unregistered.pbl',...(!process.argv.includes('--project') ? ['lib.pbl'] : [])]) {
    await editor.getByRole('button',{name:path,exact:true}).click({button:'right'}); assert.equal(await menuBuild.count(),0,path); assert.equal(await menuImport.count(),0,path); await page.keyboard.press('Escape')
  }
  if (process.argv.includes('--project')) {
    const openImport=async()=>{ await editor.getByRole('button',{name:'lib.pbl',exact:true}).click({button:'right'}); await menuImport.click() }
    await openImport()
    const dialog=editor.getByRole('dialog',{name:'导入源代码'}), upload=dialog.getByLabel('对象源文件')
    const imports=()=>page.evaluate(()=>window.__worldTesting.calls.filter(c=>c.method==='world-vscode-pb/import-source').map(c=>c.payload))
    const file=buffer=>({name:'gf_import.srf',mimeType:'application/octet-stream',buffer})
    await upload.setInputFiles(file(Buffer.from('$PBExportHeader$wrong.srf\nreturn 0')))
    await dialog.getByRole('alert').filter({hasText:'对象名不一致'}).waitFor(); assert.ok(await dialog.getByRole('button',{name:'导入',exact:true}).isDisabled())
    await upload.setInputFiles(file(Buffer.from('\uFEFF$PBExportHeader$gf_import.srf\nreturn "中文"')))
    await dialog.getByText(/UTF-8 · 源码预览/).waitFor(); assert.equal(await dialog.getByLabel('源码预览').inputValue(),'return "中文"')
    await dialog.getByRole('button',{name:'导入',exact:true}).click(); await dialog.getByRole('button',{name:'覆盖并导入'}).waitFor()
    await dialog.getByRole('button',{name:'取消'}).click(); assert.equal((await imports()).length,1)
    await openImport(); await upload.setInputFiles(file(Buffer.concat([Buffer.from('return "'),Buffer.from([0xd6,0xd0,0xce,0xc4]),Buffer.from('"')])))
    await dialog.getByText(/GBK · 源码预览/).waitFor(); await dialog.getByRole('combobox').selectOption('utf-8')
    await dialog.getByRole('alert').filter({hasText:'不是有效的 UTF-8'}).waitFor(); await dialog.getByRole('combobox').selectOption('gbk')
    await dialog.getByRole('button',{name:'导入',exact:true}).click(); await dialog.getByRole('button',{name:'覆盖并导入'}).click(); await dialog.waitFor({state:'detached'})
    assert.deepEqual((await imports()).map(p=>[p.library,p.name,p.source,p.version]),[null,null,'object-version'].map(v=>['lib.pbl','gf_import.srf','return "中文"',v]))
    console.log('Import dialog: UTF-8/GBK preview, encoding override, header mismatch, cancel and versioned overwrite passed.')
    const chooseLibrary = async () => {
      await editor.getByRole('button',{name:'lib.pbl',exact:true}).click({button:'right'}); await menuBuild.click()
      await page.getByRole('button',{name:'使用已保存版本'}).click()
    }
    const calls = () => page.evaluate(() => window.__worldTesting.calls.filter(c=>c.method==='world-vscode-pb/build-pbd').map(c=>c.payload))
    await chooseLibrary(); await page.getByRole('button',{name:'取消',exact:true}).click(); assert.equal((await calls()).length,1)
    await editor.getByRole('button',{name:'资源管理器',exact:true}).click(); await chooseLibrary()
    await page.getByRole('button',{name:'覆盖并编译'}).click(); await editor.getByText('已生成：E:/actual/lib.pbd').waitFor()
    assert.deepEqual((await calls()).map(c=>[c.library,c.overwrite]),[['lib.pbl',undefined],['lib.pbl',undefined],['lib.pbl','existing']])
    console.log('Registered PBL context menu: saved-library and overwrite confirmation, cancel and output path passed.')
    await page.evaluate(()=>{ window.__worldContentSearch=async({query})=>{
      const path='lib.pbl/w_test.srw', {value}=await window.__worldSourceOpen({path}), lines=value.source.split('\n')
      return {ok:true,value:{query,fileCount:1,total:1,files:[{path,matches:[{line:lines.indexOf('total = 123')+1,column:0,text:'total = 123',ranges:[[0,5]]}]}]}}
    }})
    await editor.getByRole('button',{name:'搜索',exact:true}).click(); await searchBox.fill('mapped-call-fixture')
    await editor.locator('.world-vscode-search-file').filter({has:page.locator('button[title$="/lib.pbl/w_test.srw"]')}).locator('.world-vscode-search-hit').first().click(); await script.filter({hasText:'total = 123'}).waitFor()
    await script.fill('long total\ntotal = 999')
    await editor.locator('[data-srw-view=script]:visible .world-git-change-hit').first().waitFor().catch(async e=>{console.log(await page.evaluate(()=>window.__worldTesting.calls.filter(c=>c.method.includes('baseline/')||c.method.endsWith('source/open')).slice(-9).map(c=>[c.method,c.payload.path])));throw e})
    await editor.getByRole('button',{name:'源代码管理',exact:true}).click()
    await editor.locator('[data-git-path="lib.pbl/w_test.srw"]').filter({hasText:'未保存'}).click()
    await page.waitForFunction(()=>window.__worldTesting.calls.some(c=>c.method==='world-vscode-pb-baseline/diff' && c.payload.draft?.includes('total = 999')))
    await editor.getByRole('button',{name:'提交',exact:true}).click()
    await editor.getByText('相对当前临时基线：0 项已保存更改').waitFor()
    await editor.locator('[data-git-path="lib.pbl/w_test.srw"]').filter({hasText:'未保存'}).waitFor()
    await page.waitForFunction(()=>window.__worldTesting.calls.some(c=>c.method==='world-vscode-pb-baseline/diff' && c.payload.id==='baseline-2' && c.payload.draft?.includes('total = 999')))
    assert.ok(await editor.getByRole('button',{name:'提交',exact:true}).isDisabled())
    console.log('Temporary baseline: commit/undo refresh open diff, mapped PB Script gutter and surviving unsaved draft passed.')
  }
  assert.deepEqual(errors,[])
  console.log('Built packages: DataObject lookup, upper-right source/PB search parity, replacement and draft retention passed.')
} finally { await browser.close() }
