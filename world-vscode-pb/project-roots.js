import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { pbPythonRuntime } from './pb-actions.js'
import { sourceRepository, saveProjectSource } from './source-mirror.js'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { extname, isAbsolute, join, resolve } from 'node:path'

const rootKey = path => process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path)

/** 登记文件里最多读这么多工程：侧栏是给人点的，不是给脚本翻的。 */
const MAX_PROJECTS = 40
const REGISTRIES = [
  { plugin: 'pbnpm-pbd', parts: ['pbnpm-pbd', 'projects.json'] },
  { plugin: 'pbnpm', parts: ['pbnpm', 'projects.json'] },
]

function dshHome() {
  return process.env.DSH_HOME || join(homedir(), '.dsh')
}

/** 登记文件是别的插件的私有格式，读不懂就当没有，不因为一行坏数据拦住整个列表。 */
async function readProjects(ctx, { plugin, parts }, signal, onlyRoot) {
  let raw
  try { raw = await readFile(join(dshHome(), ...parts), 'utf8') }
  catch { return [] }
  let parsed
  try { parsed = JSON.parse(raw) }
  catch { return [] }
  const list = Array.isArray(parsed?.projects) ? parsed.projects : []
  const out = []
  for (const item of list) {
    signal?.throwIfAborted()
    if (!item || typeof item.root !== 'string' || !item.root) continue
    if (!isAbsolute(item.root) || typeof item.pbtPath !== 'string' || !isAbsolute(item.pbtPath)) continue
    if (onlyRoot && rootKey(item.root) !== rootKey(onlyRoot)) continue
    const extension = extname(item.pbtPath).toLowerCase()
    if (extension !== '.pbt' && !(plugin === 'pbnpm-pbd' && extension === '.exe')) continue
    const info = await stat(ctx, item.root, signal)
    if (!info || info.type !== 'directory') continue
    out.push({
      id: `${plugin}:${item.pbtPath}`,
      plugin,
      kind: extension === '.exe' ? 'exe' : 'pbt',
      name: item.pbtPath.split(/[\\/]/u).at(-1) || item.pbtPath,
      root: item.root,
      pbtPath: item.pbtPath,
      pbVersion: Number.isInteger(item.pbVersion) ? item.pbVersion : null,
      libraryNames: (Array.isArray(item.libraries) ? item.libraries : []).map(lib => lib?.name).filter(name => typeof name === 'string'),
      ...(onlyRoot && extension === '.pbt' ? {pblMounts: (Array.isArray(item.libraries) ? item.libraries : [])
        .filter(lib => typeof lib?.name === 'string' && typeof lib.path === 'string' && isAbsolute(lib.path) && /\.pbl$/i.test(lib.path))
        .map(({name,path}) => ({name,path}))} : {}),
      ...(onlyRoot ? {mounts:(Array.isArray(item.libraries) ? item.libraries : []).filter(l=>
        typeof l?.name==='string' && /^[^<>:"/\\|?*\x00-\x1f]+\.pb[ld]$/i.test(l.name) && typeof l.path==='string' && isAbsolute(l.path) && /\.(?:pbl|pbd|exe)$/i.test(l.path))
        .map(({name,path})=>({name,path}))} : {}),
      // Only a host-side exact project lookup gets the original binary paths. Never accept
      // paths or PCode settings from an objects RPC, nor trust a workspace-local marker.
      ...(onlyRoot && plugin === 'pbnpm-pbd' ? { compiled: (Array.isArray(item.libraries) ? item.libraries : [])
        .filter(lib => /^[^/\\:]+\.pbd$/i.test(lib?.name) && typeof lib.path === 'string' && isAbsolute(lib.path) && /\.(?:pbd|exe)$/i.test(lib.path))
        .map(lib => [lib.name, lib.path]), pcodeVersion: Number.isInteger(item.pcodeVersion) ? item.pcodeVersion : 0 } : {}),
      libraries: Array.isArray(item.libraries) ? item.libraries.length : 0,
    })
  }
  return out
}

// Registries outlive their plugins. For duplicate roots, prefer a live exact mount;
// keep the registry order for ties, including legacy hosts without overlay records.
async function registeredProjects(ctx, signal, onlyRoot, pbdEnabled) {
  const records = Object.getOwnPropertyDescriptor(ctx.fs, Symbol.for('@local/dsh-pbnpm/filesystem'))?.value?.records
  const serves = p => records?.get(p.plugin)?.config?.projects?.at?.(p.root)
  const selected = new Map()
  for (const registry of REGISTRIES) {
    if (!pbdEnabled && registry.plugin === 'pbnpm-pbd') continue
    for (const project of await readProjects(ctx, registry, signal, onlyRoot)) {
      const key = rootKey(project.root), previous = selected.get(key)
      if (!previous || (!serves(previous) && serves(project))) selected.set(key, project)
    }
  }
  return [...selected.values()]
}

const exec = promisify(execFile)
async function compiledObjects(project, signal, compiledIndex) {
  if (!project.compiled?.length) return new Map()
  if (compiledIndex) {
    const result = new Map()
    for (const [library,path] of project.compiled) result.set(library,await compiledIndex(path,signal))
    return result
  }
  try {
    // One isolated worker per cold project index, not a Python startup for every PBD.
    const job = exec(pbPythonRuntime(), ['-I', '-B', join(import.meta.dirname, 'pb-object-index.py')],
      { signal, windowsHide: true, timeout: 30000, maxBuffer: 16 * 1024 * 1024 })
    job.child.stdin.on('error', () => {}) // exec reports spawn failures / early exits
    job.child.stdin.end(JSON.stringify({ libraries: project.compiled, pcodeVersion: project.pcodeVersion }))
    return new Map(JSON.parse((await job).stdout))
  } catch { signal?.throwIfAborted(); return new Map() }
}

/** 宿主 fs.stat 对虚拟根也会作答；不存在的路径返回 undefined。 */
async function stat(ctx, path, signal) {
  try { return await ctx.fs.stat(await ctx.fs.resolve(path, { signal }), signal) }
  catch { return undefined }
}

/**
 * @param ctx Host context: `fs` answers for both the disk and the plugin overlays.
 * @param config `FsError` for the RPC vocabulary and the tool folders found at load time.
 */
export function createProjectRoots(ctx, { FsError, writableRoots, compiledIndex, pbdEnabled = true }) {
  const fail = (message, code) => { throw new FsError(message, code) }

  return {
    async project(root, signal) {
      if (typeof root !== 'string' || !isAbsolute(root)) return null
      const [project] = await registeredProjects(ctx, signal, root, pbdEnabled)
      return project ?? null
    },
    async saveSource(request) {
      // New providers cover editor AND agent writes. Older providers still need the editor wrapper.
      const shared = Object.getOwnPropertyDescriptor(ctx.fs, Symbol.for('@local/dsh-pbnpm/filesystem'))?.value
      if (shared && /\.pbl[\\/][^\\/]+$/iu.test(request.path)) {
        const target = await ctx.fs.resolve(request.path, { signal: request.signal })
        for (const record of shared.records.values()) if (record.overlay.isVirtual(target) && record.overlay.mirrorsProjectSource) return request.write()
      }
      return saveProjectSource(request, { fs: ctx.fs, project: (root, signal) => this.project(root, signal), writableRoots })
    },
    /** One scan answers everything the explorer needs; nothing here is a file write. */
    async call(operation, payload, signal) {
      if (operation === 'objects') {
        const project = await this.project(payload?.root, signal)
        if (!project) fail('未找到当前 PowerBuilder 工程。', 'WORLD_ROOTS_PROJECT')
        const libraries = [], skipped = [], compiled = await compiledObjects(project, signal, compiledIndex)
        for (const library of new Set(project.libraryNames)) {
          signal?.throwIfAborted()
          if (!/^[^/\\:]+\.(?:pbl|pbd)$/i.test(library)) continue
          if (compiled.has(library)) {
            const pairs = compiled.get(library)
            libraries.push([library, payload.binaryNames === true ? pairs : pairs.map(([source]) => source)])
            continue
          }
          try {
            // The overlay lists the library's directory, never exporting/decompiling a body.
            // Unlike the explorer listing, this must include names beyond its display cap.
            const target = await ctx.fs.resolve(join(project.root, library), { signal })
            const entries = await ctx.fs.listDir(target, signal)
            libraries.push([library, entries.filter(e => e.type === 'file' && /^[^/\\:]+\.sr[a-z0-9]+$/i.test(e.name)).map(e => e.name)])
          } catch { signal?.throwIfAborted(); skipped.push(library) }
        }
        return { libraries, skipped }
      }
      if (operation !== 'scan') fail('不支持的目录探测操作。', 'WORLD_ROOTS_OP')
      const active = signal ?? AbortSignal.timeout(5000)
      const projects = await registeredProjects(ctx, active, undefined, pbdEnabled)
      projects.sort((left, right) => left.name.localeCompare(right.name))
      const currentProject = typeof payload?.root === 'string' && payload.root
        ? projects.find(p => rootKey(p.root) === rootKey(payload.root)) : null
      // A broken/inaccessible Git checkout must not hide an otherwise usable PBT.
      const repo = await sourceRepository(currentProject, ctx.fs, active).catch(() => { active.throwIfAborted(); return null })
      return { currentProject: repo ? { ...currentProject, sourceGitRoot: repo.root } : currentProject || null, projects: projects.slice(0, MAX_PROJECTS).map(({ libraryNames, ...p }) => p), truncated: projects.length > MAX_PROJECTS }
    },
  }
}
