import assert from 'node:assert/strict'
import { mkdir,readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { runtimeApiService } from '../world-vscode-pb/runtime-api-host.js'

const root=resolve(import.meta.dirname,'..'), require=createRequire(resolve(root,'../workflow-studio/package.json'))
const {build}=require('esbuild'), {chromium}=require('playwright-core')
const fixture=await build({absWorkingDir:root,entryPoints:['tests/browser-entry.js'],bundle:true,write:false,format:'iife',
  platform:'browser',loader:{'.css':'text'},nodePaths:[resolve(root,'../workflow-studio/node_modules')]})
const browser=await chromium.launch({executablePath:process.env.WORLD_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true})
const calls=[], service=runtimeApiService(), errors=[]
try {
  const context=await browser.newContext({viewport:{width:1440,height:960}})
  await context.exposeBinding('__worldRuntimeCatalog',(_,p)=>{calls.push(p.version);return service.call('catalog',p)})
  await context.route('http://localhost/pbvm',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><div id="root"><div class="app-frame"><main></main><div id="overlay-root" data-shell-overlay></div></div></div>'}))
  for (const [version,full] of [[90,true],[250,false],[90,false]]) {
    const page=await context.newPage();page.setDefaultTimeout(7000);page.on('pageerror',e=>errors.push(e.message))
    await page.goto('http://localhost/pbvm')
    await page.evaluate(version=>{
      localStorage.clear(); localStorage.setItem('dsh.world.apps','["vscode"]')
      window.__worldBuiltModules=new Map();window.__ModuleLoader__={load:def=>window.__worldBuiltModules.set(def.id,def)}
      window.__worldDesktopCall=op=>op==='poll'?new Promise(()=>{}):{}; window.__worldBrainCall=()=>({sessionId:'session-1',setupRequired:false})
      const files={
        'w_top.srw':'global type w_top from window\nstring title = "top"\ninteger width = 1200\nevent ue_parent (string note)\nwindowstate windowstate = maximized!\nend type\npublic function string of_pick (string s);return s\nend function\npublic function int of_pick (int x);return x\nend function\nprivate function int of_secret ();return 7\nend function',
        'w_middle.srw':'global type w_middle from w_top\nstring title = "middle"\nend type',
        'w_leaf.srw':'global type w_leaf from w_middle\nstring title = "leaf"\nevent type long ue_check (ref string value, &\n  long slot)\nend type\npublic function string of_pick (string mine);return mine\nend function\nevent ue_check;return 1\nend event\nevent resize;return 2\nend event',
      }
      window.__worldWorkspaceList=({path})=>({ok:true,value:{path,entries:Object.keys(files).map(name=>({name,type:'file'}))}})
      window.__worldSourceOpen=async({path})=>({ok:true,value:{path,source:files[path.split('/').pop()],version:'1',encoding:'UTF-8',readOnly:true}})
      window.__worldRootsCall=(op,{root})=>op==='objects'?{libraries:[],skipped:[]}:{ima:null,projects:[],currentProject:{root,pbVersion:version,id:'test',plugin:'pbnpm',libraryNames:[]},tools:[]}
    },version)
    const plugins=process.env.WORLD_PACKAGES_INSTALLED
    const bundles=plugins?['dsh-world/client.js','dsh-world-vscode-pb/client.js']:['client.js','world-vscode-pb/client.js']
    for(const name of bundles) await page.addScriptTag({content:await readFile(resolve(plugins||root,name),'utf8')})
    await page.addScriptTag({content:fixture.outputFiles[0].text});await page.locator('[data-world-icon-id=vscode]').dblclick()
    const editor=page.locator('[data-world-vscode-key]').first()
    await editor.getByRole('button',{name:'w_leaf.srw',exact:true}).dblclick()
    const props=editor.locator('[data-srw-view=properties]:visible')
    await props.getByText(`系统属性声明 · PB ${version/10}`,{exact:true}).waitFor()
    const defaults=props.locator('details').filter({has:page.getByText(`系统属性声明 · PB ${version/10}`,{exact:true})})
    await defaults.locator('summary').click()
    const field=name=>defaults.locator('dt').filter({hasText:new RegExp('^'+name+'$','i')}).locator('+ dd')
    await field('height').waitFor();assert.equal(await field('height').innerText(),'0')
    assert.equal(await field('menuname').innerText(),'""');assert.equal(await field('classdefinition').innerText(),'无静态默认值')
    assert.equal(await field('enabled').getByRole('checkbox').isChecked(),true)
    assert.equal(await defaults.locator('dt').filter({hasText:/^width$/}).count(),0,'inherited source value wins')
    const choice=field('windowtype').getByRole('combobox');assert.equal(await choice.inputValue(),'main!')
    await choice.focus();const options=await choice.locator('option').allTextContents()
    assert.ok(options.includes('child!') && options.includes('response!'));assert.equal(options.includes('mdidock!'),version===250)
    await choice.selectOption('response!');assert.equal(await choice.inputValue(),'main!','browsing does not edit the draft')
    const inheritedState=props.getByRole('combobox',{name:'windowstate 的枚举值',exact:true})
    await inheritedState.focus();assert.equal(await inheritedState.inputValue(),'maximized!')
    assert.ok((await inheritedState.locator('option').allTextContents()).includes('normal!'))
    if (version===250) assert.equal(await field('sheetlisttext').innerText(),'"SheetList"')
    // Taking focus to another property releases the old dropdown, without losing its default or candidates.
    assert.equal(await choice.locator('option').count(),1); assert.equal(await choice.inputValue(),'main!')
    await choice.focus(); assert.deepEqual(await choice.locator('option').allTextContents(),options)
    assert.equal(await inheritedState.locator('option').count(),1); assert.equal(await inheritedState.inputValue(),'maximized!')
    if (version===250 && process.argv.includes('--profile')) {
      const {profileProperties}=await import('./runtime-properties-profile.mjs')
      const counts=await profileProperties(defaults)
      assert.equal(counts.afterBlurOptions,counts.enumControls)
    }
    if (full) {
      await choice.scrollIntoViewIfNeeded()
      await mkdir(resolve(root,'tmp/runtime-api'),{recursive:true})
      await props.screenshot({path:resolve(root,'tmp/runtime-api/property-defaults.png')})
    }
    await defaults.locator('summary').click()
    await defaults.locator('dl').waitFor({state:'detached'})
    assert.equal(await defaults.locator('option').count(),0)
    if(full) {
      await props.getByText('继承链 · w_leaf → w_middle → w_top → window → graphicobject → powerobject',{exact:true}).waitFor()
      const title=props.locator('dt').filter({hasText:/^title$/i})
      assert.equal(await title.locator('+ dd').innerText(),'leaf')
      assert.match(await title.locator('~ small').innerText(),/本对象设置.*覆盖 w_middle → w_top.*系统声明于 window/)
      const width=props.locator('dt').filter({hasText:/^width$/i});assert.match(await width.locator('~ small').innerText(),/继承自 w_top/)
      await editor.locator('.world-srw-panes:visible .world-vscode-tab').filter({has:page.getByText('Function List',{exact:true})}).click()
      const funcs=editor.locator('[data-srw-view=functions]:visible')
      await funcs.getByRole('button',{name:/of_pick.*覆盖 w_top/}).waitFor()
      const group=funcs.locator('details').filter({has:page.locator('summary').filter({hasText:/^继承自 w_top/})});await group.locator('summary').click()
      await group.getByText(/of_pick \(int x\)/).waitFor()
      assert.match(await group.innerText(),/of_pick \(int x\)/);assert.doesNotMatch(await group.innerText(),/of_secret|string s/)
      const sys=funcs.locator('details').filter({has:page.locator('summary').filter({hasText:/^继承自 powerobject/})});await sys.locator('summary').click()
      await sys.getByText(/classname\(\)/).waitFor()
      assert.match(await sys.innerText(),/classname\(\)/)
      await mkdir(resolve(root,'tmp/runtime-api'),{recursive:true});await editor.screenshot({path:resolve(root,'tmp/runtime-api/inheritance.png')})
      // Only the invoked declaration goes onto the clipboard, even in a read-only painter.
      await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{window.copiedDefinition=text}}}))
      const selected = (view,expected) => view.locator('[data-pb-member-definition][aria-pressed=true]').evaluateAll((rows,value)=>
        rows.length===1 && rows[0].dataset.pbMemberDefinition===value && getComputedStyle(rows[0]).boxShadow!=='none',expected)
      const copy=async(row,expected,keyboard=false)=>{
        await page.evaluate(()=>{window.copiedDefinition=null})
        const view=row.locator('xpath=ancestor::*[@data-srw-view][1]')
        if(keyboard) {await row.click();assert.ok(await selected(view,expected));await row.press('Control+c')}
        else {
          await row.click({button:'right'});const action=editor.getByRole('menuitem',{name:'复制定义',exact:true});await action.waitFor()
          assert.ok(await selected(view,expected),'right-click must highlight precisely the definition being copied before invoking Copy')
          await action.click()
        }
        await page.waitForFunction(value=>window.copiedDefinition===value,expected);assert.ok(await selected(view,expected))
      }
      const localFunction=funcs.getByRole('button',{name:/of_pick.*覆盖 w_top/})
      await localFunction.click();assert.ok(await selected(funcs,'public function string of_pick (string mine)'))
      // Right-click an inherited overload while a different (local) signature is selected.
      await copy(group.getByText(/of_pick \(int x\)/),'public function int of_pick (int x)')
      await copy(funcs.getByRole('button',{name:/of_pick.*覆盖 w_top/}).locator('.world-srw-name'),'public function string of_pick (string mine)')
      await copy(group.getByText(/of_pick \(int x\)/),'public function int of_pick (int x)',true)
      await copy(sys.getByText(/classname\(\)/),'public function string classname()')
      await editor.locator('.world-srw-panes:visible .world-vscode-tab').filter({has:page.getByText('Event List',{exact:true})}).click()
      const events=editor.locator('[data-srw-view=events]:visible')
      await copy(events.getByRole('button',{name:/event ue_check/}), 'event type long ue_check (ref string value, long slot)')
      await copy(events.getByRole('button',{name:/event resize/}), 'event long resize(ulong sizetype,integer newwidth,integer newheight)')
      const sysEvents=events.locator('details').filter({has:page.locator('summary').filter({hasText:/^继承自 powerobject/})})
      await sysEvents.locator('summary').click();await copy(sysEvents.getByText('event create()',{exact:true}), 'event create()',true)
      const ancestorEvents=events.locator('details').filter({has:page.locator('summary').filter({hasText:/^继承自 w_top/})})
      await ancestorEvents.locator('summary').click();const ancestor=ancestorEvents.getByRole('button',{name:'event ue_parent (string note)',exact:true})
      await ancestor.click();await copy(ancestor,'event ue_parent (string note)')
      const localEvent=events.getByRole('button',{name:/event resize/});await localEvent.click();assert.ok(await events.isVisible())
      await localEvent.dblclick();const script=editor.locator('[data-srw-view=script]:visible');await script.waitFor();assert.match(await script.innerText(),/return 2/)
      await editor.locator('.world-srw-panes:visible .world-vscode-tab').filter({has:page.getByText('Function List',{exact:true})}).click()
      await localFunction.click();assert.ok(await funcs.isVisible());await localFunction.dblclick();await script.waitFor();assert.match(await script.innerText(),/return mine/)
      console.log('Member lists: click selects without navigation, right-click selects before Copy, inherited and system rows highlight/copy, double-click opens the exact event/function body.')
    }
    await page.close()
  }
  assert.deepEqual(calls,[90,250]);assert.deepEqual(errors,[])
  console.log('PB9 → PB25 → PB9: two catalog requests, inheritance, overridden signatures, private exclusion and persistent reuse passed.')
} finally {await browser.close()}
