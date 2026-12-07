/** Native DSH composer, real pointer sequence, disposable session; no prompt or model inference. */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, writeFile, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'
import { startProcess, waitFor } from '../../pbpkg/tests/browser-process.js'
import { dismissOnboarding, browserLaunchOptions } from '../../pbpkg/tests/browser-state.js'

const root = join(import.meta.dirname, '..'), run = await mkdtemp(join(tmpdir(), 'world-chat-model-'))
const home = join(run, 'home'), profile = join(home, 'profiles/web'), local = join(profile, 'node_modules/@local')
await mkdir(local, { recursive: true })
await symlink(root, join(local, 'dsh-world'), process.platform === 'win32' ? 'junction' : 'dir')
await writeFile(join(profile, 'package.json'), JSON.stringify({ name: 'world-chat-model-test', private: true,
  dependencies: { '@local/dsh-world': `link:${root.replaceAll('\\', '/')}` },
  dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', '@local/dsh-world'] } } }))
const env = { ...process.env, DSH_HOME: home, DEEPSEEK_API_KEY: 'offline-fixture', DEEPSEEK_BASE_URL: 'http://127.0.0.1:1',
  WORLD_MOBILE_HOST: '127.0.0.1', WORLD_MOBILE_PORT: '0' }
delete env.ELECTRON_RUN_AS_NODE; delete env.DSH_SOURCE
const server = startProcess(process.env.DSH_TEST_CLI || 'dsh', ['--profile', 'web', '--port', '0', '--no-open'], { cwd: run, env, logPath: join(run, 'host.log') })
const { chromium } = createRequire(join(root, '../workflow-studio/package.json'))('playwright-core')
let browser
try {
  const address = await waitFor(server.ready, 60000, undefined, 'DSH startup')
  browser = await chromium.launch(browserLaunchOptions())
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, locale: 'zh-CN' })
  await dismissOnboarding(page)
  await page.addInitScript(folder => localStorage.setItem('dsh.world.desktop-session.v1', JSON.stringify({
    windows: [{ id: 'vscode:win1', state: 'max', root: folder, rect: { x: 8, y: 8, w: 76, h: 76 } }],
    stack: ['vscode:win1'], active: 'vscode:win1',
  })), run.replaceAll('\\', '/'))
  await page.goto(address, { waitUntil: 'domcontentloaded' })
  const win = page.locator('.world-vscode-window'), chat = win.locator('.world-vscode-chat')
  const open = win.getByRole('button', { name: '打开对话' }), trigger = chat.locator('[data-slot="conversation.input.model"] button').first()
  const menu = async () => { await trigger.click(); await page.getByRole('menuitem', { name: /^模型/ }).click() }
  await open.click(); await chat.locator('.world-vscode-chat-new').first().click()
  await menu()
  const before = await page.getByRole('menuitemradio', { checked: true }).innerText()
  const other = page.getByRole('menuitemradio', { checked: false }).first(), after = await other.innerText()
  assert.notEqual(before, after)
  await other.click() // Deliberately not dispatchEvent: pointerdown used to blur and remove the row before click.
  await trigger.filter({ hasText: after }).waitFor({ timeout: 6000 })
  await win.locator('.world-vscode-tab.active .world-vscode-tab-close').click()
  await open.click(); await menu()
  assert.equal(await page.getByRole('menuitemradio', { checked: true }).innerText(), after)
  console.log(JSON.stringify({ result: 'passed', before, after, reopened: true }))
} finally { await browser?.close(); await server.stop() }
