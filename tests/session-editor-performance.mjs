/** Session list projections can change while the foreground editor has no new data. */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..'), require = createRequire(join(root, '../workflow-studio/package.json'))
const { build } = require('esbuild'), { chromium } = require('playwright-core')
// With WORLD_SESSION_CLIENT, exercise that built/installed bundle against the same host fixture.
const client = process.env.WORLD_SESSION_CLIENT
const plugins = !client ? [] : [{ name: 'packaged-world', setup(build) {
  build.onResolve({ filter: /^\.\.\/client-src\.js$/ }, args => args.importer.endsWith('browser-entry.js')
    ? { path: 'world', namespace: 'session-profile' } : undefined)
  build.onLoad({ filter: /.*/, namespace: 'session-profile' }, () => ({ contents:
    `export const {apply} = window.worldFactory(name => window.worldModules[name])` }))
} }]
// Count shell renders, not DOM edits: React can rebuild the whole window and commit no visible changes.
const bundle = await build({ stdin: { resolveDir: root, contents: `import React from 'react'
  import * as ReactDOM from 'react-dom'
  window.worldModules = { react: React, 'react-dom': ReactDOM }
  const create = React.createElement
  React.createElement = function(type, props) {
    if (props?.['data-world-vscode-key']) window.editorRenders++
    return create.apply(this, arguments)
  }
  import('./tests/browser-entry.js')` }, plugins, bundle: true, write: false, format: 'iife', platform: 'browser', target: 'es2022',
  define: { 'process.env.NODE_ENV': '"production"' }, loader: { '.css': 'text' }, nodePaths: [join(root, '../workflow-studio/node_modules')] })
const browser = await chromium.launch({ executablePath: process.env.WORLD_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 950 } }), errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('http://127.0.0.1/session-profile', route => route.fulfill({ contentType: 'text/html', body:
    '<!doctype html><html style="--dsh-windows-titlebar-height:40px"><style>body{margin:0}#root{height:100vh;width:100vw}</style><div id="root"><div class="app-frame"><main id="host-ui"></main><div data-shell-overlay id="overlay-root"></div></div></div></html>' }))
  await page.goto('http://127.0.0.1/session-profile')
  await page.evaluate(() => {
    window.editorRenders = 0
    window.__worldDesktopCall = op => op === 'poll' ? new Promise(() => {}) : {}
    window.__worldBrainCall = () => ({ sessionId: 'session-1', setupRequired: false })
  })
  if (client) {
    await page.evaluate(() => { window.__ModuleLoader__ = { load: ({ factory }) => { window.worldFactory = factory } } })
    await page.addScriptTag({ path: client })
  }
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  await page.locator('[data-world-icon-id="vscode"]').dblclick()
  const editor = page.locator('.world-vscode-window')
  await editor.getByRole('button', { name: 'src', exact: true }).click()
  await editor.getByRole('button', { name: 'main.js', exact: true }).dblclick()
  const input = editor.getByRole('textbox', { name: '编辑 main.js', exact: true })
  await input.fill('const unsaved = 1'); await input.focus()
  await page.waitForTimeout(500)
  const cdp = await page.context().newCDPSession(page); await cdp.send('Performance.enable')
  const scriptMs = async () => (await cdp.send('Performance.getMetrics')).metrics.find(m => m.name === 'ScriptDuration').value * 1000
  const results = []
  for (const active of [false, true]) {
    const start = await scriptMs()
    const renders = await page.evaluate(async active => {
      const { sessionRows, publishSessions, conversation } = window.__worldTesting
      const frame = () => new Promise(requestAnimationFrame)
      window.editorRenders = 0
      for (let i = 1; i <= 80; i++) {
        if (active) {
          sessionRows['session-1'] = { ...sessionRows['session-1'], running: i < 80, updatedAt: i + 1 }
          publishSessions()
          conversation.setMessages('session-1', [{ id: 'reply', role: 'assistant', text: `reply ${i}` }])
        }
        await frame()
      }
      await frame(); return window.editorRenders
    }, active)
    results.push({ mode: active ? 'running' : 'idle', renders, scriptMs: Math.round(await scriptMs() - start) })
  }
  console.log(JSON.stringify(results))
  assert.equal(await page.locator('[data-fixture-message="reply"]').textContent(), 'assistant: reply 80')
  assert.equal(await input.inputValue(), 'const unsaved = 1')
  assert.ok(await input.evaluate(e => e === document.activeElement))
  // Type into the real editor while the native fixture is still receiving updates.
  await input.press('End')
  await Promise.all([page.evaluate(async () => {
    for (let i = 0; i < 20; i++) {
      window.__worldTesting.publishSessions()
      window.__worldTesting.conversation.setMessages('session-1', [{ id: 'reply', role: 'assistant', text: `typing ${i}` }])
      await new Promise(requestAnimationFrame)
    }
  }), input.pressSequentially('2345', { delay: 20 })])
  assert.equal(await input.inputValue(), 'const unsaved = 12345')

  // Genuine switches and cwd changes still reach NEW windows, without rebinding the first one.
  const newWindow = async (id, cwd) => {
    await page.evaluate(async ({ id, cwd }) => {
      const { sessionRows, switchMain } = window.__worldTesting
      sessionRows['session-1'] = { ...sessionRows['session-1'], retainedBy: {} }
      sessionRows[id] = { ...sessionRows[id], id, cwd, retainedBy: { mainView: 1 } }
      switchMain(id)
      localStorage.removeItem('dsh.world.vscode.folders') // exercise the main cwd, not the recent-folder override
      await new Promise(requestAnimationFrame)
    }, { id, cwd })
    await page.locator('[data-world-icon-id="vscode"]').dispatchEvent('dblclick')
    await page.waitForFunction(({ id, cwd }) => {
      const wins = JSON.parse(localStorage.getItem('dsh.world.desktop-session.v1') || '{}').windows || []
      return wins.some(w => w.session === id && w.root === cwd) && wins.some(w => w.session === 'session-1' && w.root === '/workspace')
    }, { id, cwd })
  }
  await newWindow('second', '/other')
  await newWindow('second', '/moved')

  // A title-only notification still reaches the assistant caption even when the main binding is unchanged.
  await page.locator('[data-world-control-button]').click()
  await page.locator('.world-control-session').waitFor()
  await page.evaluate(() => {
    const t = window.__worldTesting
    t.sessionRows['session-1'] = { ...t.sessionRows['session-1'], title: 'Renamed assistant' }; t.publishSessions()
  })
  await page.locator('.world-control-session', { hasText: 'Renamed assistant' }).waitFor()
  assert.deepEqual(errors, [])
  assert.ok(results[1].renders <= results[0].renders + 2, 'unrelated session notifications must not keep rebuilding VSCode')
} finally { await browser.close() }
