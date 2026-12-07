import React from 'react'
import { errorMessage } from './vscode-error-details.js'

const h = React.createElement
export const ASSISTANT_CONVERSATION_SLOT = 'world.assistant.conversation'
const NATIVE_VIEWS = { views: FixedChatView }
const DIALOG_ROLES = '[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"],[role="tooltip"]'

function FixedChatView({ renderSlot }) {
  return renderSlot('conversation.session', { view: 'chat' })
}

/** Shared native factory, explicitly bound by the enclosing SessionProvider. */
export function AssistantConversationContent({ sessionId, useSession, useConversation, useSessions, renderFactorySlot }) {
  const session = useSession(value => value)
  const conversation = useConversation(value => value)
  const summaryBlank = useSessions(state => state.byId[sessionId]?.blank)
  const active = conversation.activeTargets.size > 0 || (!session.blank && !session.awaitingFirstTurn) || session.running
  const blank = !active && !session.promptAttempted
  const settling = blank && session.openState === 'loading' && summaryBlank !== true
  const hero = blank && (session.openState === 'open' || summaryBlank === true)
  return renderFactorySlot('conversation.content', {
    variant: 'embedded', phase: settling ? 'settling' : hero ? 'hero' : 'active', hero,
  }, {
    slots: NATIVE_VIEWS,
    fallback: h('p', { role: 'alert' }, errorMessage('当前 DSH 无法加载原生对话视图，请接管后检查插件是否已更新。')),
  })
}

/** Shadow only the main Conversation occurrence; leave its registered child slots and Session alive. */
export function suspendMainConversation(slots, ready) {
  let live = true
  const notify = () => { if (live) { observer.disconnect(); ready() } }
  function MainConversationAway() {
    // All old native editor layout cleanups finish before this placeholder's layout effect.
    React.useLayoutEffect(notify, [])
    return h('p', { role: 'status', 'data-world-conversation-away': true }, '对话已交接到助手面板，操作工作台即可接管并恢复此处。')
  }
  const probe = () => {
    // A different global panel may be selected, with no main Conversation to relinquish.
    if (!document.querySelector('#root [data-slot="main.conversation"]')) notify()
  }
  const observer = new MutationObserver(probe)
  observer.observe(document.body, { childList: true, subtree: true })
  let dispose
  try {
    const entries = slots.entries('main').filter(entry => entry.options.key === 'conversation')
    const priority = Math.min(0, ...entries.map(entry => entry.options.priority || 0)) - 1
    dispose = slots.register({ name: 'main', key: 'conversation', priority }, MainConversationAway)
    queueMicrotask(probe)
  } catch (error) { observer.disconnect(); throw error }
  return () => { live = false; observer.disconnect(); dispose() }
}

function ResidentConversation({ sessionId, conversationSeat, children }) {
  const active = React.useSyncExternalStore(conversationSeat.subscribe, conversationSeat.getSnapshot)
  const [error, setError] = React.useState('')
  React.useLayoutEffect(() => {
    try { return conversationSeat.claim(sessionId) }
    catch (error) { setError(String(error?.message || error)) }
  }, [conversationSeat, sessionId])
  if (error) return h('p', { role: 'alert' }, errorMessage(`无法交接对话输入区：${error}`))
  return active === sessionId ? children : null
}

/** Releasing a viewed session never cancels its Host turn. */
export function AssistantConversation({ sessionId, sessions, SessionProvider, renderSlot, conversationSeat }) {
  const [connection, setConnection] = React.useState(null)
  React.useEffect(() => {
    const abort = new AbortController()
    let reference
    setConnection(null)
    try {
      reference = sessions.retain(sessionId, { source: 'worldAssistantPanel', facets: { conversation: true }, signal: abort.signal })
      Promise.resolve(reference.ready).then(() => {
        if (!abort.signal.aborted) setConnection({ sessionId, reference })
      }, error => {
        if (!abort.signal.aborted) setConnection({ sessionId, error: String(error?.message || error) })
      })
    } catch (error) { setConnection({ sessionId, error: String(error?.message || error) }) }
    return () => { abort.abort(); reference?.release() }
  }, [sessions, sessionId])
  if (!connection || connection.sessionId !== sessionId) return h('p', { role: 'status' }, '正在打开对话…')
  if (connection.error) return h('p', { role: 'alert' }, errorMessage(`无法打开对话：${connection.error}`))
  return h(SessionProvider, { session: connection.reference },
    h(ResidentConversation, { sessionId, conversationSeat }, renderSlot(ASSISTANT_CONVERSATION_SLOT, {})))
}

const noSubscription = () => () => {}
const noSnapshot = () => null

/** The reply ticket always belongs to the fixed assistant. Browsing does not rebind it. */
export function TaskbarConversation({ assistantId, selectedId, folder, active, onSelect, rpc, sessions, ...native }) {
  const list = React.useSyncExternalStore(sessions?.list?.subscribe || noSubscription, sessions?.list?.getSnapshot || noSnapshot)
  const [created, setCreated] = React.useState([]), [busy, setBusy] = React.useState(false), [error, setError] = React.useState('')
  const mounted = React.useRef(false)
  React.useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const rows = list?.byId || {}
  // World secretary.js gives each task a direct parent and a durable “执行秘书 · …” title.
  // cwd alone would mix in other assistants' tasks; origin alone also misses ordinary execution sessions.
  const secretaries = React.useMemo(() => (list?.ids || []).map(id => list.byId[id])
    .filter(row => row?.parentId === assistantId && row.title?.startsWith('执行秘书 · '))
    .sort((a, b) => b.updatedAt - a.updatedAt), [list, assistantId])
  const secretary = secretaries.find(row => row.id === selectedId)
  const missing = selectedId !== assistantId && !created.includes(selectedId) && !secretary
  const create = async () => {
    if (busy || !sessions?.create) return
    setBusy(true); setError('')
    try {
      const cwd = folder || rows[assistantId]?.cwd
      let workspaceId
      if (cwd) {
        // As in the VSCode chat, attach the workspace so a blank session's native composer is usable.
        try {
          const result = await rpc.call('/api', 'world-vscode-sessions/resolve', { root: cwd })
          workspaceId = (result?.value ?? result)?.workspaceId
        } catch { /* Older hosts can create by cwd. */ }
      }
      if (!mounted.current) return
      const id = await sessions.create(workspaceId ? { workspaceId } : cwd ? { cwd } : {})
      if (!id) throw new Error('宿主未返回会话编号。')
      if (mounted.current) {
        setCreated(previous => previous.includes(id) ? previous : [...previous, id])
        onSelect(id)
      }
    } catch (cause) { if (mounted.current) setError(String(cause?.message || cause)) }
    finally { if (mounted.current) setBusy(false) }
  }
  if (!active) return h('div', { className: 'world-plugin-placeholder' }, '切回这个窗口后继续对话。')
  return h('div', { className: 'world-session-body' },
    h('div', { className: 'world-vscode-chat-bar' },
      h('label', { className: 'world-session-picker' }, '助手 / 秘书',
        h('select', { value: selectedId, 'aria-label': '切换助手或秘书会话', disabled: busy,
          onChange: event => { setError(''); onSelect(event.target.value) } },
        h('option', { value: assistantId }, '她的会话'),
        missing && h('option', { value: selectedId, disabled: true }, '会话不可用'),
        created.map((id, i) => h('option', { key: id, value: id }, rows[id]?.title || `新会话 ${i + 1}`)),
        h('optgroup', { label: '秘书会话' }, secretaries.length
          ? secretaries.map(row => h('option', { key: row.id, value: row.id }, `${row.title}${row.running ? '（运行中）' : ''}`))
          : h('option', { disabled: true }, !list ? '宿主未提供会话列表' : list.phase === 'pending' ? '正在读取…' : '暂无秘书会话')))),
      h('button', { type: 'button', className: 'world-vscode-chat-new', disabled: busy || !sessions?.create,
        title: sessions?.create ? '新建独立会话，不更换任务栏助手' : '当前宿主不支持新建会话', onClick: create }, busy ? '新建中…' : '新建会话')),
    error && h('div', { role: 'alert' }, `新建失败：${error}`),
    h('div', { className: 'world-vscode-chat-body', 'data-world-secretary-view': secretary ? true : undefined },
      missing ? h('p', { role: 'status' }, '这个会话已不在列表中，请选择其他会话。')
        : h(AssistantConversation, { key: selectedId, sessionId: selectedId, sessions, ...native })))
}

/** Attribute only newly opened native portals to an interaction originating in this panel. */
export function observeConversationPortals(card) {
  const document = card.ownerDocument
  const seen = new WeakSet(document.querySelectorAll(DIALOG_ROLES))
  const owned = new Map()
  let interacting = false
  const activate = () => { interacting = true }
  const outside = event => {
    if (!event.target?.closest?.('[data-world-control-ui]')) interacting = false
  }
  const rectVars = node => {
    const rect = card.getBoundingClientRect()
    for (const [name, value] of Object.entries({ x: rect.x, y: rect.y, w: rect.width, h: rect.height })) {
      const size = name === 'x' || name === 'w' ? innerWidth : innerHeight
      node.style.setProperty(`--world-dialog-${name}`, `${value / (size || 1) * 100}${name === 'x' || name === 'w' ? 'vw' : 'vh'}`)
    }
  }
  const scan = records => {
    const added = new Set()
    for (const record of records) for (const node of record.addedNodes) {
      if (!(node instanceof Element)) continue
      if (node.matches(DIALOG_ROLES)) added.add(node)
      for (const dialog of node.querySelectorAll(DIALOG_ROLES)) added.add(dialog)
    }
    for (const dialog of added) {
      if (seen.has(dialog)) continue
      seen.add(dialog)
      if (!interacting || card.contains(dialog)) continue
      let node = dialog
      while (node.parentElement && node.parentElement !== document.body) node = node.parentElement
      if (node.id === 'root' || node.dataset.worldPortal || node.dataset.windowsMenu !== undefined) continue
      owned.set(node, new Map(['data-world-dialog', 'data-world-portal', 'data-world-control-ui', 'data-world-assistant-dialog']
        .map(name => [name, node.getAttribute(name)])))
      node.dataset.worldDialog = 'assistant'
      node.dataset.worldPortal = 'dsh-world'
      node.dataset.worldControlUi = 'true'
      node.dataset.worldAssistantDialog = 'true'
      rectVars(node)
    }
  }
  card.addEventListener('pointerdown', activate, true)
  card.addEventListener('pointerover', activate, true)
  card.addEventListener('focusin', activate, true)
  document.addEventListener('pointerdown', outside, true)
  document.addEventListener('pointerover', outside, true)
  const observer = new MutationObserver(scan)
  observer.observe(document.body, { childList: true, subtree: true })
  const resize = new ResizeObserver(() => { for (const node of owned.keys()) rectVars(node) })
  resize.observe(card)
  return () => {
    observer.disconnect(); resize.disconnect()
    card.removeEventListener('pointerdown', activate, true)
    card.removeEventListener('pointerover', activate, true)
    card.removeEventListener('focusin', activate, true)
    document.removeEventListener('pointerdown', outside, true)
    document.removeEventListener('pointerover', outside, true)
    for (const [node, attributes] of owned) {
      for (const [name, value] of attributes) value === null ? node.removeAttribute(name) : node.setAttribute(name, value)
      for (const name of ['x', 'y', 'w', 'h']) node.style.removeProperty(`--world-dialog-${name}`)
    }
  }
}
