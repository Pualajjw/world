import { Context } from '@deepseek-ai/cordis'
import LocalFileSystem from '@deepseek-ai/dsh-fs-local'
import LocalSubprocess from '@deepseek-ai/dsh-subprocess-local'
import { FsError } from '@deepseek-ai/dsh-fs'
import { writableRoots } from '@deepseek-ai/dsh-sandbox'
import { withFileLock } from '@deepseek-ai/dsh-atomic-write'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import { existsSync } from 'node:fs'
import { resolve, join } from 'node:path'
import {pathToFileURL} from 'node:url'
import { randomUUID } from 'node:crypto'
import { createVscodeSourceEditor } from '../source-editor.js'
import { createVscodeSearch } from '../vscode-search.js'
import { createVscodeGit } from '../git.js'
import { createWorkspaceRoots } from '../workspace-roots.js'
import { createZipWorkspace } from '../zip-workspace.js'
import { createWorldTerminal } from '../terminal.js'
import * as pb from './dist/pb-host.mjs'

export async function createEditorHost() {
  const ctx = new Context(), routes = new Map(), sessions = new Map()
  const register = (name, fn) => { routes.set(name, fn); return () => routes.delete(name) }
  // Providers normally register HTTP endpoints. Invoke their original handlers locally over IPC.
  ctx.provide('connection', {fetch: {register(route) {
    const method = route.path.slice('/api/'.length)
    return register(method, async (payload, signal) => {
      const request = new Request('http://localhost' + route.path, { method: 'POST', signal,
        body: JSON.stringify({ type: 'client-request', rpcId: randomUUID(), method, payload }) })
      return (await (await route.fetch(request)).json()).result
    })
  }}})
  ctx.provide('sessions', { get: id => sessions.get(id) })
  // The local user's editor actions use native desktop access. The CLI owns its own tool policy.
  ctx.provide('sandboxPolicy', { resolve: () => ({ mode: 'danger-full-access' }) })
  await ctx.plugin(LocalFileSystem, { cwd: process.cwd() })
  await ctx.plugin(LocalSubprocess)
  const core = resolve(import.meta.dirname,'../../pbnpm'), addon = process.env.WORLD_VSCODE_PBD_DIR
  const hasAddon = addon && ['index.js','bridge.py','bin/pbnpm.exe'].every(f=>existsSync(join(addon,f)))
  const toolDirs = () => [join(core,'bin'), ...(hasAddon ? [join(addon,'bin')] : [])]
  await ctx.plugin(await import('../../pbnpm/index.js'), {})
  if (hasAddon) {
    const plugin = await import(pathToFileURL(join(addon,'index.js')).href)
    await ctx.plugin(plugin,{pythonPath:process.env.WORLD_VSCODE_PYTHON || join(addon,'python34_full/python.exe')})
  }
  const zip = createZipWorkspace(ctx.fs, { FsError, writableRoots, withFileLock })
  const search = createVscodeSearch(ctx, { FsError, writableRoots, fs: zip.fs })
  const editor = createVscodeSourceEditor(ctx, { FsError, writableRoots, zip, preparePbl: search.preparePbl })
  const roots = createWorkspaceRoots(ctx, { FsError, toolDirs, projects: () => ctx.get('worldVscodeProjects') })
  const git = createVscodeGit(ctx, { FsError, subprocess: ctx.subprocess })
  const terminal = createWorldTerminal(ctx, { FsError, subprocess: ctx.subprocess, toolDirs,
    openDocument: (payload, signal) => editor.call('pbtest', payload, signal),
    runTests: args => ctx.get('worldVscodeProjects').runTests(args) })
  function serve(scope, service, operations, api) {
    for (const op of operations) scope.effect(() => register(`${service}/${op}`,
      async (payload, signal) => ({ ok: true, value: await api.call(op, payload, signal) })))
  }
  serve(ctx, 'world-vscode-source', ['list','open','save','probe','versions','open-zip','download-file'], editor)
  serve(ctx, 'world-vscode-search', ['find','files','page','replace'], search)
  serve(ctx, 'world-vscode-git', ['status','index-base','diff','log','commit-files','commit-diff','stage','unstage','stage-hunk','unstage-hunk','prepare-discard','discard','commit','pull','push'], git)
  serve(ctx, 'world-vscode-roots', ['scan'], roots)
  serve(ctx, 'world-terminal', ['info','run','poll','cancel','chdir','complete'], terminal)
  ctx.provide('worldVscodeTerminal', terminal)
  const compiledIndex = async (path,signal,hash = false) => {
    if (!hasAddon) throw Error('读取 PBD 或 PB EXE 对象需要在编辑器旁放置完整的 pbnpm-pbd。')
    const args = ['pbl','index',path,'--json']
    if (hash) args.push('--hash')
    const {stdout} = await promisify(execFile)(join(core,'bin/pbnpm.exe'),args,{signal,windowsHide:true,timeout:120000,maxBuffer:32*1024*1024})
    return JSON.parse(stdout)
  }
  ctx.provide('worldVscodeHost', { serve, editor, toolDirs, FsError, writableRoots, compiledIndex, withProjectBaselineLock:withFileLock, pbdEnabled:Boolean(hasAddon) })
  await ctx.plugin(pb)
  return {
    bind(id, cwd) { sessions.set(id, {id, header: {cwd}}) },
    release(id) { sessions.delete(id) },
    async call(method, payload, signal) {
      try {
        if (method === 'world-vscode-sessions/resolve') return { ok: true, value: {workspaceId: ''} }
        if (!routes.has(method)) throw Error(`独立窗口未提供此服务（${method}）。`)
        return await routes.get(method)(payload, signal)
      } catch (error) { return {ok: false, error: {code: error.code, message: error.message}} }
    },
    async dispose() {
      await Promise.allSettled([editor.dispose(), search.dispose(), git.dispose(), terminal.dispose()])
      zip.clear(); await ctx.fiber.dispose()
    },
  }
}


