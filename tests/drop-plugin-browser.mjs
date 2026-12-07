/** A browser File has no host path; exercise native drop events, upload, cancel, confirm and the actual Host service. */
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { gzipSync } from 'node:zlib'
import { createDropInstaller } from '../drop-installer.js'

const root = join(import.meta.dirname, '..'), require = createRequire(join(root, '../workflow-studio/package.json'))
const { build } = require('esbuild'), { chromium } = require('playwright-core')
const bundle = await build({ absWorkingDir: root, entryPoints: ['tests/browser-entry.js'], bundle:true, platform:'browser',
  format:'iife', target:'es2022', write:false, define:{'process.env.NODE_ENV':'"production"'}, loader:{'.css':'text'}, nodePaths:[join(root,'../workflow-studio/node_modules')] })
const cache = await mkdtemp(join(tmpdir(), 'world-browser-drop-')), browser = await chromium.launch({
  executablePath:process.env.WORLD_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless:true })
try {
  const page = await browser.newPage(), calls = [], uploads = []
  const service = createDropInstaller({get:()=>({inspect:async()=>({status:'accepted'}),
    installBundle:async(_spec,opts)=>{calls.push(opts);return {application:'restart-required'}}})}, cache)
  await page.route('**/api/world-drop-plugin/upload',async route=>{
    const bytes=route.request().postDataBuffer(); uploads.push(bytes)
    const review=await service.upload(new Request(route.request().url(),{method:'POST',headers:route.request().headers(),body:bytes}))
    await route.fulfill({status:review.status,contentType:'application/json',body:await review.text()})
  })
  await page.exposeBinding('__worldDropCall',async(_,op,args)=>({ok:true,value:await service.call(op,args)}))
  await page.route('http://127.0.0.1/drop',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><div id="root"><div class="app-frame"><main id="host-ui"></main><div id="overlay-root" data-shell-overlay></div></div></div>'}))
  await page.goto('http://127.0.0.1/drop')
  await page.evaluate(()=>{
    window.__worldDesktopCall = op => op === 'poll' ? new Promise(()=>{}) : {}
    window.__worldBrainCall = () => ({sessionId:'session-1',setupRequired:false})
  })
  await page.addScriptTag({content:bundle.outputFiles[0].text});await page.locator('.world-wall').waitFor()
  const header = Buffer.alloc(512), data = Buffer.from(JSON.stringify({name:'@test/example',version:'1.2.3',dsh:{bundle:{patch:'./patch.yml'}}}))
  header.write('package/package.json');header.write(data.length.toString(8).padStart(11,'0'),124);header[156]=48
  const bytes = gzipSync(Buffer.concat([header,data,Buffer.alloc(1536-data.length)]))
  const drop = selector => page.evaluate(({selector,bytes})=>{
    const dt=new DataTransfer(); dt.items.add(new File([new Uint8Array(bytes)],'renamed.tgz'))
    const node=document.querySelector(selector); for(const type of ['dragenter','dragover','drop']) node.dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer:dt}))
  },{selector,bytes:[...bytes]})
  await drop('#host-ui');assert.equal(uploads.length,0)
  const dialog=page.getByRole('alertdialog',{name:'安装 DSH 插件'})
  await drop('.world-wall');await dialog.getByText('安装 @test/example v1.2.3？').waitFor(); await dialog.getByRole('button',{name:'取消'}).click()
  assert.equal(calls.length,0)
  await drop('.world-wall');await dialog.getByRole('button',{name:'安装',exact:true}).click()
  await page.locator('.world-toast').filter({hasText:'已安装 @test/example v1.2.3，请重启 DSH 生效'}).waitFor()
  assert.equal(calls.length,1);assert.deepEqual(calls[0].expected,{name:'@test/example',version:'1.2.3'});assert.equal(uploads.length,2)
  console.log('Web TGZ drop passed: no native path, chat untouched, cancel, confirm, expected identity and restart notice.')
} finally {await browser.close(); await rm(cache,{recursive:true,force:true})}
