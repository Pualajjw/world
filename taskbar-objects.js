import { sourceName } from './vendor/pbl-reader.js'

const nameOf = path => {
  const file = typeof path === 'string' && path.split(/[\\/]/).pop()
  return file && sourceName(file) ? file.slice(0, -4) : null
}
const valid = name => typeof name === 'string' && name.length > 0 && name.length <= 255 && !/[\\/:\x00-\x1f]/.test(name)

/** Whitelist names only, with the active object first so it survives the list limit. */
export function publicTaskbarObjects(names, active, truncated = false) {
  const openObjects = [], seen = new Set()
  function add(name) {
    if (!valid(name)) return
    const key = name.toLowerCase()
    if (seen.has(key)) return
    if (openObjects.length === 128) { truncated = true; return }
    seen.add(key); openObjects.push(name)
  }
  const activeObject = valid(active) ? active : null
  add(activeObject)
  for (const name of names) add(name)
  return { openObjects, activeObject, ...(truncated ? { openObjectsTruncated: true } : {}) }
}

/** fileSession already maps painter panes to their owning source and excludes non-file tabs. */
export function captureTaskbarObjects(windows, fileSessions, originId) {
  const sessionOf = win => fileSessions.has(win.key) ? fileSessions.get(win.key) : win.fileSession
  const focused = windows.find(win => `vscode:${win.key}` === originId)
  function* names() {
    for (const win of windows) {
      for (const file of sessionOf(win)?.files || []) yield nameOf(file.path)
    }
  }
  return publicTaskbarObjects(names(), nameOf(focused && sessionOf(focused)?.active))
}
