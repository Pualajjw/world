import React from 'react'
import { Facet, StateEffect, StateField } from '@codemirror/state'
import { gutter, GutterMarker, ViewPlugin } from '@codemirror/view'
import { rangeAt, DIFF_TEXT_LIMIT, lineChanges, NO_CHANGES } from './git-line-changes.js'

// Scope the result as well as the request. Switching editors/repositories can
// render a new document before cleanup or before the old RPC finishes.
export function useIndexText(read, path) {
  const [result, set] = React.useState(null)
  React.useEffect(() => {
    if (!read || !path) { set(null); return }
    const ctl = new AbortController()
    Promise.resolve().then(() => read(path, ctl.signal)).then(source => {
      if (!ctl.signal.aborted) set({ read, path, source })
    }).catch(() => { if (!ctl.signal.aborted) set(null) })
    return () => ctl.abort()
  }, [read, path])
  return result && result.read === read && result.path === path ? result.source : null
}
export function useNativeChanges(read, path, draft) {
  const base = useIndexText(read, path)
  const [result, set] = React.useState(null)
  React.useEffect(() => {
    if (base == null || base === draft) { set(null); return }
    const timer = setTimeout(() => set({ path, base, draft, ranges: lineChanges(base, draft) }), 100)
    return () => clearTimeout(timer)
  }, [base, draft, path])
  return base !== draft && result && result.path === path && result.base === base && result.draft === draft ? result.ranges : NO_CHANGES
}

const original = Facet.define({ combine: values => values[0] })
const openPreview = Facet.define({ combine: values => values[0] })
const publish = StateEffect.define()
const ranges = StateField.define({ create: () => NO_CHANGES, update(value, tr) {
  if (tr.docChanged || tr.startState.facet(original) !== tr.state.facet(original)) return NO_CHANGES
  return tr.effects.find(e => e.is(publish))?.value ?? value
} })
function changeTitle(change) {
  const at = change.from === change.to ? `第 ${change.from} 行` : `第 ${change.from}–${change.to} 行`
  return at + ({ added: '的新增', modified: '的修改', deleted: '之后的删除', 'deleted-top': '之前的删除' })[change.kind]
}
const buttonLabel = change => `查看${changeTitle(change)}`
export function nativeGutterRow(changes, line, props, cells, open) {
  const change = rangeAt(changes, line)
  return React.createElement('div', { ...props, 'data-git-change': change?.kind }, cells,
    change && React.createElement('button', { type: 'button', className: 'world-git-change-hit',
      title: buttonLabel(change), 'aria-label': buttonLabel(change), 'aria-haspopup': 'dialog',
      onClick: event => open({ change, trigger: event.currentTarget }) }))
}
class Marker extends GutterMarker {
  constructor(change, open) { super(); this.change = change; this.open = open; this.elementClass = `world-git-${change.kind}` }
  eq(other) { return this.change === other.change && this.open === other.open }
  toDOM() {
    if (!this.open) return document.createTextNode('') // older World host: preserve passive marks
    const button = document.createElement('button')
    button.type = 'button'; button.className = 'world-git-change-hit'; button.title = buttonLabel(this.change)
    button.setAttribute('aria-label', button.title); button.setAttribute('aria-haspopup', 'dialog')
    button.onclick = () => this.open({ change: this.change, trigger: button })
    return button
  }
}
const changesGutter = gutter({ class: 'world-git-cm-gutter',
  lineMarker(view, line) {
    const change = rangeAt(view.state.field(ranges), view.state.doc.lineAt(line.from).number)
    return change ? new Marker(change, view.state.facet(openPreview)) : null
  },
  lineMarkerChange: u => u.startState.field(ranges, false) !== u.state.field(ranges, false),
})
const recalculate = ViewPlugin.fromClass(class {
  constructor(view) { this.schedule(view) }
  update(u) { if (u.docChanged || u.startState.facet(original) !== u.state.facet(original)) this.schedule(u.view) }
  schedule(view) {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      const { doc } = view.state
      const next = doc.length > DIFF_TEXT_LIMIT ? NO_CHANGES : lineChanges(view.state.facet(original), doc.toString())
      view.dispatch({ effects: publish.of(next) })
    }, 100)
  }
  destroy() { clearTimeout(this.timer) }
})
export const gitGutter = (base, open) => typeof base === 'string' ? [original.of(base), openPreview.of(open), ranges, recalculate, changesGutter] : []

const h = React.createElement
// Bound the browser's layout/paint work, not the diff itself. Native find,
// selection, copying and accessibility can still reach text outside the viewport.
const CHUNK_LINES = 256
function gutterDiffBlock(lines, start, kind, sign) {
  if (!lines.length) return null
  const numbers = [], signs = [], text = []
  for (let from = 0; from < lines.length; from += CHUNK_LINES) {
    const count = Math.min(CHUNK_LINES, lines.length - from)
    const part = lines.length === count ? lines : lines.slice(from, from + count)
    // A terminal <br> keeps a final blank line selectable without changing textContent.
    const chunk = (value, trailingBlank = false) => lines.length <= CHUNK_LINES ? value : h('span', {
      key: from, className: 'world-git-diff-chunk', style: { blockSize: `${count}lh` },
    }, value, trailingBlank ? h('br') : null)
    // Real newline delimiters between inline blocks preserve copying across boundaries.
    if (from) { numbers.push('\n'); signs.push('\n'); text.push('\n') }
    numbers.push(chunk(part.map((_, i) => start + from + i).join('\n')))
    signs.push(chunk((sign + '\n').repeat(count - 1) + sign))
    text.push(chunk(part.join('\n'), from + count === lines.length && part.at(-1) === ''))
  }
  return h('div', { className: `world-vscode-diff-line is-${kind}` },
    h('span', { className: 'world-vscode-diff-num', 'aria-hidden': true }, numbers),
    h('span', { className: 'world-vscode-diff-sign' }, signs),
    h('span', { className: 'world-vscode-diff-text' }, text))
}
const GutterDiffRows = /* @__PURE__ */ React.memo(function GutterDiffRows({ change }) {
  return h('div', { className: 'world-vscode-diff-rows' },
    gutterDiffBlock(change.before, change.oldLine, 'del', '−'), gutterDiffBlock(change.after, change.newLine, 'add', '+'))
})
export function GutterDiffDialog({ baseline, baselineLabel = '工程临时基线', details: { change, trigger }, onClose }) {
  const close = React.useRef(null), body = React.useRef(null)
  React.useLayoutEffect(() => {
    body.current.focus({ preventScroll: true })
    return () => { if (trigger.isConnected) trigger.focus({ preventScroll: true }) }
  }, [trigger])
  return h('div', { className: 'world-vscode-picker', 'data-world-gutter-diff': true,
    onPointerDown: e => { if (e.target === e.currentTarget) onClose() },
    onKeyDown: e => {
      e.stopPropagation()
      if (e.key === 'Escape') { e.preventDefault(); onClose() }
      if (e.key === 'Tab') { e.preventDefault(); (e.target === body.current ? close : body).current.focus() }
    } },
    h('section', { className: 'world-vscode-picker-card', role: 'dialog', 'aria-modal': true, 'aria-label': '此处差异' },
      h('header', { className: 'world-vscode-picker-head' },
        h('span', { className: 'world-vscode-picker-title' }, `${changeTitle(change)} · ${baseline ? baselineLabel : '暂存区'} → 当前编辑内容`),
        h('button', { type: 'button', className: 'world-vscode-picker-close', ref: close, 'aria-label': '关闭差异', onClick: onClose }, '×')),
      h('div', { className: 'world-vscode-diff-scroll', ref: body, tabIndex: 0, role: 'region', 'aria-label': '更改内容' },
        h(GutterDiffRows, { change }))))
}
