import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { browserLaunchOptions } from '../../pbpkg/tests/browser-state.js'

/** Headless input to painted rows, with a real backend and no mocked hits. */
export async function checkPanel(source, root, query, search, editor) {
  const require = createRequire(join(source, '../workflow-studio/package.json'))
  const { chromium } = require('playwright-core'), { build } = require('esbuild')
  const bundle = await build({ absWorkingDir: source, entryPoints: ['tests/browser-entry.js'], bundle: true,
    format: 'iife', platform: 'browser', target: 'es2022', write: false,
    nodePaths: [join(source, '../workflow-studio/node_modules')], loader: { '.css': 'text' } })
  const browser = await chromium.launch(browserLaunchOptions())
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    const errors = [], calls = []
    page.on('pageerror', e => errors.push(e.message))
    await page.exposeBinding('__worldDesktopCall', () => ({ ok: true }))
    await page.exposeBinding('__worldBrainCall', () => ({ sessionId: 'session-1', setupRequired: false }))
    await page.exposeBinding('__worldWorkspaceList', async (_, payload) => ({ ok: true, value: await editor.call('list', payload) }))
    await page.exposeBinding('__worldContentSearch', async (_, payload) => {
      assert.equal(resolve(payload.root), resolve(root))
      const value = await search.call('find', payload); calls.push(value)
      return { ok: true, value }
    })
    await page.route('http://127.0.0.1/world-pbl-search', r => r.fulfill({ contentType: 'text/html', body:
      '<html><style>body{margin:0}#root{width:100vw;height:100vh}.app-frame{height:100%;position:relative}</style><div id="root"><div class="app-frame"><main id="host-ui"></main><div id="overlay-root" data-shell-overlay></div></div></div></html>' }))
    await page.goto('http://127.0.0.1/world-pbl-search')
    await page.evaluate(() => localStorage.setItem('dsh.world.apps', JSON.stringify(['vscode'])))
    await page.addScriptTag({ content: bundle.outputFiles[0].text })
    await page.evaluate(root => { const t = window.__worldTesting; t.sessionRows['session-1'].cwd = root; t.switchMain('session-1') }, root)
    await page.locator('[data-world-icon-id="vscode"]').dblclick()
    await page.getByRole('button', { name: '搜索', exact: true }).click()
    const input = page.getByRole('textbox', { name: '搜索工作区中的文本' })
    let expected
    for (let run = 0; run < 4; run++) {
      await input.fill('')
      await input.evaluate(node => node.addEventListener('input', () => {
        const started = performance.now(), panel = node.closest('.world-vscode-search')
        window.searchPaint = new Promise(done => {
          const observer = new MutationObserver(() => {
            if (!panel.querySelector('.world-vscode-search-hit') || panel.querySelector('.world-vscode-search-spin')) return
            observer.disconnect()
            requestAnimationFrame(() => requestAnimationFrame(() => done(Math.round(performance.now() - started))))
          })
          observer.observe(panel, { childList: true, subtree: true, characterData: true })
        })
      }, { capture: true, once: true }))
      await input.fill(query)
      if (run === 2) await input.press('Enter')
      await page.locator('.world-vscode-search-hit').first().waitFor()
      const ms = await page.evaluate(() => window.searchPaint)
      const result = calls.at(-1)
      assert.ok(result && !result.truncated && !result.skipped)
      assert.equal(await page.locator('.world-vscode-search-hit').count(), result.total)
      if (expected) assert.deepEqual(result.files, expected); else expected = result.files
      assert.equal(calls.length, run + 1); assert.deepEqual(errors, [])
      console.log(JSON.stringify({ run: run + 1, panelMs: ms, backendMs: result.tookMs, files: result.fileCount, lines: result.total, scanned: result.scanned }))
      if (process.env.WORLD_SEARCH_EXPECT_LINES) assert.equal(result.total, Number(process.env.WORLD_SEARCH_EXPECT_LINES))
      if (process.env.WORLD_SEARCH_PANEL_MAX_MS) assert.ok(ms < Number(process.env.WORLD_SEARCH_PANEL_MAX_MS), `${ms} ms outside panel budget`)
    }
  } finally { await browser.close() }
}
