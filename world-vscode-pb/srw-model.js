import nativeNames from './runtime-api/native-objects.json' with {type:'json'}
const nativeObjects = new Set(nativeNames)
/** Static PB export reader. Scripts are source ranges, never evaluated or duplicated per view. */
import { createMenuReader } from './srm-model.js'
import { bindingCode, eachBinding } from './srw-bindings.js'
import { scanSrd } from './srd-model.js'

const ident = '[\\w$#-]+'
const typeHeader = /^(global\s+)?type\s+([\w$#-]+)\s+from\s+([\w$#`-]+)(?:\s+within\s+([\w$#-]+))?/i
const fnHeader = new RegExp(`^(?:(?:public|protected|private|global|local|shared)\\s+)*(function|subroutine)\\s+(?:${ident}(?:\\[\\])?\\s+)?(${ident})\\s*\\(`, 'i')
const eventHeader = /^event\s+(?:type\s+[\w$#-]+\s+)?([\w$#-]+)\b/i
const prop = /^(?:(?:[\w$#-]+)\s+)?([\w.]+)\s*=\s*(.+)$/i
const nonVisual = /^(?:nonvisualobject|transaction|datastore|pipeline|timing|error|dynamicdescriptionarea|dynamicstagingarea|inet|internetresult|message|oleobject|mailSession)$/i
// An SRU may derive from a standard visual control even without overriding its dimensions.
const visualBases = new Set('userobject window graphicalobject graphicobject dragobject windowobject animation checkbox commandbutton datawindow dropdownlistbox dropdownpicturelistbox editmask graph groupbox hprogressbar hscrollbar htrackbar inkedit inkpicture line listbox listview mdiclient multilineedit olecontrol olecustomcontrol oval picture picturebutton picturehyperlink picturelistbox polygon radiobutton rectangle richtextedit roundrectangle singlelineedit statichyperlink statictext tab tabpage treeview vprogressbar vscrollbar vtrackbar'.split(' '))
const lower = s => s.toLowerCase()
const prefixes = new Map(Object.entries({ cb: 'commandbutton', dw: 'datawindow', st: 'statictext', tv: 'treeview', mle: 'multilineedit', sle: 'singlelineedit', pb: 'picturebutton' }))
// Preserve quoted text and strip comments only outside PB strings (~ escapes the next character).
function codeLine(raw, lex) {
  if (!lex.block && !lex.quote && !/["'\/]/.test(raw)) return raw
  let out = '', start = 0
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i], next = raw[i + 1]
    if (lex.block) {
      if (c === '*' && next === '/') { lex.block = false; start = ++i + 1 }
    } else if (lex.quote) {
      if (c === '~') i++; else if (c === lex.quote) lex.quote = ''
    } else if (c === '"' || c === "'") lex.quote = c
    else if (c === '/' && next === '/') return out + raw.slice(start, i)
    else if (c === '/' && next === '*') { out += raw.slice(start, i) + ' '; lex.block = true; i++ }
  }
  return out + (lex.block ? '' : raw.slice(start))
}
function literal(value) {
  const v = value.trim(), q = v[0]
  return (q === '"' || q === "'") && v.endsWith(q) ? v.slice(1, -1).replace(/~(.)/g, (_, c) => ({ n: '\n', r: '\r', t: '\t' }[c] ?? c)) : v
}
function* assignments(text) {
  let start = 0, quote = ''
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quote) { if (c === '~') i++; else if (c === quote) quote = '' }
    else if (c === '"' || c === "'") quote = c
    else if (c === ';') { yield text.slice(start, i); start = i + 1 }
  }
  yield text.slice(start)
}
// A list row represents one declaration, not the optional script body after its first statement.
// Read following lines only for continued headers. Keep script editing offsets tied to the source.
function memberSignature(code, source, next) {
  if (!code.includes(';') && !/[&\\]$/.test(code)) return code
  const lex = {block:false, quote:''}
  const parts = []
  for (;;) {
    const head = assignments(code).next().value.trimEnd()
    if (head.length < code.trimEnd().length || !/[&\\]$/.test(head) || next >= source.length) {
      parts.push(head); return parts.join(' ')
    }
    parts.push(head.slice(0,-1).trimEnd())
    const end = source.indexOf('\n', next)
    code = codeLine(source.slice(next, end < 0 ? source.length : end), lex).trim()
    next = end < 0 ? source.length : end+1
  }
}
export const pbX = n => Math.round(Number(n) * 7 / 32)
export const pbY = n => Math.round(Number(n) / 4)
export function* scanSrw(text, filename) {
  // Application type prototypes are global by ownership, not by access modifier.
  const extension = lower(filename.split('.').pop()), sru = extension === 'sru', sra = extension === 'sra'
  const declares = { global: [], shared: [], instance: [], globalExternal: [], localExternal: [] }
  const model = { objectRanges: [], root: null, objects: new Map(), scripts: [], variables: declares.instance, declares, isApplication: sra, partial: false }
  const menu = extension === 'srm' && createMenuReader(literal)
  const stem = lower(filename.split(/[\\/]/).pop().replace(/\.sr[wuam]$/i, ''))
  let owner, typeRange, section = '', sectionKind = '', block = null, variable = null, directive = false, ignored = false
  let variableAccess = 'public', prototypes
  const lex = { block: false, quote: '' }
  const object = (name, base, within = '') => {
    const id = lower(name)
    let obj = model.objects.get(id)
    if (!obj) { obj = { id, name, base, within: lower(within), props: Object.create(null), scripts: [], children: [] }; model.objects.set(id, obj) }
    return obj
  }
  const assign = (obj, s) => { const m = prop.exec(s); if (m && obj) obj.props[lower(m[1])] = literal(m[2]) }
  for (let start = 0, line = 1; start < text.length; line++) {
    const end = text.indexOf('\n', start), next = end < 0 ? text.length : end + 1
    const eol = end < 0 ? next : end, raw = text.slice(start, text.charCodeAt(eol - 1) === 13 ? eol - 1 : eol), offset = start
    start = next
    if (!(line % 128)) yield
    const trimmed = raw.trim()
    if (!lex.block && !lex.quote && trimmed.startsWith('@') && !/^@end\b/i.test(trimmed)) {
      const head = /^@([\w$#-]+)\.(sr\w)\.(?:([\w$#-]+)\.)?(.+)$/i.exec(trimmed)
      if (head) {
        ignored = lower(head[2]) !== extension || lower(head[1]) !== stem; block = null; section = ''; directive = !ignored
        if (!ignored) {
          model.partial = true; model.root ||= object(head[1], menu ? 'menu' : sra ? 'application' : sru ? '' : 'window')
          owner = head[3] ? object(head[3], menu ? 'menu' : prefixes.get(lower(head[3]).split('_')[0]) || 'userobject', model.root.id) : model.root
        }
      }
    }
    if (ignored) continue
    if (directive && !lex.block && !lex.quote && trimmed.startsWith('//:')) {
      const cmd = /^\/\/:(\w+):(.*)$/i.exec(trimmed)
      if (cmd && owner) {
        const op = lower(cmd[1]), val = cmd[2].trim()
        if (['set_attribute','set_win_attribute','ctrl_type','within'].includes(op))
          model.objectRanges.push({start:offset,end:next,object:(op === 'set_win_attribute' ? model.root : owner).id})
        // Never let a script textarea overwrite layout directives or overlapping variable ranges.
        if (block && block.editStart != null) {
          if (!text.slice(block.editStart, offset).trim()) block.editStart = next
          else block.editStart = null
        }
        if (op === 'set_attribute' || op === 'set_win_attribute') for (const s of assignments(val)) assign(op === 'set_win_attribute' ? model.root : owner, s.trim())
        if (op === 'ctrl_type') owner.base = val
        if (op === 'within') owner.within = lower(val)
        if (op === 'type_variables' || (sra && op === 'global_variables')) declares[op === 'type_variables' ? 'instance' : 'global'].push({ start: offset + raw.indexOf(':', raw.indexOf('//:') + 3) + 1, end: offset + raw.length, owner: owner.id, inline: true, complete: true })
      }
      continue
    }
    const insideString = Boolean(lex.quote)
    let code = codeLine(raw, lex).trim()
    if (insideString || !code) continue
    if (directive) code = code.replace(/^@[\w$#-]+\.sr[wuam]\.(?:[\w$#-]+\.)?/i, '').replace(/^@end\s/i, 'end ')
    if (block) {
      if (blockEnds[block.kind].test(code)) { block.sourceEnd = next; block.end = offset; block.complete = true; block = null }
      else if (menu && block.kind === 'on' && lower(block.name) === 'create') menu.read(model.objects.get(block.owner), code)
      continue
    }
    if (section) {
      if (section === 'type') typeRange.end = next
      if (section === 'forward') {
        const type = (menu ? menu.typeHeader : typeHeader).exec(code)
        if (type) model.objectRanges.push({start:offset,end:next,object:lower(type[2])})
      }
      if (sra && section === 'forward') {
        const ref = /^global\s+([\w$#-]+)\s+([\w$#-]+)$/i.exec(code)
        if (ref && nonVisual.test(ref[1])) object(ref[2], ref[1], stem)
      }
      if (section === 'type' && owner === model.root && /^end\s+type$/i.test(code)) model.variableInsertion = next
      if (section === 'type' && !/^end\s+type\b/i.test(code)) {
        assign(owner, code)
        const event = eventHeader.exec(code)
        if (event && owner) (owner.declaredMembers ||= []).push({name:event[1],kind:'event',signature:memberSignature(code,text,next)})
      }
      if (section === 'prototypes' && sectionKind === 'forward') {
        const fn = fnHeader.exec(code)
        if (fn && model.root) (model.root.declaredMembers ||= []).push({name:fn[2],kind:lower(fn[1]),signature:memberSignature(code,text,next)})
      }
      if (section === 'variables' && !/^end\s+variables\b/i.test(code)) {
        if (variable && owner && owner === model.root) {
          const access = /^(public|protected|private):$/i.exec(code)
          if (access) variableAccess = lower(access[1])
          const visibility=/^(public|protected|private)\s+/i.exec(code)?.[1] || variableAccess
          if (lower(visibility)!=='private') eachBinding(code,(name,spelling,type,array)=>{
            owner.instanceTypes ||= Object.create(null)
            owner.instanceTypes[lower(name)]=spelling+(array ? '[]' : '')
          })
          const enumInit = /^(?:(?:public|protected|private)\s+)?([\w$#-]+)\s+([\w$#-]+)\s*=\s*([\w$#-]+!)\s*$/i.exec(code)
          if (enumInit && lower(visibility)!=='private') {
            owner.instanceProps ||= Object.create(null)
            owner.instanceProps[lower(enumInit[2])] = enumInit[3]
          }
          const scalar = /^(?:(public|private|protected)\s+)?(string|boolean|u?long|unsignedlong|u?int|integer|unsignedinteger|longlong|byte|double|real|decimal|dec)\s+([\w$#-]+)(?:\s*=\s*(.+))?$/i.exec(code)
          if (scalar && lower(scalar[1] || variableAccess) !== 'private') {
            owner.instanceProps ||= Object.create(null)
            owner.instanceProps[lower(scalar[3])] = scalar[4] ? literal(scalar[4]) : ({ boolean: 'false', string: '' }[lower(scalar[2])] ?? '0')
          }
        }
        const ref = /^([\w$#-]+)\s+([\w$#-]+)\s*$/i.exec(code)
        if (ref && nonVisual.test(ref[1])) object(ref[2], ref[1], owner?.id)
      }
      if (section === 'prototypes' && sectionKind === 'type') {
        const last = prototypes.runs.at(-1), closing = /^end\s+prototypes$/i.test(code)
        // Only a new declaration changes scope. Continued signatures, comments,
        // indentation and blank lines belong to the same editable source run.
        const kind = sra || /^global\b/i.test(code) ? 'globalExternal'
          : /^(?:(?:public|protected|private|local)\s+)*(?:function|subroutine)\b/i.test(code) ? 'localExternal' : last?.kind || 'localExternal'
        if ((!closing && kind !== last?.kind) || (closing && !last && offset > prototypes.start)) {
          if (last) last.end = offset
          const run = { kind, start: last ? offset : prototypes.start, end: text.length, owner: owner?.id }
          prototypes.runs.push(run); declares[kind].push(run)
        }
        if (closing) {
          if (prototypes.runs.length) prototypes.runs.at(-1).end = offset
          for (const run of prototypes.runs) run.complete = true
          model.prototypeInsertion ??= offset
          section = ''; sectionKind = ''
        }
        continue
      }
      if (lower(code) === `end ${section}`) {
        if (section === 'variables') for (const range of declares[sectionKind]) if (range.end > offset) { range.end = offset; range.complete = true }
        variable = null; section = ''; sectionKind = ''
      }
      continue
    }
    if (/^forward$/i.test(code)) { section = 'forward'; continue }
    if (/^(type|forward)\s+prototypes$/i.test(code)) {
      section = 'prototypes'; sectionKind = /^type/i.test(code) ? 'type' : 'forward'
      if (sectionKind === 'type') { prototypes = { start: next, runs: [] }; model.hasPrototypes = true }
      continue
    }
    if (/^(type|shared|global)\s+variables$/i.test(code)) {
      variableAccess = 'public'; section = 'variables'
      sectionKind = /^type/i.test(code) ? 'instance' : /^shared/i.test(code) ? 'shared' : 'global'
      const range = { start: next, end: text.length, owner: owner?.id, kind: sectionKind }
      declares[sectionKind].push(range)
      if (sectionKind === 'instance') variable = range
      continue
    }
    if (model.root && lower(code).split(/\s+/).join(' ') === `global ${model.root.id} ${model.root.id}`) model.variableInsertion = next
    const type = (menu ? menu.typeHeader : typeHeader).exec(code)
    if (type) {
      owner = object(type[2], type[3], type[4]); section = 'type'
      model.objectRanges.push(typeRange = {start:offset,end:next,object:owner.id})
      if (type[1] || (!model.root && !type[4])) model.root = owner
      if (sru && owner === model.root) owner.autoInstantiate = /\bautoinstantiate\b/i.test(code.slice(type[0].length))
      continue
    }
    const ev = eventHeader.exec(code), fn = !ev && fnHeader.exec(code), life = !ev && !fn && (menu ? menu.lifeHeader : /^on\s+([\w$#-]+)\.([\w$#-]+)/i).exec(code)
    if ((sru || sra) && !model.root && (fn || ev)) { model.partial = true; model.root = owner = object(stem, sra ? 'application' : '') }
    const target = life ? model.objects.get(lower(life[1])) : owner || model.root
    if ((!ev && !fn && !life) || !target) continue
    const kind = ev ? 'event' : fn ? lower(fn[1]) : 'on', name = ev ? ev[1] : fn ? fn[2] : life[2]
    block = { id: `${target.id}:${kind}:${lower(name)}:${offset}`, owner: target.id, name, kind, line, start: offset, end: text.length,
      signature: memberSignature(code,text,next) }
    const semi = raw.indexOf(';')
    // Leave the signature and the terminating end event/function/on outside the editable body.
    block.editStart = life ? next : semi < 0 ? null : raw.slice(semi + 1).trim() ? offset + semi + 1 : next
    target.scripts.push(block); model.scripts.push(block)
  }
  let finalized = 0
  for (const obj of model.objects.values()) {
    if (!(++finalized % 128)) yield
    // PB can export an event body as just "event ue_name;" with its signature in the type declaration.
    if (obj.declaredMembers?.length) {
      const events = new Map()
      for (const m of obj.declaredMembers) if (m.kind==='event') {
        const name=lower(m.name); events.set(name,events.has(name)?null:m.signature)
      }
      for (const m of obj.scripts) if (m.kind==='event' && /^event\s+[\w$#-]+$/i.test(m.signature))
        m.definition=events.get(lower(m.name)) || undefined
    }
    obj.nonvisual = nonVisual.test(obj.base)
    if (obj !== model.root) (model.objects.get(obj.within) || model.root)?.children.push(obj)
  }
  if (menu) menu.link(model)
  const root = model.root
  // For external ancestors only use evidence local to the export, never a name prefix or script text.
  model.hasLayout = sru ? Boolean(root && !root.nonvisual && (visualBases.has(lower(root.base)) || root.props.width != null || root.props.height != null ||
    root.children.some(o => o.within && !o.nonvisual && lower(o.base) !== 'structure'))) : !sra
  if (sru && root?.base && !visualBases.has(lower(root.base)) && !nonVisual.test(root.base)) model.customBase = root.base
  if (root && !model.hasLayout) root.nonvisual = true
  return model
}
const blockEnds = { event: /^end\s+event\b/i, on: /^end\s+on\b/i, function: /^end\s+function\b/i, subroutine: /^end\s+subroutine\b/i }

// Navigation is a one-member query, not a second painter model or a project-wide symbol index.
// Walk the live target once (CodeMirror Text or a native source string), retaining just two line numbers.
function* sourceLines(text, from = 0, to = text.length) {
  if (from >= to) { yield ''; return }
  do {
    const end = text.indexOf('\n', from)
    if (end < 0 || end >= to) { yield text.slice(from,to); return }
    yield text.slice(from,end); from = end+1
  } while (from < to)
}

// Copy only a bounded neighbourhood, never split an entire export to format a hover.
// `at` is a physical offset for strings, a CodeMirror offset for a live declaration draft.
function callableExcerpt(source, at) {
  const slice = (a,b) => typeof source === 'string' ? source.slice(a,b) : source.sliceString(a,b)
  const flat = typeof source === 'string', comments = []
  // Usually the previous line is not a comment and the signature is one line. Don't
  // split 8 KiB around *each* declaration while building a large object's index.
  for (let end=at-1; end>0 && comments.length<12;) {
    const start=flat ? source.lastIndexOf('\n',end-1)+1 : source.lineAt(end).from
    if (at-start>4096) break
    const prev=slice(start,end).replace(/\r$/,'')
    if (!/^\s*\/\//.test(prev)) break
    comments.unshift(prev); end=start-1
  }
  // Include continued signatures but not the next overload or same-line body.
  for (let start=at;start<source.length && start-at<4096;) {
    const lf=flat ? source.indexOf('\n',start) : source.lineAt(start).to
    const line=slice(start,Math.min(lf<0 ? source.length : lf,at+4096)).replace(/\r$/,'')
    if (start!==at && (fnHeader.test(line.trim()) || /^(?:end\s+prototypes|\/\/|$)/i.test(line.trim()))) break
    let quote = '', end = line.length
    for (let i=0; i<line.length; i++) {
      const c = line[i]
      if (quote) { if (c === '~') i++; else if (c === quote) quote = '' }
      else if (c === '"' || c === "'") quote = c
      else if (c === '/' && line[i+1] === '/') break
      else if (c === ';') { end = i; break }
    }
    comments.push(line.slice(0,end).replace(/\\\s*$/,''))
    if (lf<0 || end < line.length || !/[&\\]\s*$/.test(line)) break
    start=lf+1
  }
  return comments.join('\n')
}

// Reuse this painter's parsed objects and scripts. Only an unmatched name needs a walk of
// its declaration pages; never materialize the full draft or a second index to find one row.
export async function findPainterMember(session, scope, member, signal, calls = null) {
  signal.throwIfAborted()
  const model = session.model, owner = model.objects.get(lower(scope)), name = lower(member)
  if (!owner) return null
  if (calls) {
    if (!calls.globalOnly) {
      let visited=0, until=performance.now()+5
      for (const group of [owner.inheritedMembers || [], owner.declaredMembers || [], owner.scripts]) for (const m of group) {
        if (m.kind !== 'on') calls.add(m.name,group===owner.scripts ? callableExcerpt(session.text,m.start) : m.signature,
          group===owner.scripts ? 2 : 0,m.kind)
        if (!(++visited%128) && performance.now()>=until) { await new Promise(r=>setTimeout(r,0)); signal.throwIfAborted(); until=performance.now()+5 }
      }
    }
  } else {
    const script = owner.scripts.find(s => lower(s.name) === name)
    if (script) return { view:'script', object:owner.id, script:script.id, key:script.id, line:1 }
    const child = model.objects.get(name)
    if (child?.within === owner.id) return { object:child.id, view:child.nonvisual || !session.hasLayout ? 'properties'
      : lower(child.base) === 'datawindow' && lower(child.props.visible || '') === 'false' ? 'controls' : 'layout' }
  }
  if (session.isSrm) return calls
  let visited = 0, until = performance.now()+5
  for (const kind of ['localExternal','instance','shared','globalExternal','global']) {
    if (calls && (!kind.endsWith('External') || calls.globalOnly && kind !== 'globalExternal')) continue
    if (!calls && !model.isApplication && kind.startsWith('global')) continue // These panes show the application's SRA, not this file.
    const key = `declare:${kind}`, patch = session.edits.patches.get(key), ranges = model.declares[kind]
    const owned = r => (r.owner || model.root?.id) === owner.id
    if (patch ? (ranges.length ? !ranges.every(owned) : owner !== model.root) : !ranges.some(owned)) continue
    let line = 0
    // Original ranges are joined with one newline in the pane; a modified page is already one CM Text.
    for (const range of patch ? [null] : ranges) {
      const lex = {mode:''}, relevant = !range || owned(range)
      let offset = range?.start || 0
      for (const raw of patch ? patch.doc.iterLines() : sourceLines(session.text,range.start,range.end)) {
        const at = offset; offset += raw.length+1
        line++
        if (!(++visited % 128) && performance.now() >= until) {
          await new Promise(resolve => setTimeout(resolve,0)); signal.throwIfAborted(); until = performance.now()+5
        }
        if (!relevant) continue
        const code = bindingCode(raw,lex).trim()
        if (calls) {
          const fn = fnHeader.exec(code)
          if (fn) calls.add(fn[2],callableExcerpt(patch?.doc || session.text,at),2,lower(fn[1]))
          continue
        }
        if (!lower(code).includes(name)) continue
        let found = false
        if (kind.endsWith('External')) found = lower(fnHeader.exec(code)?.[2] || '') === name
        else for (const stmt of code.split(';')) eachBinding(stmt, id => { if (lower(id) === name) found = true })
        if (found) return {view:'variables', object:owner.id, declare:kind, key, line}
      }
    }
  }
  return calls
}
export async function findMemberDefinition(text, scope, member, signal, calls = null) {
  scope = lower(scope); member = lower(member)
  let owner = scope, section = '', body = '', declaration, typeLine, line = 0, until = performance.now()+5
  let offset = 0, typePrototypes = false
  const lex = { mode:'' }
  for (const raw of typeof text === 'string' ? sourceLines(text) : text.iterLines()) {
    const at = offset; offset += raw.length+1
    if (!(line++ % 128)) {
      if (performance.now() >= until) { await new Promise(resolve => setTimeout(resolve,0)); until = performance.now()+5 }
      signal?.throwIfAborted()
    }
    const code = bindingCode(raw, lex).trim()
    if (!code) continue
    const directive = /^@([\w$#-]+)\.sr\w\.(?:([\w$#-]+)\.)?(.+)$/i.exec(code)
    const header = directive ? directive[3] : code
    if (directive) { owner = lower(directive[2] || directive[1]); section = body = '' }
    if (body) { if (blockEnds[body].test(header.replace(/^@end\b/i,'end'))) body = ''; continue }
    if (section === 'forward') { if (/^end\s+forward$/i.test(header)) section = ''; continue }
    if (/^end\s+(?:prototypes|type|variables)$/i.test(header)) { section = ''; continue }
    if (/^forward$/i.test(header)) { section = 'forward'; continue }
    if (/^(?:forward|type)\s+prototypes$/i.test(header)) { section = 'prototypes'; typePrototypes = /^type/i.test(header); continue }
    if (/^(?:global|type|shared)\s+variables$/i.test(header)) { section = 'variables'; continue }
    const type = typeHeader.exec(header)
    if (type) {
      owner = lower(type[2]); section = 'type'
      if (owner === scope) typeLine ??= line
      if (owner === member && lower(type[4] || '') === scope) declaration = line // Prefer the type body to its field in the container.
      continue
    }
    const fn = fnHeader.exec(header), ev = !fn && eventHeader.exec(header)
    if (fn || ev) {
      if (!section) body = fn ? lower(fn[1]) : 'event'
      if (owner === scope && calls) {
        if (!calls.globalOnly || section === 'prototypes' && typePrototypes)
          calls.add(fn ? fn[2] : ev[1],callableExcerpt(text,at),body || section === 'prototypes' && typePrototypes ? 2 : 0,fn ? lower(fn[1]) : 'event')
      } else if (owner === scope && lower(fn ? fn[2] : ev[1]) === member) {
        if (body) return { line, member:true }
        declaration ??= line // Prefer an implementation to a forward or external prototype.
      }
    } else if (!section && /^on\s+/i.test(header)) body = 'on'
    else if (!calls && !declaration && owner === scope && (section === 'variables' || section === 'type') && lower(header).includes(member)) {
      eachBinding(header, name => { if (lower(name) === member) declaration = line })
      const assigned = prop.exec(header)
      if (assigned && lower(assigned[1]) === member) declaration ??= line
    }
  }
  if (calls) return calls
  return {line:declaration || typeLine || 1, member:Boolean(declaration)}
}

// Keep the same cancellable, time-sliced indexing for the tab preset and for a regenerated source.
function parseAsync(text, path, ready, scan = scanSrw) {
  const parser = scan(text, path)
  let timer
  const tick = () => {
    const until = performance.now() + 6
    do { const result = parser.next(); if (result.done) { ready(result.value); return } } while (performance.now() < until)
    timer = setTimeout(tick, 0)
  }
  timer = setTimeout(tick, 0)
  return () => { clearTimeout(timer); parser.return() }
}

// Keep the declaring type when folding ancestor defaults into the painter. Never attach an
// ancestor's source ranges to the child's editable model (offsets belong to another file).
function inheritObject(child, parent) {
  const origins = new Map()
  for (const key of new Set([...Object.keys(parent.props),...Object.keys(parent.instanceTypes || {}),...Object.keys(parent.instanceProps || {})])) {
    const inherited = parent.propertyOrigins?.get(key) || [parent.name]
    origins.set(key, Object.hasOwn(child.props,key) || Object.hasOwn(child.instanceTypes || {},key) || Object.hasOwn(child.instanceProps || {},key) ? [child.name,...inherited] : inherited)
  }
  child.propertyOrigins = origins
  child.ancestors = [parent.name,...(parent.ancestors || [])]
  child.nativeBase = parent.nativeBase || parent.base
  child.props = {...parent.props,...child.props}
  child.instanceProps = {...parent.instanceProps,...child.instanceProps}
  child.instanceTypes = {...parent.instanceTypes,...child.instanceTypes}
  const members = [...parent.scripts,...(parent.declaredMembers || [])]
    .filter(m => m.kind !== 'on' && !/^private\s/i.test(m.signature))
    .map(({name,kind,signature,definition}) => ({name,kind,signature:definition || signature,declaredOn:parent.name}))
  child.inheritedMembers = members.concat(parent.inheritedMembers || [])
}

export function parsePainter(text, path, ready, readBase) {
  if (/\.srd$/i.test(path)) return parseAsync(text,path,ready,scanSrd)
  // A source-only scan is used by Git, hover and immutable draft indexes.
  if (!readBase) return parseAsync(text,path,ready)
  const controller=new AbortController(), {signal}=controller, sources=new Map(), resolved=new WeakSet()
  // Geometry projections belong to the defining SRU. They contain no editable script offsets
  // and can be shared by all instances, even when two SRUs use the same control names.
  const projected = new WeakMap(), projecting = new WeakSet(), overrides = new WeakMap()
  async function projectChildren(parent, model, file, depth) {
    if (!parent.children.length) return parent.layoutChildren || parent.children
    if (projected.has(parent)) return projected.get(parent)
    if (depth >= 32 || projecting.has(parent)) return []
    projecting.add(parent)
    const children = []
    let sinceYield = performance.now()
    for (const c of parent.layoutChildren || parent.children) {
      if ((children.length & 127) === 0 && performance.now() - sinceYield >= 6) {
        await new Promise(resume => setTimeout(resume,0)); sinceYield = performance.now()
      }
      if (signal.aborted) break
      if (c.layoutOnly) { children.push(c); continue }
      if (c.nonvisual || lower(c.base) === 'structure') continue
      if (!nativeObjects.has(lower(c.base))) await resolveBase(c,model,file,new Set(),depth+1)
      applyLayoutDefaults(c)
      if (c.nonvisual) continue
      children.push({id:c.id, name:c.name, base:c.nativeBase || c.base, props:c.props, layoutOnly:true,
        dataObjectFile:c.dataObjectFile || file, children:c.children.length ? await projectChildren(c,model,file,depth+1) : c.layoutChildren || c.children})
    }
    projecting.delete(parent); projected.set(parent,children)
    return children
  }
  function overlayChildren(obj, inherited) {
    if (!inherited.length) return
    if (!obj.children.length) { obj.layoutChildren = inherited; return }
    const local = new Map(obj.children.map(c => [c.id,c]))
    const layout = inherited.map(base => {
      const own = local.get(base.id)
      if (!own) return base
      local.delete(base.id)
      overrides.set(own,base)
      return own
    })
    obj.layoutChildren = layout.concat([...local.values()])
  }
  // Resolve explicit types first. Fallback geometry is not a local property declaration,
  // and an inherited child need not be redeclared in every intermediate ancestor file.
  function applyLayoutDefaults(own) {
    const base = overrides.get(own)
    if (!base) return
    overrides.delete(own)
    if (!Object.hasOwn(own.props,'dataobject')) own.dataObjectFile = base.dataObjectFile
    own.props = {...base.props,...own.props}
    if (!own.nativeBase && (lower(own.base) === own.id || own.base.includes('`'))) own.nativeBase = base.base
    if (!own.layoutChildren) overlayChildren(own,base.children)
  }
  let cancel
  const scan=(source,file)=>new Promise(resolve=>{cancel=parseAsync(source,file,resolve)})
  async function resolveBase(obj, model, file, seen, depth = 0) {
    const base=lower(obj.base || '')
    if (!base || nativeObjects.has(base) || resolved.has(obj) || depth>=32 || seen.size>=12 || seen.has(obj)) return
    const parts=base.split('`'), ext=obj===model.root || parts.length>1 ? file.split('.').pop().toLowerCase() : 'sru'
    let baseModel=model, target=model.objects.get(base), baseFile=file
    if (!target) {
      const key=file.replace(/[^\\/]*$/,'') + parts[0]+'.'+ext
      if (!sources.has(key)) {
        let loaded
        try { loaded=await readBase(parts[0],signal,ext,file) } catch { /* a library may be missing */ }
        if (signal.aborted) return
        const source=typeof loaded==='string' ? loaded : loaded?.source
        const ancestorPath=loaded?.path || key
        sources.set(key,typeof source==='string' ? {model:await scan(source,ancestorPath),file:ancestorPath} : null)
      }
      const loaded=sources.get(key)
      if (!loaded || loaded.model.root?.id!==parts[0]) return
      baseModel=loaded.model; baseFile=loaded.file; target=baseModel.objects.get(parts.at(-1))
    }
    if (!target || target===obj || seen.has(target)) return
    seen.add(obj); await resolveBase(target,baseModel,baseFile,seen,depth); seen.delete(obj)
    if (signal.aborted || (obj.id !== target.id && target.ancestors?.includes(obj.name))) return
    if (!Object.hasOwn(obj.props,'dataobject')) obj.dataObjectFile = target.dataObjectFile || baseFile
    inheritObject(obj,target); resolved.add(obj)
    if (/\.sru$/i.test(baseFile) && !target.nonvisual && (target.children.length || target.layoutChildren?.length)) {
      overlayChildren(obj,await projectChildren(target,baseModel,baseFile,depth+1))
      if (obj.layoutChildren) model.hasInheritedLayout = true
    }
    if (target.nonvisual && nonVisual.test(obj.nativeBase)) obj.nonvisual = true
    if (obj===model.root && /\.sru$/i.test(file)) {
      model.hasLayout=baseModel.hasLayout || (!nativeObjects.has(lower(obj.nativeBase)) && model.hasLayout)
      obj.nonvisual=!model.hasLayout
    }
  }
  cancel=parseAsync(text,path,async model=>{
    for (const obj of model.objects.values()) {
      if (signal.aborted) return
      if (obj.base && !nativeObjects.has(lower(obj.base))) await resolveBase(obj,model,path,new Set())
    }
    if (!signal.aborted) {
      if (model.root && model.hasInheritedLayout) {
        // Parents install fallback geometry for their local overrides before their descendants.
        const stack = [model.root], visited = new Set()
        while (stack.length) {
          const node = stack.pop()
          if (visited.has(node)) continue
          visited.add(node); applyLayoutDefaults(node)
          for (const child of node.children) stack.push(child)
        }
      }
      ready(model)
    }
  })
  return ()=>{ controller.abort(); cancel() }
}
