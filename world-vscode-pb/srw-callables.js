// Callable metadata is shared by completion and hover. No source documents or editor views
// are retained in these indexes (even a substring can otherwise pin a multi-MB export).
const encoder = new TextEncoder(), decoder = new TextDecoder()
const copy = s => decoder.decode(encoder.encode(s))
const aliases = new Map(Object.entries({integer:'int',unsignedinteger:'uint',unsignedlong:'ulong',character:'char',dec:'decimal'}))
const normal = type => type.toLowerCase().replace(/^[^\[]+/,s => aliases.get(s) || s)

// Same delimiter/quote rules when reading a signature and when filling an unfinished
// call. Slots refer to original offsets so accepting an overload never rewrites an expression.
function argumentSlots(tail, allowOpen = false) {
  const open = /^\s*\(/.exec(tail)
  if (!open) return null
  let start = open[0].length, quote = '', block = false, line = false
  const stack = [], slots = []
  const finish = (end,closed) => ({slots:[...slots,{from:start,to:end}],end,closed})
  for (let i=start;i<tail.length;i++) {
    const c=tail[i], next=tail[i+1]
    if (line) { if (c==='\n') line=false; continue }
    if (block) { if (c==='*' && next==='/') { block=false; i++ } continue }
    if (quote) { if (c==='~') i++; else if (c===quote) quote=''; continue }
    if (c==='/' && next==='/') {
      if (allowOpen && !stack.length) return finish(i,false)
      line=true; i++; continue
    }
    if (c==='/' && next==='*') { block=true; i++; continue }
    if (c==='"' || c==="'") { quote=c; continue }
    if (!stack.length) {
      if (c===')') return finish(i,true)
      if (c===',') {
        if (slots.length>=128) return null
        slots.push({from:start,to:i}); start=i+1; continue
      }
      if (allowOpen && (c===';' || (c==='\n' && !/[&\\][ \t\r]*$/.test(tail.slice(start,i))))) return finish(i,false)
    }
    if ('([{'.includes(c)) stack.push(c==='(' ? ')' : c==='[' ? ']' : '}')
    else if (')]}'.includes(c) && stack.pop()!==c) return null
  }
  return allowOpen && !quote && !block && !line && !stack.length ? finish(tail.length,false) : null
}
export function callArguments(tail) {
  const parsed=argumentSlots(tail)
  if (!parsed) return null
  const args=parsed.slots.map(({from,to})=>tail.slice(from,to).trim())
  return args.length===1 && !args[0] ? [] : args.every(Boolean) ? args : null
}
const formal = /^(?:(?:readonly|ref)\s+)*([\w$#-]+)(\[\])?\s+([\p{L}_$][\p{L}\p{N}_$#-]*)\s*(\[[^\]]*\])?$/iu
const paramType = param => {
  if (param === '...') return '...'
  const m=formal.exec(param.trim())
  return m ? normal(m[1])+(m[2] || m[4] ? '[]' : '') : '?'
}
// Compute insertions only, on explicit Enter. `tail` starts just after the method
// name; `caret` and returned positions are relative to it. No document/index scans.
export function completeCall(tail,caret,signature,truncated=false) {
  const formals=callArguments(signature.slice(signature.indexOf('('))), parsed=argumentSlots(tail,true)
  if (!formals || !parsed || caret<parsed.slots[0].from || caret>parsed.end) return null
  const {slots,end,closed}=parsed
  if (!closed && ((truncated && end===tail.length) || tail.slice(caret,end).trim())) return null
  const variadic=formals.at(-1)==='...', names=(variadic ? formals.slice(0,-1) : formals).map(p=>formal.exec(p)?.[3])
  if (names.some(n=>!n)) return null
  const empty=slots.length===1 && !tail.slice(slots[0].from,end).trim(), count=empty ? 0 : slots.length
  if (!variadic && count>names.length) return null
  const changes=[]
  let added=0
  const add=(from,insert)=>{
    const last=changes.at(-1)
    if (last?.from===from) last.insert+=insert; else changes.push({from,insert})
    added+=insert.length
  }
  for (let i=0;i<count;i++) {
    const {from,to}=slots[i]
    if (tail.slice(from,to).trim()) continue
    if (!names[i]) return null // no formal name for an empty variadic slot
    add(to,(i && from===to ? ' ' : '')+names[i])
  }
  if (count<names.length) add(end,(count ? ', ' : '')+names.slice(count).join(', '))
  if (!closed) add(end,')')
  return {changes,head:end+added+(closed ? 1 : 0)}
}
export class CallableIndex {
  constructor(globalOnly = false) { this.globalOnly=globalOnly; this.groups=new Map(); this.weight=0 }
  add(name, snippet, priority, kind, declaredOn) {
    const label = copy(name), key = label.toLowerCase()
    const doc = copy(snippet)
    const signature = doc.replace(/^(?:[^\S\n]*\/\/[^\n]*\n)*/,'').replace(/[&\\]\s*\n\s*/g,' ').trim()
    const at = signature.indexOf('('), args = at < 0 ? null : callArguments(signature.slice(at)), types = args?.map(paramType)
    const id = types && !types.includes('?') ? `${kind === 'event' ? 'event' : 'call'}:${types.join(',')}` : signature.toLowerCase()
    let group = this.groups.get(key)
    if (!group) this.groups.set(key,group={label,entries:new Map()})
    const old = group.entries.get(id)
    if (old && old.priority >= priority) {
      if (declaredOn && old.declaredOn !== declaredOn && !old.overrides?.includes(declaredOn)) (old.overrides ||= []).push(declaredOn)
      return
    }
    group.entries.set(id,{doc,signature,types,priority,kind,declaredOn,
      ...(declaredOn && old?.declaredOn && old.declaredOn !== declaredOn && {overrides:[old.declaredOn,...(old.overrides || [])]})})
    this.weight += doc.length+signature.length+96 - (old ? old.doc.length+old.signature.length+96 : 0)
  }
  lookup(name) { return this.groups.get(name.toLowerCase())?.entries.values() }
  options() {
    return this.sorted ||= [...this.groups].sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0).map(([key,g]) => {
      const first = g.entries.values().next().value
      return [key,{label:g.label,type:first.kind === 'event' ? 'method' : 'function',detail:g.entries.size > 1 ? `${g.entries.size} 个重载` : first.signature,boost:6}]
    })
  }
}
export function rankCalls(entries, actual, partial = false) {
  const all = [...entries]
  if (!actual) return all
  const arity = all.filter(({types:t}) => t && (t.at(-1) === '...' ? partial || actual.length >= t.length-1 : partial ? actual.length <= t.length : actual.length === t.length))
  if (!arity.length) return partial ? all.filter(e=>!e.types) : all // no known signature has room for another argument
  const known = actual.map(t => t && normal(t))
  let best = -1, result = []
  for (const entry of arity) {
    let score = 0
    for (let i=0;i<actual.length;i++) {
      if (!known[i] || known[i] === 'any') continue
      const t = entry.types[i]
      if (known[i] === t) score++
      else if (t && t !== 'any' && t !== '...' && t !== '?') { score = -1; break }
    }
    if (score < 0 || score < best) continue
    if (score > best) { best=score; result=[] }
    result.push(entry)
  }
  return result.length ? result : arity
}

// Per-project LRU. In-flight work is shared even if a newer completion supersedes
// the old prefix. Evict/refresh aborts builds. Cache only extracted metadata.
export function callableCache() {
  const entries = new Map(), identities = new WeakMap(); let next=0
  const drop = key => {
    const e=entries.get(key); if (!e) return
    entries.delete(key); clearTimeout(e.idle); e.controller.abort()
  }
  function wait(key,e,signal) {
    if (e.value) return Promise.resolve(e.value)
    clearTimeout(e.idle); e.users++
    return new Promise((resolve,reject) => {
      let done=false
      const release = () => {
        if (done) return false
        done=true; e.users--; signal?.removeEventListener('abort',abort); return true
      }
      const abort = () => {
        if (!release()) return
        reject(signal.reason)
        // Consecutive prefix queries can briefly have no subscribers in between.
        if (!e.users && !e.value && entries.get(key)===e)
          e.idle=setTimeout(()=>{ if (!e.users && !e.value && entries.get(key)===e) drop(key) },200)
      }
      signal?.addEventListener('abort',abort,{once:true})
      e.task.then(value=>{ if (release()) resolve(value) },err=>{ if (release()) reject(err) })
    })
  }
  return {
    id(obj) { if (!obj) return 0; if (!identities.has(obj)) identities.set(obj,++next); return identities.get(obj) },
    get(key,build,signal) {
      signal?.throwIfAborted()
      let entry = entries.get(key)
      if (entry && entry.expires < Date.now()) { drop(key); entry=null }
      if (entry) { entries.delete(key); entries.set(key,entry); return wait(key,entry,signal) }
      entry={controller:new AbortController(),expires:Infinity,weight:0,users:0}; entries.set(key,entry)
      while (entries.size>6) drop(entries.keys().next().value)
      entry.task=Promise.resolve().then(() => build(entry.controller.signal)).then(index => {
        entry.controller.signal.throwIfAborted(); clearTimeout(entry.idle)
        entry.expires=Date.now()+30_000; entry.weight=index.weight; entry.value=index
        if (index.weight > 1024*1024) entries.delete(key) // serve oversized catalogs once, don't displace small hot targets
        else {
          let total=0; for (const e of entries.values()) total+=e.weight
          while (total>1024*1024) { const [k,e]=entries.entries().next().value; total-=e.weight; drop(k) }
        }
        return index
      }).catch(err => { if (entries.get(key)===entry) drop(key); throw err })
      return wait(key,entry,signal)
    },
    clear() { for (const k of entries.keys()) drop(k) },
  }
}
