import { Prec } from '@codemirror/state'
import { completionStatus } from '@codemirror/autocomplete'
import { EditorView, ViewPlugin, hoverTooltip } from '@codemirror/view'
import { callArguments } from './srw-callables.js'
import { syntaxLine } from '../highlight.js'

// CM positions are between glyphs. Only inspect a bounded window around the hovered
// character, and only resolve callable identifiers, not separators/blank space.
export function callAt(doc, pos, side) {
  const at = side < 0 ? pos-1 : pos
  if (at < 0 || at >= doc.length) return null
  const start = Math.max(0,at-256), text = doc.sliceString(start,Math.min(doc.length,at+257))
  for (const m of text.matchAll(/[\p{L}\p{N}_$#-]+/gu)) {
    if (m.index > at-start) break
    const end = m.index+m[0].length
    if (end <= at-start || start && !m.index || !/^[\p{L}_$]/u.test(m[0]) || !/^[ \t]*\(/.test(text.slice(end))) continue
    return {name:m[0],from:start+m.index,to:start+end}
  }
  return null
}
function render(snippet) {
  const dom = document.createElement('pre'), state = {}
  dom.className = 'world-srw-definition'
  snippet.split('\n').forEach((line,i) => {
    if (i) dom.append('\n')
    for (const token of syntaxLine(line,'powerbuilder',state)) {
      if (token.type === 'punc') dom.append(token.text)
      else { const span = document.createElement('span'); span.className = `world-vscode-tok-${token.type}`; span.textContent = token.text; dom.append(span) }
    }
  })
  return dom
}
// Portalled tooltips are outside the editor DOM. Route plain arrows to the mounted
// pager of this editor only; leave selection, IME and the completion list's keys alone.
const signaturePager=new WeakMap(), hoverPager=new WeakMap()
const pagerKeys=Prec.highest(EditorView.domEventHandlers({keydown(e,view) {
  if (e.defaultPrevented || e.isComposing || view.composing || e.altKey || e.shiftKey || e.metaKey || e.ctrlKey) return false
  const step=e.key==='ArrowUp' ? -1 : e.key==='ArrowDown' ? 1 : 0
  if (!step || completionStatus(view.state)==='active') return false
  const move=signaturePager.get(view) || hoverPager.get(view)
  if (!move) return false
  move(step); return true
}}))
export function overloadView(entries, param, view, call) {
  if (entries.length === 1 && param < 0) {
    const dom=render(entries[0].doc); dom.setAttribute('role','tooltip'); return {dom}
  }
  const dom=document.createElement('div'), nav=document.createElement('div'), status=document.createElement('span')
  dom.setAttribute('role','tooltip'); dom.className=param < 0 ? 'world-srw-overloads' : 'world-srw-signature'
  const slot=param < 0 ? null : document.createElement('div')
  if (slot) { slot.title='Enter：按当前重载补全调用'; dom.setAttribute('aria-keyshortcuts','Enter') }
  let index=0, code
  const show = i => {
    index=i; status.textContent=`${entries.length} 个候选 · ${i+1}/${entries.length}`
    const next=render(entries[i].doc); if (code) code.replaceWith(next); else dom.append(next); code=next
    if (slot) {
      const signature=entries[i].signature, formals=callArguments(signature.slice(signature.indexOf('(')))
      const current=formals?.[param] ?? (formals?.at(-1)==='...' ? '...' : '')
      slot.textContent=formals?.length===0 ? '无参数' : `第 ${param+1} 个参数${current ? '：'+current : ''}`
    }
    prev.disabled=i===0; nextButton.disabled=i===entries.length-1
  }
  const button = (label,text,step) => {
    const b=document.createElement('button'); b.type='button'; b.setAttribute('aria-label',label); b.textContent=text
    b.title=`${label}（${text}）`; b.setAttribute('aria-keyshortcuts',step<0 ? 'ArrowUp' : 'ArrowDown')
    b.onmousedown=e=>e.preventDefault(); b.onclick=()=>move(step); return b
  }
  const move=step=>{
    const next=index+step
    if (next<0 || next>=entries.length) return
    if (call) call.choice=entries[next]
    show(next)
  }
  const prev=button('上一个重载','↑',-1), nextButton=button('下一个重载','↓',1)
  if (entries.length>1) { nav.append(prev,status,nextButton); dom.append(nav) }
  if (slot) dom.append(slot)
  show(call?.choice ? Math.max(0,entries.indexOf(call.choice)) : 0)
  if (entries.length===1) return {dom}
  const pagers=param<0 ? hoverPager : signaturePager
  return {dom,mount() { pagers.set(view,move) },destroy() { if (pagers.get(view)===move) pagers.delete(view) }}
}
export function definitionHover(resolve) {
  const dwell = 2000
  let pending, lastMove = 0
  const cancel = () => { pending?.abort(); pending = null }
  const hover = hoverTooltip((view,pos,side) => {
    if (!lastMove || Date.now()-lastMove < dwell || !view.dom.isConnected) return null
    const hit = callAt(view.state.doc,pos,side)
    if (!hit) return null
    cancel()
    const controller = pending = new AbortController(), {signal} = controller
    return resolve(view,hit.from,hit.name,signal).then(entries => !signal.aborted && view.dom.isConnected && entries?.length ?
      {pos:hit.from,end:hit.to,above:true,create:v => overloadView(entries,-1,v)} : null
    ).catch(() => null).finally(() => { if (pending === controller) pending = null })
  }, {hoverTime:dwell, hideOnChange:true})
  return [hover, pagerKeys, ViewPlugin.fromClass(class {
    constructor(view) {
      this.dom = view.dom
      this.move = () => { lastMove = Date.now(); cancel() }
      this.leave = () => { lastMove = 0; cancel() }
      this.dom.addEventListener('mousemove', this.move, true)
      this.dom.addEventListener('mouseleave', this.leave)
    }
    update(u) { if (u.docChanged) this.leave() }
    destroy() {
      this.leave()
      this.dom.removeEventListener('mousemove', this.move, true)
      this.dom.removeEventListener('mouseleave', this.leave)
    }
  })]
}
