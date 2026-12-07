/** Real Web-mode tab and decoder; only the fixture receives keyboard input. */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { WebSocketServer } from 'ws'
import { createServer } from 'node:http'
import { createServer as httpsServer } from 'node:https'
import { execFileSync } from 'node:child_process'
import { createNoVncRelay } from '../world-vscode-pb/novnc-relay.js'
import { browserLaunchOptions } from '../../pbpkg/tests/browser-state.js'
import { build } from '../../pbpkg/node_modules/esbuild/lib/main.js'
const root = join(import.meta.dirname, '..')
const require = createRequire(join(root, '../workflow-studio/package.json'))
const { chromium } = require('playwright-core')
const bundle = await build({ absWorkingDir: root, stdin: { resolveDir: root, contents: `
import React from 'react'; import {createRoot} from 'react-dom/client'; import {BrowserWindow} from './browser-app.js';
import css from './styles.css'; const s=document.createElement('style'); s.textContent=css;document.head.append(s);
createRoot(document.body.appendChild(document.createElement('main'))).render(React.createElement(BrowserWindow,
{rect:{x:0,y:0,w:80,h:80},state:'normal',active:true,onResizeStart:()=>()=>{}}));` },
  bundle: true, write: false, loader: { '.css': 'text' }, nodePaths: [join(root, '../workflow-studio/node_modules')] })
const browser = await chromium.launch(browserLaunchOptions())
const server = createServer((_req, res) => {res.setHeader('Content-Type', 'text/html'); res.end('<!doctype html><body>ordinary page</body>')})
await new Promise(r => server.listen(0, '127.0.0.1', r))
const origin = `http://127.0.0.1:${server.address().port}`
const fixture = new WebSocketServer({server})
const https = process.argv.includes('--https'); let tls, relay, claims = 0
try {
  const live = process.env.WORLD_NOVNC_TEST_URL
  const address = live || (`http://localhost:${server.address().port}/vnc.html?` + new URLSearchParams({ token: 'a+b/c=' }))
  const page = await browser.newPage({ignoreHTTPSErrors: https})
  if (https) {
    const pem = execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=localhost',
      '-config','-', '-keyout', '-', '-out', '-'], {encoding:'utf8', input:'[req]\ndistinguished_name=dn\n[dn]\n', stdio:['pipe','pipe','pipe']})
    const legacy = process.argv.includes('--legacy-admission')
    relay = createNoVncRelay(address, { admitConnection(req) {
      assert.ok(legacy, 'new hosts use the provided peer')
      assert.equal(req.headers.cookie, 'world-session=test')
      claims++; return {peer:{principal:{kind:'owner'}}, release:async () => { claims-- }}
    } })
    tls = httpsServer({key:pem,cert:pem}, (_req,res) => {
      res.setHeader('set-cookie','world-session=test; Secure; HttpOnly; SameSite=Strict'); res.end('<!doctype html><body></body>')
    })
    tls.on('upgrade', (req, socket, head) => {
      assert.equal(req.url, relay.path); assert.equal(req.headers.cookie, 'world-session=test')
      if (legacy) relay.handler(req,socket,head)
      else relay.handler(req,socket,head,{principal:{kind:'owner'}})
    })
    await new Promise(r => tls.listen(0,'127.0.0.1',r))
  }
  await page.goto(https ? `https://localhost:${tls.address().port}` : origin)
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  let connections = 0, keys = 0
  if (!live) fixture.on('connection', (ws, req) => {
    assert.equal(new URL(req.url, origin).pathname, '/websockify')
    assert.equal(new URL(req.url, origin).searchParams.get('token'), 'a+b/c=')
    if (https) { assert.equal(req.headers.cookie, undefined); assert.equal(req.headers['sec-websocket-protocol'],'binary') }
    connections++
    const requirePassword = connections === 2
    let step = 0, sent = false
    ws.on('message', message => {
      const bytes = Buffer.from(message)
      if (step++ === 0) ws.send(Buffer.from([1, requirePassword ? 2 : 1])) // RFB 3.8
      else if (step === 2 && requirePassword) ws.send(Buffer.alloc(16)) // password challenge
      else if (step === (requirePassword ? 3 : 2)) ws.send(Buffer.alloc(4)) // SecurityResult OK
      else if (step === (requirePassword ? 4 : 3)) {
        assert.equal(bytes[0], 1, 'shared desktop, not exclusive')
        ws.send(Buffer.from([0,64,0,48,32,24,0,1,0,255,0,255,0,255,16,8,0,0,0,0,0,0,0,1,65]))
      } else if (bytes[0] === 3 && !sent) { // FramebufferUpdate: one raw red pixel at the origin
        sent = true; ws.send(Buffer.from([0,0,0,1,0,0,0,0,0,1,0,1,0,0,0,0,255,0,0,0]))
      } else if (bytes[0] === 4) keys++
    })
    ws.send(Buffer.from('RFB 003.008\n'))
  })
  const input = page.getByRole('textbox', { name: '地址栏' })
  const go = async value => { await input.fill(value); await input.press('Enter') }
  // Transition from an existing ordinary iframe (not just an empty new tab).
  await page.route('https://example.test/**', route => route.fulfill({contentType:'text/html',body:'ordinary page'}))
  await go('https://example.test/')
  await page.frameLocator('iframe').getByText('ordinary page').waitFor()
  await go(address)
  const viewer = page.frameLocator('iframe[title="noVNC 远程桌面"]')
  const canvas = viewer.locator('#screen canvas')
  await canvas.waitFor({timeout:12000})
  await viewer.locator('#status').waitFor({ state: 'hidden', timeout: 12000 })
  const dimensions = await canvas.evaluate(c => [c.width, c.height])
  assert.ok(dimensions.every(x => x > 0))
  if (!live) {
    assert.deepEqual(dimensions, [64, 48])
    await viewer.locator('#screen canvas').evaluate(async c => {
      for (let i=0;i<100;i++) {
        if (c.getContext('2d').getImageData(0,0,1,1).data[0] === 255) return
        await new Promise(r=>setTimeout(r,20))
      }
      throw Error('fixture framebuffer not painted')
    })
    await canvas.press('a')
    // Drop a previously working connection. Refresh should connect again without another PB run.
    for (const ws of fixture.clients) ws.terminate()
    await viewer.getByText('远程桌面连接已中断。', {exact:false}).waitFor({timeout:5000})
    await page.getByRole('button', {name:'刷新',exact:true}).click()
    await viewer.getByLabel('VNC 密码').fill('fixture')
    await viewer.getByRole('button', {name:'连接',exact:true}).click()
    await viewer.locator('#status').waitFor({state:'hidden'})
    assert.equal(connections, 2); assert.ok(keys >= 2)
    await go('https://example.test/')
    await page.frameLocator('iframe').getByText('ordinary page').waitFor()
    assert.equal(await page.locator('iframe[srcdoc]').count(), 0)
    assert.equal(fixture.clients.size, 0, 'leaving the remote tab closes the socket')
    assert.equal(claims, 0, 'all legacy socket claims released after refresh and navigation')
  }
  if (https && !live) {
    const wrong = new URL(address); wrong.searchParams.set('token','other-fixture')
    await go(wrong.href)
    await viewer.getByText('noVNC 中转连接失败。', {exact:false}).waitFor({timeout:5000})
  }
  console.log(`${https ? 'HTTPS→HTTP' : 'HTTP'} Web World noVNC connected; framebuffer ${dimensions.join(' × ')}${live ? ' (live, no remote input sent)' : ', pixel + keyboard + refresh + ordinary navigation verified'}.`)
} finally { await browser.close(); relay?.dispose(); tls?.close(); fixture.close(); server.close() }
