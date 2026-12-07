import React from 'react'
import { decodeImport, importBody, sourceFilename, sourceExtensions, sourceLimit } from './import-source-format.js'
const h = React.createElement
export function ImportSourceDialog({rpc, root, library, sessionId, isDirty, onClose, onDone}) {
  const [picked,setPicked] = React.useState(null), [mode,setMode] = React.useState('auto')
  const [error,setError] = React.useState(''), [version,confirm] = React.useState(null), [busy,setBusy] = React.useState(false)
  const seq = React.useRef(0), request = React.useRef(null), input = React.useRef(null)
  React.useLayoutEffect(() => { input.current?.focus(); return () => { seq.current++; request.current?.abort() } },[])
  const preview = React.useMemo(() => {
    if (!picked) return null
    try { const {text,encoding} = decodeImport(picked.bytes,mode); return {encoding,source:importBody(picked.name,text)} }
    catch (e) { return {error:e.message} }
  },[picked,mode])
  const pick = async file => {
    const n=++seq.current; setError(''); setPicked(null); confirm(null)
    if (!file) return
    try {
      if (!sourceFilename(file.name)) throw Error('请选择 PowerBuilder 导出的 .sr* 文件。')
      if (file.size > sourceLimit) throw Error('源文件超过 16 MiB。')
      const bytes = new Uint8Array(await file.arrayBuffer())
      if (n === seq.current) setPicked({name:file.name,bytes})
    } catch(e) { if (n === seq.current) setError(e.message) }
  }
  const submit = async () => {
    if (!preview?.source || request.current) return
    if (isDirty(picked.name)) { setError('同名对象在编辑器中有未保存的修改，请先保存或关闭草稿。'); return }
    const ctrl = new AbortController(); request.current = ctrl; setBusy(true); setError('')
    try {
      const res = await rpc.call('/api','world-vscode-pb/import-source',{sessionId,root,library,name:picked.name,source:preview.source,version},ctrl.signal)
      if (ctrl.signal.aborted) return
      if (!res?.ok) throw Error(res?.error?.message || '导入失败。')
      if (res.value.confirmVersion) confirm(res.value.confirmVersion)
      else onDone(picked.name)
    } catch(e) { if (!ctrl.signal.aborted) { confirm(null); setError(e.message) } }
    finally { request.current=null; if (!ctrl.signal.aborted) setBusy(false) }
  }
  return h('div',{className:'world-vscode-picker',onKeyDown:e=>{
    if (e.key === 'Escape') { e.stopPropagation(); if (!busy) onClose() }
    if (e.key === 'Tab') {
      const items=[...e.currentTarget.querySelectorAll('button:enabled,select:enabled,input:enabled,textarea')]
      if (items.length && (e.shiftKey ? items[0] : items.at(-1)) === e.target) { e.preventDefault(); (e.shiftKey ? items.at(-1) : items[0]).focus() }
    }
  }},h('section',{className:'world-vscode-picker-card',role:'dialog','aria-modal':true,'aria-label':'导入源代码'},
    h('div',{className:'world-vscode-picker-head'},h('strong',null,'导入源代码 · '+library)),
    h('div',{className:'world-vscode-picker-path'},h('input',{ref:input,type:'file',accept:sourceExtensions,'aria-label':'对象源文件',disabled:busy,onChange:e=>void pick(e.target.files[0])})),
    h('label',{className:'world-vscode-picker-path'},'源文件编码 ',h('select',{value:mode,disabled:busy,onChange:e=>{setMode(e.target.value); confirm(null); setError('')}},
      ...[['auto','自动识别'],['utf-8','UTF-8'],['gbk','GBK']].map(([value,label])=>h('option',{key:value,value},label)))),
    preview?.source && h(React.Fragment,null,h('div',{className:'world-vscode-picker-note'},`${picked.name} · ${preview.encoding} · 源码预览`),
      h('textarea',{'aria-label':'源码预览',readOnly:true,rows:6,value:preview.source.slice(0,4096)})),
    (error || preview?.error || version) && h('div',{className:'world-vscode-picker-note',role:'alert'},error || preview?.error || `库中已有 ${picked.name}，是否覆盖？`),
    h('footer',{className:'world-vscode-picker-foot'},h('div',{className:'world-vscode-picker-actions'},
      h('button',{type:'button',disabled:busy,onClick:onClose},'取消'),
      h('button',{type:'button',className:'is-primary',disabled:busy || !preview?.source,onClick:submit},busy ? '正在导入…' : version ? '覆盖并导入' : '导入')))))
}
