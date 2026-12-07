import assert from 'node:assert/strict'
import { join } from 'node:path'

// Real HTML drags: start with both files in one strip, then reposition the whole
// group around the other one. A drop on a child's bottom strip must still split.
export async function checkPainterGroupDrag(page, editor, shots) {
  for (const [first, second, edges] of [
    ['w_drag.srw', 'uo_drag.sru', ['right', 'bottom']],
    ['d_test.srd', 'm_test.srm', ['left', 'top']],
  ]) {
    const open = async name => {
      await editor.getByRole('button', { name, exact: true }).dblclick()
      const tab = editor.locator('[data-parent-tab]').filter({ hasText: name })
      const id = await tab.getAttribute('data-parent-tab')
      const body = editor.locator(`[data-parent-content="${id}"]`)
      await body.locator('[data-srw-view]').first().waitFor()
      const pane = editor.locator('.world-vscode-pane:not([data-world-scope])').filter({ has: page.locator(`[data-parent-tab="${id}"]`) })
      const layout = () => body.locator(':scope > .world-vscode-pane').evaluateAll(nodes => nodes.map(p => [
        p.style.cssText, p.querySelector('.world-vscode-tabs').dataset.worldActive,
        [...p.querySelectorAll('[role=tab]')].map(t => t.dataset.tabId),
      ]))
      return { tab, body, pane, layout, before: await layout() }
    }
    const a = await open(first), b = await open(second)
    for (const [i, edge] of edges.entries()) {
      const [source, target] = i ? [b, a] : [a, b]
      const start = await source.tab.boundingBox(), end = await target.body.boundingBox()
      const x = end.x + (edge === 'left' ? 16 : edge === 'right' ? end.width - 16 : end.width * .4)
      const y = end.y + (edge === 'top' ? 4 : edge === 'bottom' ? end.height - 4 : end.height / 2)
      await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2)
      await page.mouse.down(); await page.mouse.move(x, y, { steps: 12 }); await page.mouse.move(x, y)
      try { await target.pane.locator(`:scope > .world-vscode-pane-preview.is-${edge}`).waitFor({ timeout: 3000 }) }
      finally { await page.mouse.up() }
      const s = await source.pane.boundingBox(), t = await target.pane.boundingBox()
      const horizontal = edge === 'left' || edge === 'right'
      const [before, after] = edge === 'left' || edge === 'top' ? [s, t] : [t, s]
      const axis = horizontal ? 'x' : 'y', size = horizontal ? 'width' : 'height'
      assert.ok(Math.abs(after[axis] - (before[axis] + before[size])) < 1, `panes are adjacent: ${edge}`)
      assert.ok(Math.abs(s[size] - t[size]) < 1, `split halves: ${edge}`)
      assert.deepEqual(await a.layout(), a.before); assert.deepEqual(await b.layout(), b.before)
      console.log(`Painter group ${edge}:`, JSON.stringify([s, t]))
      await editor.screenshot({ path: join(shots, `groups-${edge}.png`) })
    }
    // The outer strip still merges whole tabs rather than nesting the two groups.
    await a.tab.dragTo(b.tab)
    assert.equal(await editor.locator('.world-vscode-pane:not([data-world-scope])').count(), 1)
    await a.tab.getByRole('button').click(); await b.tab.getByRole('button').click()
  }
}

export async function checkPainterPanes(page, editor, shots) {
  await editor.getByRole('button', {name: 'w_drag.srw', exact: true}).dblclick()
  const body = editor.locator('.world-srw-panes'), panes = body.locator(':scope > [data-world-pane]')
  await body.getByRole('tab', {name: /^open/}).click()
  await body.getByRole('tab', {name: /^Control List/}).click()
  const codePane = panes.filter({has: page.locator('[data-srw-view=script]')})
  const controlsPane = panes.filter({has: page.locator('[data-srw-view=controls]')})
  const input = codePane.getByRole('textbox', {name: '编辑 w_dk.open'})
  const draft = 'return 123 // unsaved pane test'
  await input.fill(draft)
  const snapshot = pane => pane.getByRole('tab').evaluateAll(tabs => tabs.map(t => [t.dataset.tabId, t.ariaSelected]))
  const code = await snapshot(codePane), controls = await snapshot(controlsPane)
  const sizes = {}
  for (const edge of ['top', 'right', 'bottom', 'left']) {
    const grip = await controlsPane.getByRole('button', {name:'拖动分栏'}).boundingBox(), target = await codePane.boundingBox()
    const x = target.x + (edge === 'left' ? 16 : edge === 'right' ? target.width - 4 : target.width / 2)
    const y = target.y + (edge === 'top' ? 8 : edge === 'bottom' ? target.height - 8 : target.height / 2)
    await page.mouse.move(grip.x + grip.width/2, grip.y + grip.height/2)
    await page.mouse.down(); await page.mouse.move(x, y, {steps: 6})
    try { await codePane.locator(`:scope > .world-vscode-pane-preview.is-${edge}`).waitFor({timeout: 3000}) }
    finally { await page.mouse.up() }
    const a = await controlsPane.boundingBox(), b = await codePane.boundingBox()
    const [axis, size] = ['left','right'].includes(edge) ? ['x','width'] : ['y','height']
    const [first, second] = ['left','top'].includes(edge) ? [a,b] : [b,a]
    assert.ok(Math.abs(first[axis] + first[size] - second[axis]) < 1, edge)
    assert.deepEqual(await snapshot(codePane), code); assert.deepEqual(await snapshot(controlsPane), controls)
    assert.equal(await input.innerText(), draft)
    sizes[edge] = {width:a.width, height:a.height}
    if (edge === 'bottom') await editor.screenshot({path:join(shots, 'painter-panes-stacked.png')})
  }
  // Close a dirty Script pane without losing its draft; the surviving pane keeps its active tab.
  await codePane.getByRole('button', {name:'关闭分栏'}).click()
  assert.equal(await panes.count(), 1); assert.deepEqual(await snapshot(controlsPane), controls)
  const full = await body.boundingBox(), remaining = await controlsPane.boundingBox()
  assert.equal(remaining.width, full.width); assert.equal(remaining.height, full.height)
  await controlsPane.getByRole('button', {name:'关闭分栏'}).click()
  await page.getByRole('button', {name:'取消', exact:true}).click()
  assert.equal(await panes.count(), 1)
  await editor.locator('[data-parent-tab]').click({button:'right'})
  await editor.getByRole('menuitem', {name:'恢复默认布局'}).click()
  await body.getByRole('tab', {name:/^open/}).click()
  assert.equal(await input.innerText(), draft)
  await panes.filter({has:page.locator('[data-srw-view=properties]')}).getByRole('button', {name:'关闭分栏'}).click()
  await codePane.getByRole('button', {name:'关闭分栏'}).click()
  await page.getByRole('button', {name:'仍然关闭', exact:true}).click()
  assert.equal(await body.count(), 0)
  console.log('Painter pane placement (px):', JSON.stringify(sizes), 'surviving pane:', full.width, '×', full.height)
}
