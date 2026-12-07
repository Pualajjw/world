import { buildMatcher, replaceText, searchMatches } from './workspace-matches.js'
export { buildMatcher, clipLine, matchText, replaceText } from './workspace-matches.js'
/** Project-wide text search behind the editor's search view. */
import { join, relative } from 'node:path'
import { createMappedPblIndex } from './pbl-search-snapshot.js'
const MAX_QUERY = 300
import {MAX_FILE_BYTES,MAX_MATCHES,MAX_MATCH_FILES,MAX_MATCHES_PER_FILE,SKIPPED_DIRS,BINARY_EXT,parseGlobList,passes,searchablePath} from './workspace-search-filters.js'
export {compileGlob,parseGlobList,SKIPPED_DIRS} from './workspace-search-filters.js'
const MAX_FILES_SCANNED = 20_000
const TIME_BUDGET = 12_000
const MAX_REPLACE_FILES = 200
const MAX_REPLACEMENT_CHARS = 20_000

// Build the reverse GBK map with the same WHATWG decoder used by pbnpm. Some Unicode
// characters have more than one byte representation: never prefilter those or unmappable
// characters. A byte hit is only a candidate; the ordinary decoded matcher decides.
let gbkMap
function literalNeedle(query, encoding) {
  if (encoding === 'utf-16le') return Buffer.from(query, 'utf16le')
  if (!gbkMap) {
    const bytes = [], codes = []
    for (let lead = 0x81; lead <= 0xfe; lead++) for (let trail = 0x40; trail <= 0xfe; trail++) {
      if (trail !== 0x7f) { bytes.push(lead, trail); codes.push(lead * 256 + trail) }
    }
    const chars = [...new TextDecoder('gbk').decode(Uint8Array.from(bytes))]
    gbkMap = new Map()
    if (chars.length === codes.length) chars.forEach((ch, i) => gbkMap.set(ch, gbkMap.has(ch) ? 0 : codes[i]))
    const decoder = new TextDecoder('gbk')
    for (let i = 128; i < 256; i++) gbkMap.set(decoder.decode(Uint8Array.of(i)), 0)
  }
  const bytes = []
  for (const ch of query) {
    const code = ch.codePointAt(0)
    if (code < 128) bytes.push(code)
    else {
      const pair = gbkMap.get(ch)
      if (!pair) return null
      bytes.push(pair >> 8, pair & 255)
    }
  }
  return Buffer.from(bytes)
}

// A single forward walk, with bonuses for PB separators (w_customer_order) and CamelCase.
// The four literal bands always outrank subsequences, independent of traversal order.
function fuzzyCost(raw, lower, term) {
  if (term.length > lower.length) return Infinity
  let j = 0, previous = -2, penalty = 0
  for (let i = 0; i < lower.length; i++) {
    if (lower[i] !== term[j]) continue
    const boundary = !i || '/_.- '.includes(raw[i-1]) || (raw[i] !== lower[i] && raw[i-1] === lower[i-1])
    if (previous+1 !== i && !boundary) penalty += 8
    previous = i
    if (++j === term.length) return penalty + i+1-j
  }
  return Infinity
}
function fileRank(path, name, term) {
  const n = name.toLowerCase(), p = path.toLowerCase()
  if (n === term) return 0
  if (n.startsWith(term)) return 1
  if (n.includes(term)) return 2
  if (p.includes(term)) return 3
  const cost = fuzzyCost(name,n,term)
  if (Number.isFinite(cost)) return 4 + cost/(cost+1)
  const pathCost = fuzzyCost(path,p,term)
  return Number.isFinite(pathCost) ? 5 + pathCost/(pathCost+1) : Infinity
}
const byFileRank = (a,b) => a.rank-b.rank || a.path.localeCompare(b.path)

export function createVscodeSearch(ctx, { FsError, writableRoots, fs = ctx.fs } = {}) {
  const lifetime = new AbortController(), pbl = createMappedPblIndex()
  const warming = new Set()
  // When the editor first lists a registered PB workspace, start indexing off the list
  // response path. A simultaneous search joins the same per-library build.
  function preparePbl(root, entries) {
    if (warming.size || lifetime.signal.aborted) return
    const shared = Object.getOwnPropertyDescriptor(ctx.fs, Symbol.for('@local/dsh-pbnpm/filesystem'))?.value
    const record = shared?.records?.get('pbnpm')
    if (!record?.config.projects?.at(root)) return
    warming.add(root)
    const libraries = entries.filter(e => e.type === 'directory' && /\.pbl$/iu.test(e.name) && record.overlay.isVirtual(e.target))
    let next = 0
    const prepare = async () => {
      while (next < libraries.length && !lifetime.signal.aborted) {
        const e = libraries[next++]
        try { await pbl.sources(shared, record, join(root, e.name), e.target, lifetime.signal) } catch { /* optional prefetch */ }
      }
    }
    void Promise.all([prepare(), prepare()]).finally(() => warming.delete(root))
  }
  const fail = (message, code = 'SEARCH_FAILED') => { throw new FsError(message, code) }

  async function sessionFor(id, signal) {
    const live = ctx.sessions.get(id)
    if (live) return live
    const persistence = ctx.get('sessionPersistence')
    if (!persistence) fail('重新打开会话后才能搜索。', 'SEARCH_NO_SESSION')
    const handle = await persistence.open(id, 'read', { signal })
    try {
      const { events, eventState } = await handle.read(0, undefined, { signal })
      return ctx.sessions.get(id) ?? ctx.sessions.prepare(id, {
        seed: events, meta: handle.header, inheritedEventCount: handle.inheritedEventCount, eventState,
      })
    } finally { await handle.close() }
  }

  /** The folder to walk: the one the editor window has open, or the session workspace. */
  async function scopeFor(payload, signal) {
    if (!payload || typeof payload.sessionId !== 'string' || !payload.sessionId)
      fail('先打开一个会话再搜索。', 'SEARCH_NO_SESSION')
    const session = await sessionFor(payload.sessionId, signal)
    if (!session) fail('重新打开会话后才能搜索。', 'SEARCH_NO_SESSION')
    const cwd = session.header?.cwd
    const requested = typeof payload.root === 'string' && payload.root ? payload.root : ''
    if (!requested && !cwd) fail('这个会话还没有工作目录。', 'SEARCH_NO_WORKSPACE')
    const root = await fs.resolve(requested || cwd, { cwd, signal })
    const info = await fs.stat(root, signal)
    if (!info) fail('要搜索的文件夹不存在。', 'SEARCH_NO_WORKSPACE')
    if (info.type !== 'directory') fail('只能搜索文件夹。', 'SEARCH_NO_WORKSPACE')
    return root
  }

  // pbnpm already provides a version-checked, bounded snapshot iterator for grep. Only
  // use it on a target owned by that overlay (never trust paths from a .workspace manifest). ZIP members, real directories and PBDs keep their readers.
  async function* contentEntries(directory, signal, skipDirectory) {
    const base = fs.processPath(directory.target)
    let seen
    if (/\.pbl$/iu.test(base)) {
      const shared = Object.getOwnPropertyDescriptor(ctx.fs, Symbol.for('@local/dsh-pbnpm/filesystem'))?.value
      for (const record of shared?.records?.values?.() ?? []) {
        const reader = record.overlay
        if (!reader?.isVirtual?.(directory.target) || typeof reader.sources !== 'function') continue
        seen = new Set()
        try {
          const sources = await pbl.sources(shared, record, base, directory.target, signal) ?? reader.sources(directory.target, signal)
          for await (const source of sources) {
            const { path } = source
            const name = relative(base, path)
            if (!name || name === '.' || name === '..' || /[\\/:\0]/u.test(name)) throw new Error('Invalid PBL source path')
            seen.add(name)
            yield { ...source, type: 'file', name }
          }
          return
        } catch {
          signal.throwIfAborted()
          // An oversized snapshot or one corrupt object must not hide the remaining
          // readable objects. Fall back to bounded object reads without double counting.
        }
        break
      }
    }
    let entries
    try { entries = await fs.listDir(directory.target, signal) }
    catch { signal.throwIfAborted(); skipDirectory(); return }
    for (const entry of entries) {
      if (!seen?.has(entry.name)) yield entry
    }
  }

  async function find(payload, signal) {
    const query = typeof payload?.query === 'string' ? payload.query : ''
    if (!query) fail('请输入要搜索的内容。', 'SEARCH_EMPTY')
    if (query.length > MAX_QUERY) fail(`搜索内容不能超过 ${MAX_QUERY} 个字符。`, 'SEARCH_TOO_LONG')
    const matcher = buildMatcher({
      query,
      regex: payload?.regex === true,
      caseSensitive: payload?.caseSensitive === true,
    })
    const exactLiteral = payload?.regex !== true && (payload?.caseSensitive === true || !/\p{Cased}/u.test(query))
    const needles = new Map()
    const includes = parseGlobList(payload?.include)
    const excludes = parseGlobList(payload?.exclude)
    const root = await scopeFor(payload, signal)

    const started = Date.now()
    const deadline = started + TIME_BUDGET
    const queue = [], rootKeys = new Set()
    const key = value => { const s = value.replaceAll('\\','/').replace(/\/$/,''); return /^(?:[a-z]:|\/\/)/i.test(s) ? s.toLowerCase() : s }
    const addRoot = (target,folder) => { const id=key(fs.processPath(target)), base=folder || fs.processPath(target); if (!rootKeys.has(id)) {
      rootKeys.add(id); queue.push({path:'',target,base,canonical:fs.processPath(target)})
    } }
    addRoot(root,payload.root)
    let missing = 0
    for (const folder of new Set(Array.isArray(payload.folders) ? payload.folders : [])) {
      if (typeof folder !== 'string' || !folder || rootKeys.has(key(folder))) continue
      signal.throwIfAborted()
      try { addRoot(await scopeFor({...payload,root:folder},signal),folder) } catch { signal.throwIfAborted(); missing++ }
    }
    const multiple = queue.length > 1
    const omitted = new Set((Array.isArray(payload.draftPaths) ? payload.draftPaths : []).filter(p=>typeof p==='string').map(key))
    const files = []
    let cursor = 0
    let scanned = 0
    let skipped = missing
    let total = 0
    let truncated = false

    let displayed = 0

    const skipDirectory = () => { skipped++ }
    const decoder = new TextDecoder('utf-8')
    walk: while (cursor < queue.length) {
      signal.throwIfAborted()
      if (Date.now() >= deadline) { truncated = true; break }
      const directory = queue[cursor++]
      for await (const entry of contentEntries(directory, signal, skipDirectory)) {
        signal.throwIfAborted()
        if (Date.now() >= deadline) { truncated = true; break walk }
        const path = directory.path ? `${directory.path}/${entry.name}` : entry.name
        if (entry.type === 'directory') {
          if (SKIPPED_DIRS.has(entry.name) || multiple && rootKeys.has(key(join(directory.canonical,path)))) continue
          if (excludes.length && passes(excludes, path, entry.name, true)) continue
          queue.push({path,target:entry.target,base:directory.base,canonical:directory.canonical})
          continue
        }
        if (entry.type !== 'file' || omitted.size && omitted.has(key(join(directory.base,path)))) continue
        if (scanned >= MAX_FILES_SCANNED || files.length >= MAX_MATCH_FILES) { truncated = true; break walk }
        if (includes.length && !passes(includes, path, entry.name)) continue
        if (excludes.length && passes(excludes, path, entry.name)) continue
        const dot = entry.name.lastIndexOf('.')
        if (dot > 0 && BINARY_EXT.has(entry.name.slice(dot + 1).toLowerCase())) continue
        if (typeof entry.size === 'number' && entry.size > MAX_FILE_BYTES) { skipped++; continue }
        scanned++
        let text
        if (entry.raw) {
          // For large objects, decode to enforce the same UTF-8 byte limit even on a miss.
          if (exactLiteral && entry.raw.length * 3 <= Math.min(MAX_FILE_BYTES, entry.maxSourceBytes)) {
            if (!needles.has(entry.encoding)) needles.set(entry.encoding, literalNeedle(query, entry.encoding))
            const needle = needles.get(entry.encoding)
            if (needle && !entry.raw.includes(needle)) continue
          }
          try { text = entry.decoder.decode(entry.raw) } catch { skipped++; continue }
          if (text.endsWith('\0')) text = text.replace(/\0+$/u, '')
          if (text.includes('\0') || Buffer.byteLength(text) > Math.min(MAX_FILE_BYTES, entry.maxSourceBytes)) { skipped++; continue }
          if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)
        } else if (entry.text !== undefined) {
          // The normal reader caps UTF-8 bytes, not JS characters, and strips a UTF-8 BOM.
          if (Buffer.byteLength(entry.text, 'utf8') > MAX_FILE_BYTES || entry.text.includes('\0')) { skipped++; continue }
          text = entry.text.charCodeAt(0) === 0xfeff ? entry.text.slice(1) : entry.text
        } else {
          let bytes
          try { bytes = await fs.readBytes(entry.target, signal, MAX_FILE_BYTES) }
          catch { signal.throwIfAborted(); skipped++; continue }
          if (bytes.includes(0)) { skipped++; continue }
          text = decoder.decode(bytes)
        }
        // Literal queries cannot span lines in matchText. Test the whole source first;
        // most objects have no hit, so avoid splitting hundreds of thousands of lines.
        if (exactLiteral) { if (!text.includes(query)) continue }
        else if (!payload.regex) { matcher.lastIndex = 0; if (!matcher.test(text)) continue }
        const {matches,count} = searchMatches(text, matcher, Math.min(MAX_MATCHES_PER_FILE, MAX_MATCHES-displayed))
        if (!count) continue
        files.push({path,matches,count,...(multiple && {root:directory.base})}); total += count; displayed += matches.length
        if (count > matches.length) truncated = true
        if (displayed >= MAX_MATCHES) { truncated = true; break walk }
      }
    }
    signal.throwIfAborted()

    files.sort((left, right) => (left.root || '').localeCompare(right.root || '') || left.path.localeCompare(right.path))
    return {
      root: fs.processPath(root), query, files, total, fileCount: files.length,
      scanned, skipped, truncated, tookMs: Date.now() - started,
    }
  }

  // One explicit file, not another directory walk. Keep only the requested preview window.
  async function page(payload,signal) {
    const {query,path,offset,limit}=payload || {}
    if (typeof query !== 'string' || !query.trim() || query.length>MAX_QUERY ||
        !Number.isSafeInteger(offset) || offset<0 || !Number.isInteger(limit) || limit<1 || limit>MAX_MATCHES_PER_FILE)
      fail('无效的搜索页。')
    if (typeof path !== 'string' || /[:\\\0]/u.test(path) || path.split('/').some(p=>!p || p==='.' || p==='..') ||
        !searchablePath(path,parseGlobList(payload.exclude))) fail('此文件不在搜索范围内。')
    const root=await scopeFor(payload,signal), target=await fs.resolve(path,{cwd:fs.processPath(root),signal})
    if (!fs.contains(root,target)) fail('此文件不在搜索范围内。')
    const matcher=buildMatcher(payload), bytes=await fs.readBytes(target,signal,MAX_FILE_BYTES)
    signal.throwIfAborted()
    if (bytes.length>MAX_FILE_BYTES || bytes.includes(0)) fail('无法预览此文件，请重新搜索。')
    return searchMatches(new TextDecoder().decode(bytes),matcher,limit,offset)
  }

  /** File-name lookup reads directory metadata only, including binary and large files. */
  async function findFiles(payload, signal) {
    const query = typeof payload?.query === 'string' ? payload.query.trim() : ''
    if (!query) fail('请输入文件名或相对路径。', 'SEARCH_EMPTY')
    if (query.length > MAX_QUERY) fail(`文件名搜索不能超过 ${MAX_QUERY} 个字符。`, 'SEARCH_TOO_LONG')
    const term = query.replace(/\\/gu, '/').toLowerCase()
    const root = await scopeFor(payload, signal), started = Date.now()
    const queue = [{ path: '', target: root }], matches = []
    let cursor = 0, scanned = 0, skipped = 0, visited = 0, truncated = false
    walk: while (cursor < queue.length) {
      signal.throwIfAborted()
      if (Date.now() - started > TIME_BUDGET) { truncated = true; break }
      const directory = queue[cursor++]
      let entries
      try { entries = await fs.listDir(directory.target, signal) }
      catch { signal.throwIfAborted(); skipped++; continue }
      for (const entry of entries) {
        signal.throwIfAborted()
        if (++visited > MAX_FILES_SCANNED || Date.now() - started > TIME_BUDGET) {
          truncated = true; break walk
        }
        if (!fs.contains(root, entry.target)) { skipped++; continue }
        const path = directory.path ? `${directory.path}/${entry.name}` : entry.name
        if (entry.type === 'directory') {
          if (!SKIPPED_DIRS.has(entry.name)) queue.push({ path, target: entry.target })
        } else if (entry.type === 'file') {
          scanned++
          const rank = fileRank(path,entry.name,term)
          if (Number.isFinite(rank)) matches.push({path,rank})
          // Keep looking for a late exact match but never retain the whole workspace.
          if (matches.length >= 2*MAX_MATCH_FILES) { matches.sort(byFileRank); matches.length=MAX_MATCH_FILES; truncated=true }
        }
      }
    }
    signal.throwIfAborted()
    matches.sort(byFileRank)
    if (matches.length > MAX_MATCH_FILES) { matches.length = MAX_MATCH_FILES; truncated = true }
    return { root: fs.processPath(root), query, files: matches.map(({ path }) => ({ path })),
      fileCount: matches.length, scanned, skipped, truncated, tookMs: Date.now() - started }
  }

  /** Replace inside exactly the files the current result list shows, never a fresh rescan. */
  async function replace(payload, signal) {
    const query = typeof payload?.query === 'string' ? payload.query : ''
    if (!query) fail('请输入要搜索的内容。', 'SEARCH_EMPTY')
    if (query.length > MAX_QUERY) fail(`搜索内容不能超过 ${MAX_QUERY} 个字符。`, 'SEARCH_TOO_LONG')
    if (typeof payload?.replacement !== 'string') fail('请填写替换内容。', 'SEARCH_INVALID_REPLACEMENT')
    if (payload.replacement.length > MAX_REPLACEMENT_CHARS)
      fail(`替换内容不能超过 ${MAX_REPLACEMENT_CHARS} 个字符。`, 'SEARCH_INVALID_REPLACEMENT')
    const matcher = buildMatcher({
      query,
      regex: payload?.regex === true,
      caseSensitive: payload?.caseSensitive === true,
    })
    const expected = new Map(Array.isArray(payload.expected) ? payload.expected : [])
    const excludes = parseGlobList(payload?.exclude)
    const paths = [...new Set((Array.isArray(payload?.paths) ? payload.paths : [])
      .filter(path => typeof path === 'string' && path))]
    if (!paths.length) fail('没有要替换的文件。', 'SEARCH_EMPTY')
    if (paths.length > MAX_REPLACE_FILES) fail(`一次最多替换 ${MAX_REPLACE_FILES} 个文件。`, 'SEARCH_TOO_MANY_FILES')

    const root = await scopeFor(payload, signal)
    const rootDir = fs.processPath(root)
    const session = await sessionFor(payload.sessionId, signal)
    const policy = ctx.sandboxPolicy.resolve({ session })
    if (policy.mode === 'read-only') fail('只读模式下不能替换文件。', 'FS_SANDBOX_DENIED')
    const writable = policy.mode === 'workspace-write' && typeof writableRoots === 'function'
      ? await Promise.all(writableRoots(policy).map(path => fs.resolve(path, { signal })))
      : null
    // 编辑器里有未保存修改的文件由前端点名跳过：盘上替换成功也会被下一次保存覆盖。
    const dirty = new Set()
    for (const value of Array.isArray(payload?.skip) ? payload.skip : []) {
      if (typeof value !== 'string' || !value) continue
      try { dirty.add(fs.processPath(await fs.resolve(value, { cwd: rootDir, signal }))) }
      catch { dirty.add(value) }
    }

    const started = Date.now()
    const files = [], skipped = []
    let total = 0
    const skip = (path, reason) => skipped.push({ path, reason })

    for (const path of paths) {
      if (signal.aborted) break
      try {
        const target = await fs.resolve(path, { cwd: rootDir, signal })
        if (!fs.contains(root, target)) { skip(path, '不在当前文件夹里'); continue }
        if (excludes.length) {
          const parts = relative(rootDir, fs.processPath(target)).split(/[\\/]/u)
          let prefix = ''
          if (parts.some((name, i) => {
            prefix = prefix ? `${prefix}/${name}` : name
            return passes(excludes, prefix, name, i < parts.length - 1)
          })) { skip(path, '已被搜索规则排除'); continue }
        }
        if (dirty.has(fs.processPath(target))) { skip(path, '有未保存的修改'); continue }
        if (writable && !writable.some(directory => fs.contains(directory, target))) {
          skip(path, '在会话可写目录之外'); continue
        }
        const before = await fs.stat(target, signal)
        if (!before) { skip(path, '文件已不存在'); continue }
        if (before.type !== 'file') { skip(path, '只能替换普通文件'); continue }
        if (typeof before.size === 'number' && before.size > MAX_FILE_BYTES) { skip(path, '文件过大'); continue }
        const bytes = await fs.readBytes(target, signal, MAX_FILE_BYTES)
        const after = await fs.stat(target, signal)
        if (!after || after.version !== before.version) { skip(path, '读取时文件被改动'); continue }
        if (bytes.includes(0)) { skip(path, '二进制文件不能替换'); continue }
        let raw
        try { raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes) }
        catch { skip(path, '不是 UTF-8 文本'); continue }
        if (/[\x00-\x08\x0b\x0c\x0e-\x1f]/u.test(raw)) { skip(path, '二进制文件不能替换'); continue }
        const bom = raw.startsWith('\uFEFF') ? '\uFEFF' : ''
        const body = bom ? raw.slice(1) : raw
        const changed = replaceText(body, matcher, payload.replacement, payload.regex === true, MAX_FILE_BYTES)
        if (expected.has(path) && expected.get(path) !== changed.count) { skip(path, '命中数已变化，请重新搜索'); continue }
        if (!changed.count) { skip(path, '文件已变化，没有匹配'); continue }
        const content = bom + changed.text
        if (Buffer.byteLength(content, 'utf8') > MAX_FILE_BYTES) { skip(path, '替换后文件过大'); continue }
        await fs.writeText(target, content, { kind: 'replaceIfVersion', version: before.version }, signal, policy)
        files.push({ path, replacements: changed.count })
        total += changed.count
      } catch (error) {
        if (error?.code === 'SEARCH_INVALID_PATTERN') throw error
        skip(path, String(error?.message || error))
      }
    }

    return {
      root: rootDir, query, replacement: payload.replacement,
      files, fileCount: files.length, replacements: total, skipped, tookMs: Date.now() - started,
    }
  }

  async function call(operation, payload, signal) {
    const active = signal ? AbortSignal.any([signal, lifetime.signal]) : lifetime.signal
    active.throwIfAborted()
    if (operation === 'find') return find(payload, active)
    if (operation === 'page') return page(payload,active)
    if (operation === 'files') return findFiles(payload, active)
    if (operation === 'replace') return replace(payload, active)
    fail('不支持的搜索操作。', 'SEARCH_FAILED')
  }

  return { call, preparePbl, dispose() { lifetime.abort(); pbl.dispose() } }
}
