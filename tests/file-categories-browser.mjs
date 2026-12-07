import assert from 'node:assert/strict'

export async function checkFileCategories(page, roots, sourcePath) {
  const section = page.getByRole('region', { name: '文件归类' })
  const button = name => section.getByRole('button', { name, exact: true })
  const input = section.getByRole('textbox', { name: '分类目录名' })
  const setName = async name => { await input.fill(name); await input.press('Enter') }
  const create = async name => { await button('新建分类目录').click(); await setName(name); await button(name).waitFor() }
  const reference = section.getByTitle(sourcePath, { exact: true })
  const parent = page.locator('[data-parent-tab]').filter({ hasText: 'startup.sra' })
  const script = page.locator('.world-srw-pane-tabs:visible [data-tab-id$=":script"]')
  assert.equal(await section.evaluate(node => node.nextElementSibling?.getAttribute('aria-label')), '工程包管理')
  await create('登录'); await create('调试')
  await parent.dragTo(button('登录')); await reference.waitFor()
  await script.dragTo(button('登录')); assert.equal(await reference.count(), 1)
  await script.dragTo(button('调试')); assert.equal(await reference.count(), 2)
  assert.equal(await parent.count(), 1)
  await button('重命名 登录').click(); await setName('调试'); await section.getByRole('alert').waitFor()
  await setName('登录流程'); await button('登录流程').waitFor(); assert.equal(await reference.count(), 2)

  const panel = await section.boundingBox(), packages = await page.getByRole('region', { name: '工程包管理' }).boundingBox()
  assert.ok(packages.y >= panel.y + panel.height)
  const titleStyle = locator => locator.evaluate(node => {
    const { color, fontSize, borderWidth, backgroundColor } = getComputedStyle(node)
    return [color, fontSize, borderWidth, backgroundColor]
  })
  assert.deepEqual(await titleStyle(section.locator('.world-category-title')), await titleStyle(page.locator('.world-pkg-title')))
  if (process.env.WORLD_FILE_CATEGORIES_SHOT) {
    await page.locator('.world-vscode-sidebar').screenshot({ path: process.env.WORLD_FILE_CATEGORIES_SHOT })
  }

  await parent.locator('.world-vscode-tab-close').click(); await parent.waitFor({ state: 'detached' })
  await reference.first().click(); await script.waitFor()
  await roots.locator('.world-vscode-root-entry.is-exe').click(); await button('文件归类').click()
  assert.equal(await button('登录流程').count(), 0)
  await roots.locator('.world-vscode-root-entry.is-pbt').click(); await button('文件归类').click()
  await button('登录流程').click(); await button('调试').click(); assert.equal(await reference.count(), 2)

  await button('删除目录 登录流程').click()
  const dialog = page.getByRole('alertdialog', { name: '删除分类目录' })
  await dialog.getByRole('button', { name: '取消' }).click(); assert.equal(await reference.count(), 2)
  await button('删除目录 登录流程').click(); await dialog.getByRole('button', { name: '删除目录' }).click()
  await button('登录流程').waitFor({ state: 'detached' }); assert.equal(await reference.count(), 1)
  await reference.click(); await script.waitFor()
  await button('移除引用 startup.sra').click(); assert.equal(await reference.count(), 0)
  assert.equal(await parent.count(), 1)
  console.log('File categories passed: placement, painter tabs, duplicate drops, rename, workspace isolation, restore, reopen and delete.')
}
