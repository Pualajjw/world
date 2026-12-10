/**
 * 为 win32-ia32 构建 node-pty 原生模块。
 *
 * 发行包是 32 位 Electron（world vscode.exe 是 PE32），而 node-pty 的 npm 包只带
 * x64 / arm64 的预编译产物。终端标签要靠 ConPTY，所以这里用 Electron 42.3.0 的
 * headers 编一份 32 位 .node，放进 node_modules/node-pty/prebuilds/win32-ia32/。
 *
 * 需要 Visual Studio 的 C++ 工具链和 Python（node-gyp 依赖）。产物不进 git，
 * 但 package.mjs 会检查它是否存在，缺了就拒绝打包。
 *
 *   node build-node-pty-ia32.mjs
 */
import { copyFile, cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { createRequire } from 'node:module'

const run = promisify(execFile)
const base = import.meta.dirname, require = createRequire(import.meta.url)
const pty = join(base, 'node_modules', 'node-pty'), out = join(pty, 'prebuilds', 'win32-ia32')
const electron = JSON.parse(await readFile(join(base, 'node_modules', 'electron', 'package.json'), 'utf8')).version
const files = ['conpty.node', 'conpty_console_list.node']

if (process.platform !== 'win32') throw Error('node-pty 的 32 位产物只能在 Windows 上构建。')
if (files.every(file => existsSync(join(out, file)))) {
  console.log(`已存在 ${out}，跳过。删除该目录可强制重建。`)
  process.exit(0)
}

// node-pty 的 binding.gyp 默认要求 Spectre 缓解库；多数开发机没装，去掉这一项。
const scratch = await mkdtemp(join(tmpdir(), 'node-pty-ia32-'))
try {
  for (const f of ['binding.gyp', 'lib', 'src', 'third_party', 'scripts', 'typings', 'package.json']) {
    await cp(join(pty, f), join(scratch, f), { recursive: true })
  }
  const gyp = await readFile(join(scratch, 'binding.gyp'), 'utf8')
  await writeFile(join(scratch, 'binding.gyp'), gyp.replace(/\s*'SpectreMitigation':\s*'Spectre'/g, ''))
  // node-addon-api 是 node-pty 的构建期依赖，npm 会把它提升到顶层。
  await mkdir(join(scratch, 'node_modules'), { recursive: true })
  const addon = join(base, 'node_modules', 'node-addon-api')
  if (!existsSync(addon)) throw Error('缺少 node-addon-api，请先运行 npm install。')
  await cp(addon, join(scratch, 'node_modules', 'node-addon-api'), { recursive: true })
  // npm 自带一份 node-gyp；找不到就让用户先装 `npm i -g node-gyp`。
  let nodeGyp
  try { nodeGyp = require.resolve('node-gyp/bin/node-gyp.js', { paths: [join(dirname(process.execPath), 'node_modules', 'npm', 'node_modules')] }) }
  catch { nodeGyp = 'node-gyp' }
  console.log(`为 Electron ${electron} 构建 32 位 node-pty…`)
  await run(process.execPath, [nodeGyp, 'rebuild', '--arch=ia32', `--target=${electron}`,
    '--dist-url=https://www.electronjs.org/headers', '--jobs=max'], { cwd: scratch, stdio: 'inherit', windowsHide: true })
  await mkdir(out, { recursive: true })
  for (const file of files) await copyFile(join(scratch, 'build', 'Release', file), join(out, file))
  console.log(`已写入 ${out}`)
} finally {
  await rm(scratch, { recursive: true, force: true }).catch(() => {})
}
