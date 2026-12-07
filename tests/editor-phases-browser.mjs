import assert from 'node:assert/strict'

// Opt-in profiling. Keep clipboard readback (and any test-driver serialization)
// outside the measured copy, and don't force a GC between user operations.
export async function profileEditorPhases(page, entry, bytes) {
  const cdp = await page.context().newCDPSession(page)
  const input = page.locator('.world-vscode-large .cm-content')
  const settle = () => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))
  async function phase(name, action) {
    const start = Date.now(); await action(); await settle(); const end = Date.now()
    const {usedSize} = await cdp.send('Runtime.getHeapUsage')
    console.log('Editor phase:', JSON.stringify({ name, start, end, ms: end-start, jsMiB: +(usedSize/2**20).toFixed(1) }))
  }
  try {
    await page.context().grantPermissions(['clipboard-read','clipboard-write'])
    await phase('idle', () => page.waitForTimeout(250))
    await phase('open', async () => { await entry.dblclick(); await input.waitFor() })
    await phase('find', async () => {
      await input.press('Control+f'); const find = page.locator('.world-vscode-findbar input').first()
      await find.fill('1999999'); await page.locator('.world-vscode-find-count').filter({hasText:'1/1'}).waitFor(); await find.press('Escape')
    })
    await input.focus(); await phase('select-all', () => input.press('Control+a'))
    await phase('copy', () => input.press('Control+c'))
    assert.deepEqual(await page.evaluate(async () => {
      const text = await navigator.clipboard.readText(); return [text.length,text.slice(0,6),text.slice(-7)]
    }), [bytes,'1\n2\n3\n','2000000'])
    await phase('close', async () => {
      await page.getByRole('button',{name:'关闭标签 numbers.txt',exact:true}).click(); await input.waitFor({state:'detached'})
    })
    await cdp.send('HeapProfiler.collectGarbage'); await phase('closed-GC', () => page.waitForTimeout(100))
  } finally { await cdp.detach() }
}
