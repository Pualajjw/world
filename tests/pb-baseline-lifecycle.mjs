// Exercise close/reopen/switch in one real browser storage context, including overlapping windows.
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {resolve} from 'node:path'
const dir=resolve(import.meta.dirname,'..'),req=createRequire(resolve(dir,'../workflow-studio/package.json'))
const entry=`import React from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';import {usePbBaseline} from './vscode-pb-baseline.js';
 const app=createRoot(document.body.appendChild(document.createElement('main')));window.calls=[];
 const rpc={call:async(_,method,{root})=>{const op=method.split('/').at(-1); calls.push(op+':'+root);return {ok:true,value:{id:op==='commit' ? root+'-committed' : root,canUndo:op==='commit',files:[]}}}};
 function Window({root,bound}){const b=usePbBaseline({rpc,sessionId:'s',root,project:root==='plain'?null:{id:root},enabled:true,bound});return React.createElement('button',{onClick:()=>b.changeHead('commit')},b.id || 'loading')}
 window.draw=rows=>flushSync(()=>app.render(rows.map(([key,root,bound])=>React.createElement(Window,{key,root,bound}))));`
const bundle=await req('esbuild').build({stdin:{contents:entry,resolveDir:dir},bundle:true,write:false,format:'iife',nodePaths:[resolve(dir,'../workflow-studio/node_modules')]})
const browser=await req('playwright-core').chromium.launch({headless:true,executablePath:process.env.WORLD_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'})
try {
 const page=await browser.newPage();await page.route('http://localhost/test',r=>r.fulfill({body:'<body></body>',contentType:'text/html'}));await page.goto('http://localhost/test');await page.addScriptTag({content:bundle.outputFiles[0].text})
 const draw=(...rows)=>page.evaluate(rows=>window.draw(rows),rows), calls=()=>page.evaluate(()=>window.calls)
 await draw(['1','A']);await draw();await draw(['2','A']);assert.deepEqual(await calls(),['open:A','open:A'])
 await draw(['2','A','git']);await draw(['2','A']);assert.deepEqual((await calls()).slice(-1),['open:A'])
 await draw(['2','B']);assert.deepEqual((await calls()).slice(-2),['forget:A','open:B'])
 await draw(['2','B'],['3','C']);assert.ok(!(await calls()).includes('forget:B'))
 await draw(['3','C']);await draw();await draw(['4','plain']);assert.ok(!(await calls()).includes('forget:C'))
 await draw(['4','D','git']);assert.equal((await calls()).at(-1),'forget:C');assert.ok(!(await calls()).includes('open:D'))
 await draw(['4','E'],['5','E']);await page.waitForFunction(()=>document.querySelectorAll('button')[1]?.textContent==='E')
 await page.locator('button').first().click();await page.waitForFunction(()=>[...document.querySelectorAll('button')].every(b=>b.textContent==='E-committed'))
 console.log('Browser lifecycle: retain on close/reopen/bind; release on PB project switch; independent live windows passed.')
}finally{await browser.close()}
