import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export async function checkReplaceDraft(browser, bundleText) {
  for (const scenario of ['typing', 'clean', 'dirty', 'stale', 'pages']) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    let opens = 0, release
    const original = scenario === 'clean' ? 'value value value\n' : 'const value = 1\n'
    const replaced = original.replaceAll('value','next')
    const draft = 'const value = 1\n// 重读期间新输入，必须保留\n'
    try {
      await page.addInitScript(() => localStorage.setItem('dsh.world.apps', JSON.stringify(['vscode'])))
      await page.exposeBinding('__worldDesktopCall', () => ({ ok: true }))
      await page.exposeBinding('__worldBrainCall', () => ({ sessionId: 'session-1', setupRequired: false }))
      await page.exposeBinding('__worldSourceOpen', (_source, payload) => {
        opens++
        const response = { ok: true, value: { path: payload.path, source: opens === 1 ? original : replaced,
          version: opens === 1 ? 'v1' : 'v2', eol: 'LF', bom: false } }
        if (scenario === 'typing' && opens === 2) return new Promise(resolve => { release = () => resolve(response) })
        return response
      })
      await page.route('http://127.0.0.1/world-replace-fixture', route => route.fulfill({ contentType: 'text/html', body:
        '<!doctype html><html style="--dsh-windows-titlebar-height:40px"><head><style>body{margin:0}#root{height:100vh;width:100vw}.app-frame{position:relative;height:100%}#host-ui{position:absolute;inset:40px 0 0}</style></head><body><div id="root"><div class="app-frame"><main id="host-ui"></main><div id="overlay-root" data-shell-overlay></div></div></div></body></html>' }))
      await page.goto('http://127.0.0.1/world-replace-fixture')
      await page.addScriptTag({ content: bundleText })
      await page.locator('.world-start-button').click()
      await page.locator('[data-world-app-card="vscode"] .world-app-open').click()
      await page.getByRole('button', { name: 'src', exact: true }).click()
      await page.getByRole('button', { name: 'main.js', exact: true }).click()
      const editor = page.locator('.world-vscode-textarea')
      await editor.waitFor()
      assert.equal(await editor.inputValue(), original)
      if (scenario === 'pages') await editor.fill('pageNeedle '.repeat(125))
      if (['dirty','stale'].includes(scenario)) await editor.fill(draft + '// only_in_draft')
      await page.getByRole('button', { name: '搜索', exact: true }).click()
      await page.locator('.world-vscode-search-input').fill(scenario === 'pages' ? 'pageNeedle' : ['dirty','stale'].includes(scenario) ? 'only_in_draft' : 'value')
      await page.locator('.world-vscode-search-file').first().waitFor()
      await page.getByRole('button', { name: '切换替换', exact: true }).click()
      await page.locator('.world-vscode-search-box.is-replace input').fill('next')
      if (scenario === 'pages') {
        const group=page.locator('.world-vscode-search-file').first(), rows=group.locator('.world-vscode-search-hit')
        await group.getByRole('button',{name:'下一页'}).click(); await group.getByText('51–100 / 125').waitFor()
        await group.getByRole('button',{name:'下一页'}).click(); await group.getByText('101–125 / 125').waitFor()
        assert.equal(await rows.count(),25); await rows.last().click()
        assert.equal(await editor.evaluate(n=>n.selectionStart),124*'pageNeedle '.length)
        await group.getByRole('button',{name:'上一页'}).click(); await group.getByText('51–100 / 125').waitFor()
        assert.equal(await rows.count(),50)
        assert.equal(await page.evaluate(()=>window.__worldTesting.calls.filter(c=>c.method==='world-vscode-search/find').length),1)
        assert.deepEqual(errors,[]);continue
      }
      if (scenario === 'stale') {
        await editor.fill(draft+'// only_in_draft changed again')
        await page.locator('.world-vscode-search-file-replace').first().click()
        await page.locator('.world-vscode-search-notice').filter({hasText:'草稿已变化'}).waitFor()
        assert.equal(await editor.inputValue(),draft+'// only_in_draft changed again'); assert.deepEqual(errors,[]);continue
      }
      if (scenario === 'clean') {
        await page.evaluate(() => {
          window.__worldContentSearch = async ({query,exclude}) => {
            if (exclude === '*.tmp') await new Promise(done => { window.__finishSearch = done })
            const paths = exclude === '*.md' ? ['src/main.js'] : ['src/main.js','README.md']
            const files = paths.map(path => {
              const cols = path === 'src/main.js' ? [0,6,12] : [0]
              return {path,count:cols.length,matches:cols.map(column => ({line:1,column,text:'value value value',ranges:[[column,column+query.length]]}))}
            })
            return {ok:true,value:{query,files,total:files.reduce((n,f) => n+f.count,0),fileCount:files.length}}
          }
        })
        const exclude = page.getByRole('textbox', {name:'排除文件'})
        await exclude.fill('*.tmp'); await page.waitForFunction(() => !!window.__finishSearch)
        await exclude.fill('*.md'); await exclude.press('Enter')
        await page.locator('.world-vscode-search-summary').filter({hasText:'3 个结果'}).waitFor()
        await page.locator('.world-vscode-search-hit').nth(2).click()
        assert.equal(await editor.evaluate(n => n.selectionStart),12)
        await page.evaluate(() => window.__finishSearch())
        await page.getByRole('button', {name:'全部替换',exact:true}).click()
        assert.match(await page.locator('[data-world-confirm-card]').innerText(),/共 3 处/)
        await page.locator('[data-world-confirm] [data-role="confirm"]').click()
        await page.locator('.world-vscode-search-notice').filter({hasText:'已替换'}).waitFor()
        assert.deepEqual(await page.evaluate(() => {
          const {paths,exclude,expected} = window.__worldTesting.calls.find(c => c.method === 'world-vscode-search/replace').payload
          return {paths,exclude,expected}
        }), {paths:['src/main.js'],exclude:'*.md',expected:[['src/main.js',3]]})
      } else await page.locator('.world-vscode-search-file-replace').first().click()
      if (scenario === 'typing') {
        // Wait for the actual reload request, not an arbitrary network delay.
        await page.waitForFunction(() => window.__worldTesting.calls.filter(call => call.method === 'world-vscode-source/open').length === 2)
        assert.equal(typeof release, 'function')
        await editor.fill(draft)
        release()
      }
      if (scenario === 'dirty') {
        await page.locator('.world-vscode-search-notice').filter({hasText:'1 个未保存草稿'}).waitFor()
        assert.equal(await page.evaluate(()=>window.__worldTesting.calls.some(c=>c.method === 'world-vscode-source/save')),false)
        assert.equal(opens, 1, 'already-dirty files are not reloaded')
        assert.equal(await page.evaluate(() => window.__worldTesting.calls.filter(call => call.method === 'world-vscode-search/replace').length), 0)
      } else {
        await page.locator('.world-vscode-search-notice').filter({ hasText: '已替换' }).waitFor()
        assert.equal(opens, 2)
      }
      assert.equal(await editor.inputValue(), scenario === 'clean' ? replaced : scenario === 'dirty' ? draft + '// next' : draft,
        'replacement reload must never overwrite an unsaved draft')
      if (scenario === 'typing') {
        assert.equal(await page.locator('.world-vscode-tab.active').evaluate(node => node.classList.contains('is-dirty')), true, 'new input must remain an unsaved draft')
        assert.match(await page.locator('.world-vscode-search-notice').innerText(), /读取期间.*已保留草稿/u)
        await page.getByRole('button', { name: '资源管理器', exact: true }).click()
        await page.getByRole('button', { name: 'README.md', exact: true }).click()
        await page.getByRole('tab', { name: /main.js/u }).click()
        assert.equal(await editor.inputValue(), draft, 'switching tabs must retain the actual stored draft')
      }
      if (scenario === 'clean') {
        await page.getByRole('textbox',{name:'排除文件'}).fill('')
        await page.locator('.world-vscode-search-summary').filter({hasText:'4 个结果'}).waitFor()
      }
      assert.deepEqual(errors, [])
    } finally { await page.close() }
  }
  console.log('Replace draft passed: clean tabs reload, typing during delayed reload is retained with warning, matches unique to a draft are replaced without any disk write.')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = fileURLToPath(new URL('../', import.meta.url))
  let build
  try { ({ build } = await import('esbuild')) }
  catch { ({ build } = await import('../../pbpkg/node_modules/esbuild/lib/main.js')) }
  const require = createRequire(new URL('../../workflow-studio/package.json', import.meta.url))
  const { chromium } = require('playwright-core')
  const bundle = await build({ absWorkingDir: root, entryPoints: ['tests/browser-entry.js'], bundle: true,
    format: 'iife', platform: 'browser', target: 'es2022', write: false,
    nodePaths: [join(root, '../workflow-studio/node_modules')], loader: { '.css': 'text' } })
  const browser = await chromium.launch({ executablePath: process.env.WORLD_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true })
  try { await checkReplaceDraft(browser, bundle.outputFiles[0].text) }
  finally { await browser.close() }
}
