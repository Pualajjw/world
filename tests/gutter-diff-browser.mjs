import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

// Exercise the production dialog with both sides present, blank lines and a wide offscreen line.
// Measure without walking offscreen text or forcing its layout in the timed interval.
const root = join(import.meta.dirname, '..'), require = createRequire(join(root, '../workflow-studio/package.json'))
const { build } = require('esbuild'), { chromium } = require('playwright-core')
const bundle = await build({ stdin: { resolveDir: root, contents: `
  import React from 'react'; import {createRoot} from 'react-dom/client'
  import {GutterDiffDialog} from './vscode-git-gutter.js'; import css from './styles.css'
  document.head.appendChild(document.createElement('style')).textContent = css
  const host = createRoot(document.querySelector('main')), trigger = document.querySelector('button')
  const change = window.fixture, close = () => host.render(null)
  trigger.onclick = () => host.render(React.createElement(GutterDiffDialog,{details:{change,trigger},onClose:close}))` },
  bundle: true, write: false, format: 'iife', platform: 'browser', target: 'es2022',
  define: { 'process.env.NODE_ENV': '"production"' }, loader: { '.css': 'text' }, nodePaths: [join(root, '../workflow-studio/node_modules')] })
const browser = await chromium.launch({ executablePath: process.env.WORLD_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } }), errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.setContent('<button>Open diff</button><main></main>')
  await page.evaluate(() => {
    window.skipped = new WeakMap()
    document.addEventListener('contentvisibilityautostatechange', e => window.skipped.set(e.target,e.skipped), true)
    const before = Array.from({ length: 10000 }, (_, i) => `old ${i}`), after = Array.from({ length: 10000 }, (_, i) => `新内容 ${i}`)
    after[510] = ''; after[511] = ''; after[512] = ''; after[513] = ''; after[9980] = 'long-line:' + '长'.repeat(800)
    after[9999] = ''; window.fixture = { from: 7, to: 10006, kind: 'modified', oldLine: 5, newLine: 7, before, after }
  })
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  const open = page.getByText('Open diff'), dialog = page.locator('[data-world-gutter-diff]'), scroll = dialog.locator('.world-vscode-diff-scroll')
  const settle = () => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))
  for (const [width, height] of [[1200, 800], [390, 844]]) {
    await page.setViewportSize({width,height}); await open.click(); await dialog.waitFor(); await settle()
    // Check actual skipped chunks, not just a CSS declaration. Scrolling must cover every logical line.
    const geometry = await scroll.evaluate(node => {
      const rows = node.firstElementChild, style = getComputedStyle(rows), chunks = [...rows.querySelectorAll('.world-vscode-diff-text > span')]
      return { line: parseFloat(style.lineHeight), content: node.scrollHeight - parseFloat(style.paddingBottom),
        chunks: chunks.length, visible: chunks.filter(n => !window.skipped.get(n)).length }
    })
    assert.equal(geometry.content, 20000 * geometry.line); assert.ok(geometry.visible > 0 && geometry.visible < geometry.chunks / 2, JSON.stringify(geometry))
    await scroll.evaluate(n => { n.scrollTop = n.scrollHeight }); await settle()
    const end = await scroll.evaluate(node => {
      const row = node.querySelector('.is-add'), text = row.querySelector('.world-vscode-diff-text'), numbers = row.querySelector('.world-vscode-diff-num')
      const r = text.lastElementChild.getBoundingClientRect(), num = numbers.lastElementChild.getBoundingClientRect()
      return { y: r.bottom, numberY: num.bottom, bottom: node.getBoundingClientRect().bottom,
        number: numbers.lastElementChild.textContent.split('\n').at(-1), wide: node.scrollWidth > node.clientWidth }
    })
    assert.equal(end.y, end.numberY); assert.ok(end.y <= end.bottom + 1); assert.equal(end.number,'10006'); assert.ok(end.wide, 'offscreen wide line must be horizontally scrollable')
    await scroll.evaluate(n => { n.scrollLeft = n.scrollWidth }); await settle(); assert.ok(await scroll.evaluate(n => n.scrollLeft > 0))
    await scroll.evaluate(n => { n.scrollLeft = 0 }); await settle()
    // Native selection of the source column must preserve every newline (even at chunk boundaries).
    const selection = await scroll.evaluate(node => {
      const range = document.createRange(); range.selectNodeContents(node.querySelector('.is-add .world-vscode-diff-text'))
      const s = getSelection(); s.removeAllRanges(); s.addRange(range); const text = s.toString(), expected = window.fixture.after.join('\n'); s.removeAllRanges()
      return { matches: text === expected, length: text.length, expectedLength: expected.length }
    })
    assert.ok(selection.matches, JSON.stringify(selection))
    if (width === 1200) { await mkdir(join(root,'tmp/performance'),{recursive:true}); await dialog.screenshot({path:join(root,'tmp/performance/gutter-diff-tail.png')}) }
    await page.keyboard.press('Escape'); await dialog.waitFor({state:'detached'}); assert.ok(await open.evaluate(b => document.activeElement === b))
    console.log({width,height,...geometry,...end})
  }
  assert.deepEqual(errors, [])
} finally { await browser.close() }
