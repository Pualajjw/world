import assert from 'node:assert/strict'

// Keep the OS clipboard untouched while checking the exact value passed to the browser.
export async function checkDesignTabPath(page, tab, root, relative) {
  const hover=relative.split('/').slice(-2).join('\\'), path=root+'/'+relative
  await tab.waitFor();await tab.locator('.world-vscode-tab-name').hover()
  assert.equal(await tab.getAttribute('title'),hover)
  assert.equal(await tab.locator('.world-vscode-tab-name').getAttribute('title'),hover)
  for(const [label,expected] of [['复制完整路径',path.replaceAll('/','\\')],['复制相对路径',relative]]){
    await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async s=>{window.copiedDesignObjectPath=s}}}))
    await tab.click({button:'right'});const menu=page.locator('.world-vscode-tab-menu');await menu.getByRole('menuitem',{name:label,exact:true}).click()
    await menu.waitFor({state:'hidden'});assert.equal(await page.evaluate(()=>window.copiedDesignObjectPath),expected)
  }
}
