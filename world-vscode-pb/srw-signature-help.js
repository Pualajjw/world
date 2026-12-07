import { completionStatus } from '@codemirror/autocomplete'
import { isolateHistory } from '@codemirror/commands'
import { Prec, StateEffect, StateField } from '@codemirror/state'
import { EditorView, ViewPlugin, showTooltip } from '@codemirror/view'
import { completeCall, rankCalls } from './srw-callables.js'
import { overloadView } from './srw-definition-hover.js'

const limit = 4096, ident = /[\p{L}_$][\p{L}\p{N}_$#-]*/uy
const trigger = /(?:^|[^\p{L}\p{N}_$#-])([\p{L}_$][\p{L}\p{N}_$#-]*)[ \t]*\($/u
// Start at a known function name, not an arbitrary mid-string lexical state. Only
// the innermost unclosed named call owns the hint. Grouping/array commas don't count.
function scanCall(text, recover) {
  const stack = []; let quote='', block=false, comment=false, word=null
  for (let i=0;i<text.length;i++) {
    const c=text[i], next=text[i+1]
    if (comment) { if (c==='\n') comment=false; continue }
    if (block) { if (c==='*' && next==='/') { block=false; i++ } continue }
    if (quote) { if (c==='~') i++; else if (c===quote) quote=''; continue }
    if (c==='/' && (next==='/' || next==='*')) { word=null; comment=next==='/'; block=!comment; i++; continue }
    if (c==='"' || c==="'") { word=null; quote=c; continue }
    if (c===' ' || c==='\t') continue
    if (c==='\n') {
      let last=i-1
      while (last>=0 && /[ \t\r]/.test(text[last])) last--
      if (text[last]!=='&' && text[last]!=='\\') {
        if (!recover) return null
        stack.length=0
      }
      word=null; continue
    }
    ident.lastIndex=i
    const m=ident.exec(text)
    if (m) { word={from:i,name:m[0]}; i=ident.lastIndex-1; continue }
    if ('([{'.includes(c)) stack.push({end:c==='(' ? ')' : c==='[' ? ']' : '}', word:c==='(' && word, open:i,start:i+1,args:[]})
    else if (')]}'.includes(c)) {
      const matched=stack.pop()?.end===c
      if (!recover && (!matched || !stack.length)) return null // left the original call
      if (!matched) stack.length=0
    } else if (c===',' && stack.at(-1)?.word) {
      const top=stack.at(-1); top.args.push(text.slice(top.start,i).trim()); top.start=i+1
    } else if (c===';') {
      if (!recover) return null
      stack.length=0
    }
    word=null
  }
  if (recover) {
    // Only a comma that advanced this call's own argument slot can reopen a hint.
    const top=stack.at(-1)
    if (!top?.word || top.start!==text.length || !top.args.length) return null
    const outer=stack.find(f=>f.word)
    return {start:outer.word.from,open:outer.open}
  }
  for (let i=stack.length-1;i>=0;i--) {
    const f=stack[i]; if (!f.word) continue
    const current=text.slice(f.start).trim(), param=f.args.length
    if (current || param) f.args.push(current)
    return {...f.word,args:f.args,param}
  }
  return null
}

export const pendingCall = text => scanCall(text,false)

// Recover even in an existing call after Esc or a focus change. Don't restart a lexer
// halfway through an unknown line, or read the whole Script on ordinary keystrokes.
export function commaAnchor(doc,head) {
  let base=Math.max(0,head-limit), text=doc.sliceString(base,head)
  if (!text.endsWith(',')) return null
  if (base && doc.sliceString(base-1,base)!=='\n') {
    const lf=text.indexOf('\n'); if (lf<0) return null
    base+=lf+1; text=text.slice(lf+1)
  }
  const anchor=scanCall(text,true)
  return anchor && {start:base+anchor.start,open:base+anchor.open}
}

const display = StateEffect.define()
const tipField = StateField.define({
  create:()=>null,
  update(tip,tr) {
    for (const fx of tr.effects) if (fx.is(display)) return fx.value
    return tip && tr.docChanged && tr.changes.touchesRange(0,tip.pos) ? null : tip
  },
  provide:f=>showTooltip.from(f),
})

// No cursor scan or project lookup until a call opener or argument separator. While active,
// keep this call's overloads, and don't redraw or reset its page if the matches didn't change.
export function signatureHelp(resolveBinding, resolveEntries) {
  const plugin=ViewPlugin.fromClass(class {
    constructor(view) { this.view=view; this.start=null; this.serial=0 }
    accept() {
      const {view,call,shown}=this, {state}=view, {selection,doc}=state
      if (!view.hasFocus || state.readOnly || !call || !shown?.entries.length || state.field(tipField)?.pos!==call.pos ||
          selection.ranges.length!==1 || !selection.main.empty) return false
      // Use exactly the overload displayed by the pager (including its fallback when
      // argument filtering removed a previous choice), not the first project match.
      const entry=shown.entries.includes(call.choice) ? call.choice : shown.entries[0]
      const base=call.pos+call.name.length, end=Math.min(doc.length,base+limit)
      const edit=completeCall(doc.sliceString(base,end),selection.main.head-base,entry.signature,end<doc.length)
      if (!edit) return false
      view.dispatch({changes:edit.changes.map(c=>({from:base+c.from,insert:c.insert})), selection:{anchor:base+edit.head},
        effects:display.of(null), annotations:isolateHistory.of('full'), userEvent:'input.complete', scrollIntoView:true})
      return true
    }
    stop() {
      this.controller?.abort(); this.start=null; this.call=null; this.shown=null
      const serial=++this.serial, view=this.view
      if (view.state.field(tipField)) queueMicrotask(()=>{
        if (serial===this.serial && view.dom.isConnected) view.dispatch({effects:display.of(null)})
      })
    }
    update(u) {
      if (!u.docChanged && !u.selectionSet && !u.focusChanged) return
      const {view}=this, {doc,selection}=view.state, {head,empty}=selection.main
      if (!view.hasFocus || !empty || selection.ranges.length!==1) { if (this.start!==null) this.stop(); return }
      if (this.start!==null && u.docChanged && u.changes.touchesRange(0,this.open)) this.stop()
      if (this.start===null) {
        if (!u.docChanged || !head) return
        const char=doc.sliceString(head-1,head)
        if (char!==',' && char!=='(') return
        let inserted=false
        u.changes.iterChangedRanges((_a,_b,from,to)=>{ if (from<head && to===head) inserted=true })
        if (!inserted) return
        if (char===',') {
          const anchor=commaAnchor(doc,head); if (!anchor) return
          this.start=anchor.start; this.open=anchor.open
        } else {
          const probe=doc.sliceString(Math.max(0,head-256),head), m=trigger.exec(probe)
          if (!m) return
          const start=head-m[0].length+m[0].indexOf(m[1])
          if (head>256 && start===head-256) return // truncated identifier
          this.start=start; this.open=head-1
        }
      }
      const frame=head>this.open && head-this.start<=limit && pendingCall(doc.sliceString(this.start,head))
      if (!frame) { this.stop(); return }
      const pos=this.start+frame.from
      if (this.call?.pos!==pos || this.call.name!==frame.name) {
        this.call={pos,name:frame.name}; this.shown=null
      }
      this.controller?.abort()
      this.controller=new AbortController()
      const serial=++this.serial, signal=this.controller.signal, state=view.state, call=this.call
      // Run after CM's update, including declaration-checkpoint invalidation.
      queueMicrotask(async()=>{
        if (signal.aborted) return
        try {
          const binding=await resolveBinding({view,state,pos,get aborted(){return signal.aborted}},call.name,frame.args)
          if (signal.aborted) return
          if (!binding && pos===this.start) { this.stop(); return } // not a call (e.g. a comment/string)
          if (binding && !call.entries) call.entries=await resolveEntries({...binding,actual:null},call.name,signal) || []
          if (signal.aborted || serial!==this.serial || !view.hasFocus || view.state.doc!==doc) return
          const entries=binding && call.entries ? rankCalls(call.entries,binding.actual,true) : []
          const prev=this.shown
          if (prev && prev.param===frame.param && prev.entries.length===entries.length && entries.every((e,i)=>e===prev.entries[i])) return
          this.shown={param:frame.param,entries}
          if (entries.length || view.state.field(tipField)) view.dispatch({effects:display.of(entries.length ?
            {pos,above:true,create:v=>overloadView(entries,frame.param,v,call)} : null)})
        } catch { if (!signal.aborted && serial===this.serial) this.stop() }
      })
    }
    destroy() { this.controller?.abort(); this.serial++; this.call=this.shown=null }
  })
  const acceptKey=Prec.highest(EditorView.domEventHandlers({keydown(e,view) {
    if (e.key!=='Enter' || e.defaultPrevented || e.isComposing || e.keyCode===229 || view.composing ||
        e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || completionStatus(view.state)==='active') return false
    return view.plugin(plugin)?.accept() || false
  }}))
  return [tipField,plugin,acceptKey,EditorView.domEventObservers({keydown(e,view) {
    if (e.key==='Escape') view.plugin(plugin)?.stop()
  }})]
}
