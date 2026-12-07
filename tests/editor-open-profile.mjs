// Test-only timing probes for the actual source service, React editor and CodeMirror.
// Fail loudly on an ambiguous/outdated anchor rather than timing different work by accident.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'

function replaceOnce(source, expr, replacement) {
  const pieces = source.split(expr)
  assert.equal(pieces.length, 2, `recheck opening probe: ${expr}`)
  return pieces[0] + replacement + pieces[1]
}
const prefix = 'world-test-open:'
const hostMark = name => `performance.mark('${prefix}${name}')`
export async function profiledSourceService() {
  const url = new URL('../source-editor.js?open-profile', import.meta.url).href
  const hook = registerHooks({load(id, ctx, next) {
    if (id !== url) return next(id, ctx)
    let source = readFileSync(new URL(id), 'utf8')
    for (const [name, anchor] of [
      ['read', 'const bytes = await fs.readBytes'], ['readEnd', 'const after = await fs.stat'],
      ['decode', "let raw, encoding = 'UTF-8'"], ['validate', String.raw`if (/[\x00-\x08\x0b\x0c\x0e-\x1f]/u.test(raw))`],
      ['endings', 'const hasCR = raw.includes'], ['normalize', 'return { mixedRaw, source: hasCR'],
      ['readDocEnd', 'return {\n          path: fs.processPath(target), source: opened.source'],
    ]) source = replaceOnce(source, anchor, hostMark(name)+'; '+anchor)
    return { format: 'module', source, shortCircuit: true }
  }})
  try { return (await import(url)).createVscodeSourceEditor } finally { hook.deregister() }
}

export const clientOpenProbes = { name: 'time-large-source-open', setup(build) {
  build.onLoad({filter: /[\\/]vscode-(?:app|large-source)\.js$/}, ({path}) => {
    let source = readFileSync(path,'utf8')
    const expressions = path.endsWith('vscode-app.js') ? [
      ['countLines', 'countLines(tabText(active), active?.document)'],
    ] : [
      ['tree', "Text.of(flatText.split('\\n'))"], ['split', "flatText.split('\\n')"],
      ['state', 'EditorState.create({doc: initialDoc, selection: saved?.selection, extensions})'],
      ['view', 'new EditorView({parent: host.current, scrollTo: saved?.scroll, state})'],
    ]
    for (const [name,expr] of expressions) source = replaceOnce(source,expr, `__measureOpen('${name}', () => ${expr})`)
    return { contents: source + `\nfunction __measureOpen(name, fn) {
      const stats = window.__worldOpenStats
      if (!stats) return fn()
      const t = performance.now(), value = fn()
      stats[name] = (stats[name] || 0) + performance.now() - t; return value
    }`, loader:'js' }
  })
}}

export async function bindProfileRead(page, openDocument, preload) {
  let host
  await page.route('http://127.0.0.1/open-profile-file', async route => {
    const start = performance.now(), reply = await openDocument(null,route.request().postDataJSON())
    const done = performance.now(), body = JSON.stringify(reply), encoded = performance.now()
    const stamp = name => {
      const mark = performance.getEntriesByName(prefix+name).at(-1)
      assert.ok(mark, `missing host mark: ${name}`); return mark.startTime
    }
    host = { hostRequest:done-start, readBytes:stamp('readEnd')-stamp('read'), decode:stamp('validate')-stamp('decode'),
      validate:stamp('endings')-stamp('validate'), endings:stamp('normalize')-stamp('endings'), normalize:stamp('readDocEnd')-stamp('normalize'),
      serialize:encoded-done }
    await route.fulfill({contentType:'application/json',body})
  })
  await page.evaluate(async preload => {
    const get = params => fetch('/open-profile-file', {method:'POST',body:JSON.stringify(params)})
    // Negative control: move only the host read and response delivery out of the
    // measured interval. Still decode/parse the exact JSON bytes and mount the real editor.
    let buffered = preload ? await (await get(preload)).blob() : null
    window.__worldSourceOpen = async params => {
      const start = performance.now(), r = buffered && window.__worldOpenStats ? new Response(buffered) : await get(params)
      buffered = null
      const headers = performance.now(), reply = await r.json(), finished = performance.now()
      if (window.__worldOpenStats) Object.assign(window.__worldOpenStats, { headers:headers-start, responseJson:finished-headers })
      return reply
    }
  }, preload)
  return () => preload ? null : host
}

export async function timeFirstFrame(entry, hostStats) {
  const client = await entry.evaluate(async button => {
    const stats = window.__worldOpenStats = {}, start = performance.now()
    try {
      await new Promise((resolve,reject) => {
        const timeout = setTimeout(() => {observer.disconnect(); reject(Error('first source row not mounted'))}, 30000)
        const observer = new MutationObserver(() => {
          const row = document.querySelector('.world-vscode-large .cm-content .cm-line')
          if (row?.textContent !== '1') return
          observer.disconnect(); clearTimeout(timeout)
          requestAnimationFrame(() => requestAnimationFrame(() => {row.getBoundingClientRect(); resolve()}))
        })
        observer.observe(document.body,{childList:true,subtree:true}); button.click()
      })
      return {...stats,total:performance.now()-start}
    } finally { delete window.__worldOpenStats }
  })
  const host = hostStats(), report = {...host,...client}
  for (const key of ['headers','responseJson','split','tree','countLines','state','view']) assert.ok(Number.isFinite(client[key]),key)
  report.buildTree = client.tree - client.split // Text.of() excludes argument evaluation
  if (host) {
    report.routeOther = client.headers - host.hostRequest - host.serialize
    report.hostOther = host.hostRequest - host.readBytes - host.decode - host.validate - host.endings - host.normalize
  }
  report.uiOther = client.total - client.headers - client.responseJson - client.tree - client.countLines - client.state - client.view
  delete report.tree
  console.log('Open breakdown (ms):',JSON.stringify(Object.fromEntries(Object.entries(report).map(([k,v])=>[k,+v.toFixed(2)]))))
}
