import React from 'react'
import { createPortal } from 'react-dom'
import { Annotation, Compartment, Facet, EditorState, Transaction } from '@codemirror/state'
import { EditorView, keymap, lineNumbers, tooltips } from '@codemirror/view'
import { closeSearchPanel, findNext, findPrevious, getSearchQuery, openSearchPanel, replaceAll, replaceNext, search, SearchQuery, setSearchQuery } from '@codemirror/search'
import { history, historyKeymap, standardKeymap, undo, redo, undoDepth, redoDepth, selectAll } from '@codemirror/commands'
import { commentPrefixOf, sourceTabKey } from '../editor-commands.js'
import { signatureHelp } from './srw-signature-help.js'
import { PB_CONTROL } from './powerscript.js'
import { definitionHover } from './srw-definition-hover.js'
import { createScriptSource, scriptCompletion } from './srw-completion.js'
import { clickWordHighlight, viewWordHit } from '../vscode-word-highlight.js'
import { folding, captureFolds, applyFolds, exposeGutterActions } from '../vscode-folding.js'
import { viewportHighlight } from '../vscode-viewport-highlight.js'
import { openBody, editsDirty, setBody } from './srw-edits.js'
import { gitGutter } from '../vscode-git-gutter.js'
import { FindBar } from '../vscode-findbar.js'
import { MAX_TEXT_MATCHES } from '../text-find.js'

// 行号槽跟普通源码视图一样是透明底 + 弱化行号色。原来借用 --world-surface，宿主没给
// 浅色别名时它兜底成 #202020，浅色主题里就在左边留一条黑带。
const numberedGutter = [lineNumbers(), EditorView.theme({
  '.cm-gutters': { backgroundColor: 'transparent', color: 'var(--vscode-gutter-ink, #6e7681)', border: 'none' },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 8px 0 4px' },
})]
const positions = new WeakMap() // session → member key → selection and logical scroll anchor, never an EditorView
const diffSlot = new Compartment()
const wrapping = new Compartment() // configuration is local to each EditorState
// Split panes can show the same SRA section at once. Apply each edit to its source once;
// mirror the ChangeSet into peers without echoing it back or adding a second undo step.
const mirrored = Annotation.define(), sraViews = new WeakMap()
const keys = keymap.of([...standardKeymap, ...historyKeymap, sourceTabKey])
const scriptFolding = folding('powerbuilder')
const scriptSearchKeys = keymap.of([{ key: 'Escape', run: closeSearchPanel }, { key: 'F3', run: findNext, shift: findPrevious }])

function scriptSearch(setPanel) {
  return search({ top: true, createPanel(view) {
    const dom = document.createElement('div')
    dom.className = 'world-script-find'
    const publish = () => setPanel({dom, view, state:view.state})
    return {dom, top:true, mount:publish, update(update) {
      if (update.docChanged || update.selectionSet || getSearchQuery(update.startState) !== getSearchQuery(update.state)) publish()
    }, destroy() { setPanel(current => current?.dom === dom ? null : current) }}
  } })
}

function ScriptFindBar({panel: {view, state}}) {
  const findInputRef = React.useRef(null), findReplaceInputRef = React.useRef(null)
  const [findReplace, setFindReplace] = React.useState(false)
  const query = getSearchQuery(state)
  const matches = React.useMemo(() => {
    const offsets = []
    if (query.search) for (const hit of query.getCursor(state)) {
      offsets.push(hit.from)
      if (offsets.length >= MAX_TEXT_MATCHES) break
    }
    return offsets
  }, [state.doc, query.search, query.caseSensitive])
  React.useLayoutEffect(() => { findInputRef.current.focus(); findInputRef.current.select() }, [])
  const changeQuery = (patch, select) => {
    const next = new SearchQuery({ ...getSearchQuery(view.state), ...patch, literal: true })
    const effects = [setSearchQuery.of(next)]
    let selection
    if (select && next.valid) {
      let hit = next.getCursor(view.state, view.state.selection.main.from).next()
      if (hit.done) hit = next.getCursor(view.state).next()
      if (!hit.done) {
        selection = {anchor:hit.value.from, head:hit.value.to}
        effects.push(EditorView.scrollIntoView(selection.head))
      }
    }
    view.dispatch({effects, selection})
  }
  return React.createElement(FindBar, { readOnly:state.readOnly, count:matches.length,
    findQuery:query.search, findIndex:matches.indexOf(state.selection.main.from), findCase:query.caseSensitive,
    findReplace, findReplacement:query.replace, findInputRef, findReplaceInputRef, setFindReplace,
    setFindQuery:value => changeQuery({search:value}, true), setFindCase:toggle => changeQuery({caseSensitive:toggle(query.caseSensitive)}, true),
    setFindReplacement:value => changeQuery({replace:value}, false), closeFind:() => { closeSearchPanel(view); view.focus() },
    stepFind:direction => direction < 0 ? findPrevious(view) : findNext(view),
    replaceFound:all => { (all ? replaceAll : replaceNext)(view); findReplaceInputRef.current?.focus() },
  })
}

export function findInScript(pane) {
  const dom = pane?.querySelector('[data-srw-view="script"] .cm-editor')
  const view = dom && EditorView.findFromDOM(dom)
  return !!view && openSearchPanel(view)
}
// Use this plugin's CodeMirror instance. Its document is the displayed member/declaration
// (including unsaved edits), not the backing object's serialized PowerBuilder source.
export function lineJumpTarget(pane) {
  const dom = pane.querySelector('.world-srw-code-input .cm-editor')
  const view = dom && EditorView.findFromDOM(dom)
  return view && { label: view.contentDOM.getAttribute('aria-label'), reveal({line, column}) {
    if (!view.dom.isConnected || !pane.contains(view.dom)) return false
    const row = view.state.doc.line(Math.min(line, view.state.doc.lines)), pos = row.from + Math.min(column, row.length)
    view.dispatch({ selection: {anchor: pos}, effects: EditorView.scrollIntoView(pos, {y: 'center'}), userEvent:'select.jump' })
    view.focus()
    return true
  } }
}
/** Editable Script normally gets the host's native editing menu. When we need a
 * custom menu, keep its editing commands above the project-object links. */
export function scriptContext(event) {
  const dom = event.target.closest('[data-srw-view="script"] .cm-content')
  const view = dom && EditorView.findFromDOM(dom)
  if (!view) return null
  const hit = viewWordHit(view, event, true, event.button !== 2 && !event.ctrlKey)
  if (!hit) return null
  const {word, pos} = hit, state = view.state
  const resolve = hit.member && state.facet(memberResolver)
  const local = state.facet(ownCallMenu)?.(view, hit)
  const selected = !view.state.selection.main.empty
  const clipboard = cmd => { if (!document.execCommand(cmd)) throw Error('无法访问剪贴板，请使用键盘快捷键。') }
  const paste = async () => {
    const { doc, selection } = view.state
    let text = await navigator.clipboard.readText()
    if (!view.dom.isConnected || view.state.doc !== doc || !view.state.selection.eq(selection)) return
    for (const filter of view.state.facet(EditorView.clipboardInputFilter)) text = filter(text, view.state)
    if (text) view.dispatch(view.state.replaceSelection(text), { userEvent: 'input.paste', scrollIntoView: true })
  }
  const actions = view.state.readOnly ? null : [
    ['撤销', undoDepth(view.state), undo], ['重做', redoDepth(view.state), redo],
    ['剪切', selected, () => clipboard('cut')], ['复制', selected, () => clipboard('copy')],
    ['粘贴', true, paste], ['全选', true, selectAll],
  ]
  return { word, actions, ...local, resolve: resolve && (signal => resolve({state, pos, view, get aborted() { return signal.aborted }}, word)), run(fn) { view.focus(); return fn(view) } }
}
const memberResolver = Facet.define({ combine: values => values[0] })
const ownCallMenu = Facet.define({ combine: values => values[0] })
function ownCallActions(view, hit, model, ownerId, open) {
  const {doc} = view.state, {word, pos} = hit
  if (!/^[\p{L}_$][\p{ID_Continue}$#-]*$/u.test(word)) return []
  const line = doc.lineAt(pos), at = line.text.lastIndexOf(word, pos-line.from)
  if (at < 0 || at + word.length <= pos-line.from) return []
  const name = word.toLowerCase(), owner = model.objects.get(ownerId)
  let start = line.from, n = line.number
  while (n > 1 && /&[ \t]*$/.test(doc.line(n-1).text)) start = doc.line(--n).from
  // Retain offsets when treating PowerScript's line continuation as whitespace.
  let prefix = doc.sliceString(start, line.from+at).replace(/&[ \t]*\n/g, s => ' '.repeat(s.length))
  const tail = line.text.slice(at+word.length), last = prefix.at(-1)
  const literal = last === '"' || last === "'"
  let dispatcher
  if (literal) {
    // Only a complete literal in the event-name slot, not a payload string,
    // concatenation, or arbitrary string that happens to name an event.
    if (tail[0] !== last) return []
    let after = tail.slice(1).trimStart(), next = line.number + 1
    while (after.trimEnd() === '&' && next <= doc.lines) after = doc.line(next++).text.trimStart()
    if (!/^[,)]/.test(after)) return []
    dispatcher = /(?<![\p{ID_Continue}$#-])(?:postevent|triggerevent)\s*\(\s*(?:this\s*,\s*)?["']$/iu.exec(prefix)
    if (!dispatcher) return []
    prefix = prefix.slice(0,dispatcher.index)
  }
  prefix = prefix.trimEnd()
  const modifiers = /(?:\b(?:event|function|post|trigger|dynamic|static)\s+)+$/iu.exec(prefix + ' ')
  if (modifiers) prefix = prefix.slice(0, modifiers.index).trimEnd()
  const self = /(?:^|[^.\p{ID_Continue}$#:-])this\s*\.$/iu.test(prefix)
  if (!self && /(?:\.|::)$/.test(prefix)) return []
  const explicitEvent = /\bevent\b/i.test(modifiers?.[0] || '')
  const noParens = !literal && !/^[ \t]*\(/.test(tail)
  if (noParens) {
    // Without parentheses, accept an event statement, not a variable declaration,
    // assignment or an argument which merely shares the event's name.
    if (!/^\s*(?:$|;|\/\/|\/\*)/.test(tail) || /\bfunction\b/i.test(modifiers?.[0] || '') ||
      (!self && !modifiers && prefix && !/(?:;|\bthen|\belse)$/i.test(prefix))) return []
  }
  const eventOnly = literal || explicitEvent || noParens
  const matches = obj => obj?.scripts.filter(s => s.name.toLowerCase() === name && s.kind !== 'on' &&
    (eventOnly ? s.kind === 'event' : s.kind !== 'event' || self || !PB_CONTROL.has(name))) || []
  let targets = matches(owner)
  if (!targets.length && !literal && !self && owner !== model.root) targets = matches(model.root)
  if (!targets.length) return []
  const lexer = view.plugin(viewportHighlight('powerbuilder')), type = lexer.tokenTypeAt(line.from+at)
  if (type === 'cmt' || (type === 'str') !== literal) return []
  if (literal && ['str','cmt'].includes(lexer.tokenTypeAt(start+dispatcher.index))) return []
  return targets.map(s => ({label:`打开 ${hit.word}${targets.length > 1 ? `（${s.signature}）` : ''}`, title:s.signature,
    run:() => { if (view.dom.isConnected) open(s) }}))
}
const singleLine = [EditorView.clipboardInputFilter.of(text => text.replace(/[\r\n]+/g, ' ')),
  EditorState.changeFilter.of(tr => !tr.docChanged || tr.newDoc.lines === 1)]

/** The same editable DOM paints the tokens, selection, IME composition and caret. */
export function SrwCodeEditor({ session, base = null, onShowChange, bounds, label, inline, active, onDirty, script, jump, previewCall, openMember, onPosition, wrap = false, readOnly = false }) {
  const host = React.useRef(null), editor = React.useRef(null), latest = React.useRef(null)
  const [panel, setPanel] = React.useState(null)
  latest.current = { bounds, onDirty, wrap, previewCall, openMember, onPosition }
  const release = React.useCallback(() => { const view = editor.current; editor.current = null; view?.destroy() }, [])
  React.useLayoutEffect(() => {
    const { doc, original } = readOnly && !bounds.parts ? { doc: session.text.slice(bounds.start, bounds.end) } : openBody(session, bounds)
    let peers
    if (!readOnly && session.model?.isApplication && ['declare:global', 'declare:globalExternal'].includes(bounds.key)) {
      let sections = sraViews.get(session)
      if (!sections) sraViews.set(session, sections = new Map())
      peers = sections.get(bounds.key)
      if (!peers) sections.set(bounds.key, peers = new Set())
    }
    let marks = positions.get(session)
    if (!marks) positions.set(session, marks = new Map())
    const saved = marks.get(bounds.key)
    const selection = saved && { anchor: Math.min(saved.anchor, doc.length), head: Math.min(saved.head, doc.length) }
    let symbols // Read-only Script views need no declaration state until the first member lookup.
    const getSymbols = () => symbols ||= createScriptSource(session, script, (binding, member, signal) => latest.current.previewCall?.(session,binding,member,signal) ?? [])
    const paneGroup = script && host.current.closest('.world-srw-panes')
    const view = new EditorView({ parent: host.current, scrollTo: saved?.scroll, state: EditorState.create({
      doc, selection,
      extensions: [diffSlot.of([]), numberedGutter, script ? [scriptSearch(setPanel), scriptSearchKeys, scriptFolding,
        paneGroup ? tooltips({parent:paneGroup, position:'absolute', tooltipSpace:() => paneGroup.getBoundingClientRect()}) : [],
        definitionHover(async (view, pos, name, signal) => {
          const binding = await getSymbols().hoverBinding({view, state:view.state, pos, get aborted() { return signal.aborted }}, name)
          if (!signal.aborted && binding) return latest.current.previewCall?.(session,binding,name,signal)
        })] : [], wrapping.of(latest.current.wrap ? EditorView.lineWrapping : []),
        viewportHighlight('powerbuilder'), clickWordHighlight('powerbuilder'), EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly),
        script && openMember ? ownCallMenu.of((view, hit) => ({
          ownActions:ownCallActions(view, hit, session.model, script.owner, s => latest.current.openMember(s)),
          rememberPosition() {
            const row = view.state.doc.lineAt(hit.pos)
            latest.current.onPosition?.(row.number,hit.pos-row.from)
          },
        })) : [],
        script ? memberResolver.of((ctx, member) => getSymbols().resolveMember(ctx, member)) : [],
        readOnly ? [] : [history(), keys, script ? [scriptCompletion(getSymbols()),
          signatureHelp((ctx,name,args) => getSymbols().hoverBinding(ctx,name,args),
            (binding,name,signal) => latest.current.previewCall?.(session,binding,name,signal))] : []],
        inline ? singleLine : [], EditorView.contentAttributes.of({ 'aria-label': label, 'aria-multiline': String(!inline), 'aria-readonly': String(readOnly),
          ...(readOnly ? { tabindex: script ? '0' : '-1' } : { 'data-line-comment': commentPrefixOf('powerbuilder') }), spellcheck: 'false' }),
        EditorView.updateListener.of(update => {
          if ((update.selectionSet || update.docChanged) && latest.current.onPosition) {
            const head = update.state.selection.main.head, row = update.state.doc.lineAt(head)
            latest.current.onPosition(row.number,head-row.from,update.transactions.some(t => t.isUserEvent('select.jump')))
          }
          if (!update.docChanged || readOnly || update.transactions.some(tr => tr.annotation(mirrored))) return
          const wasDirty = editsDirty(session.edits)
          setBody(session, latest.current.bounds, update.state.doc, original, update.changes)
          if (peers) for (const peer of peers) if (peer !== update.view) peer.dispatch({ changes: update.changes,
            annotations: [mirrored.of(true), Transaction.addToHistory.of(false)] })
          if (editsDirty(session.edits) !== wasDirty) latest.current.onDirty()
        }),
      ],
    }) })
    if (script) exposeGutterActions(view)
    applyFolds(view, saved?.folds)
    editor.current = view
    peers?.add(view)
    let scroll = saved?.scroll
    const rememberScroll = () => { if (view.scrollDOM.clientHeight) scroll = view.scrollSnapshot() }
    view.scrollDOM.addEventListener('scroll', rememberScroll, { passive: true })
    return () => {
      rememberScroll()
      const { anchor, head } = view.state.selection.main
      marks.set(bounds.key, { anchor, head, scroll, folds: captureFolds(view.state) })
      view.scrollDOM.removeEventListener('scroll', rememberScroll)
      peers?.delete(view); release()
    }
  }, [session, bounds.key, bounds.start, bounds.end, inline, label, script, readOnly, release])
  React.useLayoutEffect(() => {
    const view = editor.current
    if (view && script) view.dispatch({ effects: diffSlot.reconfigure(gitGutter(base, onShowChange)) })
  }, [base, onShowChange, session, bounds.key, bounds.start, bounds.end, inline, label, script, readOnly])
  React.useLayoutEffect(() => {
    const view = editor.current
    if (view && (wrapping.get(view.state) === EditorView.lineWrapping) !== wrap) {
      view.dispatch({ effects: wrapping.reconfigure(wrap ? EditorView.lineWrapping : []) })
    }
  }, [wrap])
  const reportPosition = Boolean(onPosition)
  React.useLayoutEffect(() => {
    const view = editor.current
    if (active) view?.focus()
    if (view && reportPosition) {
      const head = view.state.selection.main.head, row = view.state.doc.lineAt(head)
      latest.current.onPosition(row.number,head-row.from)
    }
  }, [active, reportPosition, session, bounds.key])
  React.useLayoutEffect(() => {
    const view = editor.current
    if (!jump || jump !== session.state.jumpCaret || jump.key !== bounds.key || !view) return
    session.state.jumpCaret = null // Do not replay this jump on tab switch or steal a restored selection.
    const row = view.state.doc.line(Math.min(jump.line, view.state.doc.lines))
    const pos = row.from + Math.min(jump.column ?? 0,row.length)
    view.dispatch({selection:{anchor:pos}, effects:EditorView.scrollIntoView(pos,{y:'center'}), userEvent:'select.jump'})
    view.focus()
    latest.current.onPosition?.(row.number,pos-row.from,true,jump.navigation)
  }, [session, bounds.key, jump])
  return React.createElement('div', { ref: host, className: 'world-srw-code-input', 'data-inline': String(Boolean(inline)),
    'data-scope': script?.owner, 'data-signature': script?.signature,
    'data-declare': bounds.key.startsWith('declare:') ? bounds.key.slice(8) : undefined },
    panel && createPortal(React.createElement(ScriptFindBar, {panel}), panel.dom))
}
