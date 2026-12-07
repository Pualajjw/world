/** Read-only benchmark for an existing, registered PB workspace. Uses the desktop's real PB providers. */
import assert from 'node:assert/strict'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { registerHooks } from 'node:module'

const [root, query] = process.argv.slice(2)
assert.ok(root && query, 'Usage: node tests/pb-search-profile.mjs <registered .workspace> <query>')
const harness = process.env.DSH_SOURCE || 'E:/deepseek-harness'
const profile = process.env.WORLD_DESKTOP_PROFILE || join(homedir(), '.dsh/profiles/desktop')
const installed = join(profile, 'node_modules/@local')
const world = process.env.WORLD_SEARCH_DIR || resolve(import.meta.dirname, '..')
const load = file => import(pathToFileURL(file).href)
const modules = { 'dsh-fs': 'fs/fs', 'dsh-sandbox': 'sandbox/sandbox', 'dsh-atomic-write': 'util/atomic-write', 'dsh-tool-fs-search': 'fs/tool-fs-search' }
const hooks = registerHooks({ resolve(name, ctx, next) {
  const id = name.startsWith('@deepseek-ai/') && modules[name.slice('@deepseek-ai/'.length)]
  return id ? { shortCircuit: true, url: pathToFileURL(join(harness, 'packages', id, 'lib/index.js')).href } : next(name, ctx)
} })
const { Context } = await load(join(harness, 'vendor/cordis/lib/index.js'))
const { default: LocalFs } = await load(join(harness, 'packages/fs/fs-local/lib/index.js'))
const { FsError } = await load(join(harness, 'packages/fs/fs/lib/index.js'))
const { createVscodeSearch } = await load(join(world, 'vscode-search.js'))
const { createZipWorkspace } = await load(join(world, 'zip-workspace.js'))
const ctx = new Context()
try {
  await ctx.plugin(LocalFs, { cwd: root })
  for (const name of ['dsh-pbnpm', 'dsh-pbnpm-pbd']) await ctx.plugin(await load(join(installed, name, 'index.js')), {})
  const zip = createZipWorkspace(ctx.fs, { FsError })
  const services = { fs: ctx.fs, sessions: { get: () => ({ header: { cwd: root } }) } }
  const search = createVscodeSearch(services, { FsError, fs: zip.fs })
  try {
    if (process.argv.includes('--browser')) {
      const { checkPanel } = await import('./pb-search-panel.mjs')
      const { createVscodeSourceEditor } = await load(join(world, 'source-editor.js'))
      const editor = createVscodeSourceEditor(services, { FsError, zip, preparePbl: search.preparePbl })
      try { await checkPanel(resolve(import.meta.dirname, '..'), root, query, search, editor) } finally { await editor.dispose() }
    } else {
      const start = performance.now()
      const { files, ...stats } = await search.call('find', { sessionId: 'benchmark', root, query })
      console.log(JSON.stringify({ ...stats, wallMs: Math.round(performance.now() - start), files: files.map(file => [file.path, file.matches.length]) }))
    }
  } finally { search.dispose(); zip.clear() }
} finally { await ctx.fiber.dispose(); hooks.deregister() }
