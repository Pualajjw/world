import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const require = createRequire(join(root, '../workflow-studio/package.json'))
const { build } = require('esbuild'), { chromium } = require('playwright-core')
const fixture = await build({absWorkingDir:root, entryPoints:['tests/browser-entry.js'], bundle:true, write:false,
  format:'iife', platform:'browser', loader:{'.css':'text'}, nodePaths:[resolve(root,'../workflow-studio/node_modules')]})
const browser = await chromium.launch({headless:true, executablePath:process.env.WORLD_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'})
try {
  const page = await browser.newPage({viewport:{width:1280,height:800}, reducedMotion:'reduce'})
  page.setDefaultTimeout(7000)
  const errors = []; page.on('pageerror', e => errors.push(e.message))
  await page.route('http://localhost/world', r => r.fulfill({contentType:'text/html',body:'<!doctype html><div id="root"><div class="app-frame"><main></main><div id="overlay-root" data-shell-overlay></div></div></div>'}))
  await page.goto('http://localhost/world')
  await page.evaluate(() => {
    localStorage.setItem('dsh.world.apps','["vscode","terminal"]')
    window.__worldBuiltModules = new Map()
    window.__ModuleLoader__ = {load: def => window.__worldBuiltModules.set(def.id,def)}
    window.__worldWithoutPB = true
    window.__worldDesktopCall = op => op === 'poll' ? new Promise(()=>{}) : {}
    window.__worldBrainCall = () => ({sessionId:'session-1',setupRequired:false})
  })
  await page.addScriptTag({content:await readFile(join(root,'client.js'),'utf8')})
  await page.addScriptTag({content:fixture.outputFiles[0].text})
  const icon = id => page.locator(`[data-world-icon-id="${id}"]`)
  const task = id => page.locator(`[data-world-taskbar="${id}"]`)
  const edge = page.getByRole('button',{name:'显示桌面',exact:true})
  const visibleTasks = () => page.locator('[data-world-taskbar]:not(.is-min)').evaluateAll(nodes=>nodes.map(n=>n.dataset.worldTaskbar))
  const snapshot = () => page.evaluate(async () => {
    const frames = ['.world-window-frame','[data-world-vscode-key]'].map(s=>document.querySelector(s))
    await Promise.all(frames.flatMap(n=>n.getAnimations()).map(a=>a.finished.catch(()=>{})))
    return {active:document.body.dataset.worldActiveWindow,
    windows:frames.map(n=>{
      const r=n.getBoundingClientRect()
      return [r.x,r.y,r.width,r.height,getComputedStyle(n).zIndex,n.classList.contains('is-max')]
    })}
  })
  await icon('terminal').dblclick(); await task('terminal').click()
  await icon('dsh').dblclick({force:true}); await icon('vscode').dblclick({force:true})
  const editor=page.locator('[data-world-vscode-key]')
  await editor.getByRole('button',{name:'README.md',exact:true}).dblclick()
  await editor.locator('.world-pin-cap').click()
  await editor.getByRole('button',{name:'最大化 Visual Studio Code',exact:true}).click()
  const input=editor.getByRole('textbox',{name:'编辑 README.md',exact:true}); await input.fill('尚未保存')
  const before=await snapshot(), visible=await visibleTasks()
  assert.ok(before.windows[1][5]); assert.ok(visible.includes('dsh') && visible.some(id=>id.startsWith('vscode:')) && !visible.includes('terminal'))
  const geometry=await edge.evaluate(n=>{const b=n.getBoundingClientRect(), bar=n.closest('.world-taskbar').getBoundingClientRect();return {
    width:b.width,height:b.height,rightGap:bar.right-b.right,bottomGap:bar.bottom-b.bottom,
    corner:document.elementFromPoint(innerWidth-1,innerHeight-1)===n}})
  assert.equal(geometry.width,5); assert.equal(geometry.rightGap,0); assert.equal(geometry.bottomGap,0);assert.ok(geometry.corner)
  await page.mouse.click(1279,799)
  assert.deepEqual(await visibleTasks(),[]); assert.equal((await snapshot()).active,'desktop'); await editor.waitFor({state:'hidden'})
  assert.equal(await edge.getAttribute('aria-pressed'),'true')
  const shots=join(root,'tmp','show-desktop'); await mkdir(shots,{recursive:true})
  await page.screenshot({path:join(shots,'desktop.png')})
  await edge.click(); assert.deepEqual(await visibleTasks(),visible); assert.deepEqual(await snapshot(),before)
  assert.equal(await input.inputValue(),'尚未保存'); assert.equal(await editor.locator('.world-pin-cap').getAttribute('aria-pressed'),'true')
  await page.waitForFunction(()=>document.activeElement?.matches('.world-vscode-textarea'))
  await edge.focus(); await edge.press('Enter'); assert.deepEqual(await visibleTasks(),[])
  await task('dsh').click(); assert.deepEqual(await visibleTasks(),['dsh'])
  await edge.click(); await edge.click(); assert.deepEqual(await visibleTasks(),['dsh'])
  await page.setViewportSize({width:390,height:800}); await page.getByRole('button',{name:'返回桌面',exact:true}).waitFor()
  assert.equal(await edge.count(),0); assert.deepEqual(errors,[])
  console.log(JSON.stringify({geometry,visible,draft:'preserved',focus:'restored',shots}))
} finally { await browser.close() }
