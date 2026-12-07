// Translate full-file search coordinates into painter coordinates without a second file read.
import { designText, editBounds } from './srw-edits.js'
import { parsePainter } from './srw-model.js'

const snapshots = new WeakMap(), lineTables = new WeakMap(), stride = 128
const pause = () => new Promise(resolve => setTimeout(resolve,0))
function previous(items, value, start) {
  let lo = 0, hi = items.length
  while (lo < hi) { const mid = (lo+hi) >>> 1; if (start(items[mid]) <= value) lo = mid+1; else hi = mid }
  return lo-1
}
const identity = v => v, startOf = v => v.start
// One integer per 128 lines, constructed lazily and in cancellable slices, reused on repeat clicks.
async function coordinates(model, text, signal) {
  let starts = lineTables.get(model)
  if (!starts) {
    starts = [0]; let next = 0, line = 0, until = performance.now()+5
    while ((next = text.indexOf('\n',next)) !== -1) {
      next++
      if (++line % stride === 0) {
        starts.push(next)
        if (performance.now() >= until) { await pause(); signal.throwIfAborted(); until = performance.now()+5 }
      }
    }
    lineTables.set(model, starts)
  }
  return {
    offset(line,column) {
      const chunk = Math.floor((line-1)/stride)
      if (chunk >= starts.length) return text.length
      let at = starts[chunk]
      for (let i=(line-1)%stride; i; i--) { const end = text.indexOf('\n',at); if (end < 0) return text.length; at=end+1 }
      const end = text.indexOf('\n',at); return Math.min(at+column, end < 0 ? text.length : end)
    },
    position(offset) {
      const chunk = previous(starts,offset,identity); let line = chunk*stride+1, at = starts[chunk], end
      while ((end=text.indexOf('\n',at)) !== -1 && end < offset) { line++; at=end+1 }
      return {line,column:offset-at}
    },
  }
}
function parsed(text,path,signal) {
  return new Promise((resolve,reject) => {
    signal.throwIfAborted()
    const stop = parsePainter(text,path,model => {signal.removeEventListener('abort',abort); resolve(model)})
    function abort() { stop(); reject(signal.reason) }
    signal.addEventListener('abort',abort,{once:true})
  })
}
async function snapshot(session, draft, signal) {
  const patches = draft ? session.edits.patches : session.edits.saved
  if (!patches.size) return session
  const stamp = draft ? session.edits.revision : patches, last = snapshots.get(session)
  if (last?.stamp === stamp && last.draft === draft) return last
  const text = designText(session,patches), model = await parsed(text,session.path,signal)
  const current = {text,model,stamp,draft}; snapshots.set(session,current); return current
}
function containing(ranges,offset) {
  const i = previous(ranges,offset,startOf), r = ranges[i]
  return r && offset < (r.sourceEnd ?? r.end) ? r : null
}
export async function findPainterPosition(session,jump,signal) {
  signal.throwIfAborted()
  const {model,text} = await snapshot(session,!!jump.draft,signal)
  const coords = await coordinates(model,text,signal); signal.throwIfAborted()
  const at = coords.offset(jump.line,jump.column), root = session.model.root
  if (!root) return null
  const rel = (from,to) => {
    const a=coords.position(from), b=coords.position(Math.max(from,to))
    return {line:b.line-a.line+1,column:b.line===a.line ? b.column-a.column : b.column}
  }
  // Directives inside a script may belong to a declaration page or a layout object.
  if (!session.isSrd && !session.isSrm) for (const kind of ['instance','shared','localExternal']) {
    const ranges = model.declares[kind], r = containing(ranges,at)
    if (!r) continue
    const pos = rel(r.start,at)
    for (const part of ranges) {
      if (part === r) break
      let end = part.end
      if (!part.inline && text[end-1] === '\n') end--
      pos.line += rel(part.start,end).line
    }
    return {view:'variables',object:r.owner || root.id,declare:kind,key:'declare:'+kind,...pos}
  }
  const range = containing(model.objectRanges,at), obj = session.model.objects.get(range?.object)
  if (obj) {
    const hidden = obj.base?.toLowerCase() === 'datawindow' && obj.props.visible?.toLowerCase() === 'false'
    return {view:session.isSrd ? 'layout' : !session.hasLayout || obj.nonvisual ? 'properties' : hidden ? 'controls' : 'layout',object:obj.id}
  }
  if (session.isSrd) return null
  const script = containing(model.scripts,at)
  if (!script) return null
  const owner = session.model.objects.get(script.owner)
  // Editing one body shifts subsequent offsets (and IDs), not the owner's overload order.
  const live = model === session.model ? script : owner?.scripts[model.objects.get(script.owner).scripts.indexOf(script)]
  if (!live || live.kind !== script.kind || live.name !== script.name) return null
  const bounds = !session.readOnly && editBounds(script,text) || script
  return {view:'script',object:owner.id,script:live.id,key:live.id,...rel(bounds.start,Math.min(at,bounds.end))}
}
