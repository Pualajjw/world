import React from 'react'
import { parsePainter } from './srw-model.js'
import { SrdThumbnail } from './srd-layout.js'

// A canvas shares one visibility observer and at most two concurrent SRD reads/parses.
// Active references share their result. A small idle cache covers scrolling back.
export function dataObjectPreviews(readBase) {
  const watched = new Map(), active = new Map(), idle = new Map()
  let observer, running = 0
  async function load(entry) {
    const {signal} = entry.controller
    const doc = await readBase(entry.name, signal, 'srd', entry.from)
    signal.throwIfAborted()
    if (typeof doc?.source !== 'string') return null
    entry.cacheable = doc.source.length <= 256 * 1024
    return new Promise((resolve, reject) => {
      const stop = parsePainter(doc.source, doc.path, model => {
        signal.removeEventListener('abort', abort)
        resolve(model.root ? {root:model.root, bands:model.bands, foreground:model.foreground, units:model.units} : null)
      })
      const abort = () => { stop(); reject(signal.reason) }
      signal.addEventListener('abort', abort, {once:true})
    })
  }
  function pump() {
    for (const entry of active.values()) {
      if (running >= 2) break
      if (entry.done || entry.controller) continue
      entry.controller = new AbortController()
      running++
      load(entry).catch(() => {
        entry.cacheable = false
        return null
      }).then(model => {
        if (entry.controller.signal.aborted) return
        entry.model = model; entry.done = true
        for (const show of entry.users) show(model)
      }).finally(() => { running--; pump() })
    }
  }
  function leave(item) {
    const entry = active.get(item.key)
    if (!entry?.users.delete(item.show)) return
    if (entry.users.size) return
    active.delete(item.key)
    if (entry.done && entry.cacheable) {
      idle.set(item.key, entry.model)
      if (idle.size > 8) idle.delete(idle.keys().next().value)
    } else entry.controller?.abort()
  }
  function visible(changes) {
    for (const {target, isIntersecting, intersectionRect} of changes) {
      const item = watched.get(target)
      if (!item) continue
      if (!isIntersecting || !intersectionRect.width || !intersectionRect.height) {
        leave(item); item.show(null); continue
      }
      let entry = active.get(item.key)
      if (!entry) {
        entry = {name:item.name, from:item.from, users:new Set(), done:idle.has(item.key), model:idle.get(item.key), cacheable:true}
        idle.delete(item.key); active.set(item.key, entry)
      }
      entry.users.add(item.show)
      if (entry.done) item.show(entry.model)
    }
    pump()
  }
  return (node, name, show, from) => {
    name = name.replace(/\.srd$/i, '').toLowerCase()
    const item = {name, from, key:(from || '')+'\0'+name, show}
    watched.set(node, item)
    observer ??= new IntersectionObserver(visible)
    observer.observe(node)
    return () => {
      watched.delete(node); observer.unobserve(node); leave(item)
      if (!watched.size) { observer.disconnect(); observer = null }
    }
  }
}

export const DataObjectPreview = React.memo(function DataObjectPreview({name, from, previews, width, height}) {
  const ref = React.useRef(null), [model, show] = React.useState(null)
  React.useEffect(() => { show(null); return previews(ref.current, name, show, from) }, [name, from, previews])
  return React.createElement('span', {ref, className:'world-srd-preview', 'aria-hidden':true},
    model ? React.createElement(SrdThumbnail, {model, width:width ?? ref.current.clientWidth, height:height ?? ref.current.clientHeight}) : name)
})
