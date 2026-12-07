/** An isolated real Electron app on DSH's privileged origin, never the user's desktop or clipboard. */
import {mkdtemp,writeFile,readFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import assert from 'node:assert/strict'
import {createLocalFileTickets} from '../vscode-file-tickets.js'
const dir=await mkdtemp(join(tmpdir(),'world-file-renderer-')), tickets=createLocalFileTickets()
try {
 const client=(await readFile(new URL('../vscode-file-client.js',import.meta.url),'utf8')).replaceAll('export function','function').replaceAll('export async function','async function')
 const ok=await tickets.prepare(()=> 'test receipt'), bad=await tickets.prepare(()=> {throw Error('not visible')})
 const script=`${client}; (async()=>{document.documentElement.dataset.platform='win32';if(fileActionPlatform()!=='win32')throw Error('native detection');const msg=await redeemFileAction(${JSON.stringify(ok)});try{await redeemFileAction(${JSON.stringify(bad)})}catch(e){return [msg,e.message]}throw Error('failed reveal did not surface')})()`
 await writeFile(join(dir,'preload.cjs'),`require('electron').contextBridge.exposeInMainWorld('dshDesktop',{deviceInfo:()=>''})`)
 await writeFile(join(dir,'main.cjs'),`const {app,BrowserWindow,protocol}=require('electron'),path=require('path');app.setPath('userData',path.join(__dirname,'profile'));protocol.registerSchemesAsPrivileged([{scheme:'dsh-app',privileges:{standard:true,secure:true,supportFetchAPI:true,corsEnabled:true,stream:true,codeCache:true}}]);app.whenReady().then(async()=>{protocol.handle('dsh-app',()=>new Response('<!doctype html><html></html>',{headers:{'Content-Type':'text/html'}}));const w=new BrowserWindow({show:false,webPreferences:{preload:path.join(__dirname,'preload.cjs')}});await w.loadURL('dsh-app://app/');const result=await w.webContents.executeJavaScript(${JSON.stringify(script)});require('fs').writeFileSync(path.join(__dirname,'result.json'),JSON.stringify(result));app.quit()}).catch(e=>{console.error(e);app.exit(1)})`)
 const env={...process.env};delete env.ELECTRON_RUN_AS_NODE
 await promisify(execFile)(process.env.WORLD_ELECTRON_BINARY,[join(dir,'main.cjs')],{env,windowsHide:true,timeout:28000})
 assert.deepEqual(JSON.parse(await readFile(join(dir,'result.json'),'utf8')),['test receipt','not visible']);console.log('Hidden Electron: dsh-app://app redeemed loopback action and surfaced unconfirmed reveal.')
} finally {tickets.dispose()}
