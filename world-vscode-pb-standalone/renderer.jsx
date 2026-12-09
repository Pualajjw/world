import React, {useContext, useEffect, useRef, useState, useSyncExternalStore} from 'react'
import {createRoot} from 'react-dom/client'
import MarkdownIt from 'markdown-it'
import {VscodeWindow, isProjectEntry, resolveProject} from '../vscode-app.js'
import {vscodeExtensions} from '../vscode-extensions.js'
import {apply as installPb} from '../world-vscode-pb/client-src.js'
import {worldConfirm, ConfirmHost} from '../world-confirm.js'
import {errorMessage} from '../vscode-error-details.js'
import {createConversationSeat} from '../conversation-seat.js'
import {ASSISTANT_CONVERSATION_SLOT} from '../assistant-conversation.js'
import worldStyles from '../styles.css'
import buttons from '../buttons.css'
import localStyles from './styles.css'

const api = window.pbDesktop, md = new MarkdownIt({html:false,linkify:false})
const rpc = {async call(_, method, payload, signal) {
  signal?.throwIfAborted()
  const id = crypto.randomUUID(), cancel = () => { void api.cancel(id) }
  signal?.addEventListener('abort', cancel, {once:true})
  try { const reply = await api.rpc({id,method,payload}); signal?.throwIfAborted(); return reply }
  finally { signal?.removeEventListener('abort', cancel) }
}}
function style(text) {const node = document.createElement('style'); node.textContent = text; document.head.append(node)}
style(worldStyles); style(buttons)
installPb({effect: fn => fn(), worldVscode:{registry:vscodeExtensions,worldConfirm,errorMessage}, connection:{rpc}})
style(localStyles)
const conversationSeat = createConversationSeat(), Session = React.createContext(null)
const listeners = new Set(), drafts = new Map()
let snapshot = {byId:{}}
function update(rows) {
  const byId = {...snapshot.byId}
  for (const row of rows) if (!byId[row.id] || row.updatedAt >= byId[row.id].updatedAt) byId[row.id] = row
  snapshot = {byId}; for (const listener of listeners) listener()
}
const sessions = {
  list:{getSnapshot:() => snapshot, subscribe(fn) {listeners.add(fn); return () => listeners.delete(fn)}},
  create:({cwd}) => api.createChat(cwd), retain:id => ({id,ready:Promise.resolve(),release() {}}),
}
function SessionProvider({session,children}) {return <Session.Provider value={session.id}>{children}</Session.Provider>}
function Conversation() {
  const id = useContext(Session), value = useSyncExternalStore(sessions.list.subscribe, sessions.list.getSnapshot).byId[id]
  const bottom = useRef(null), follow = useRef(true), [draft,setDraft] = useState(drafts.get(id) || ''), [error, setError] = useState('')
  const sending = useRef(false)
  useEffect(() => {setDraft(drafts.get(id) || ''); setError(''); follow.current = true},[id])
  useEffect(() => {if (follow.current) bottom.current?.scrollIntoView({block:'end'})},[value])
  function edit(text) {drafts.set(id,text); setDraft(text)}
  async function submit() {
    if (!draft.trim() || value?.running || sending.current) return
    sending.current = true; setError(''); follow.current = true
    try {await api.send(id,draft); edit('')} catch (e) {setError(e.message)} finally {sending.current = false}
  }
  if (!value) return null
  return <section className="cli-chat"><div className="messages" role="log" onScroll={({currentTarget:e}) => {follow.current = e.scrollHeight-e.scrollTop-e.clientHeight < 48}}>
    {value.messages.map((m,i) => <article key={i}><strong>{m.role === 'user' ? '你' : 'DSH'}</strong>
      {m.role === 'user' ? <pre>{m.text}</pre> : <div dangerouslySetInnerHTML={{__html:md.render(m.text)}}/>}
      {m.status && <small role="status">{m.status}</small>}{m.error && <p role="alert">{m.error}</p>}</article>)}<div ref={bottom}/></div>
    <form onSubmit={e => {e.preventDefault(); void submit()}}>{error && <p role="alert">{error}</p>}
      <textarea aria-label="对话消息" placeholder="输入消息，Enter 发送，Shift+Enter 换行" value={draft} onChange={e => edit(e.target.value)} onKeyDown={e => {
        if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {e.preventDefault(); void submit()}
      }}/><div className="world-vscode-chat-empty-actions">{value.running ? <button type="button" onClick={() => api.stop(id)}>停止</button> : <button className="is-primary" type="submit" disabled={!draft.trim()}>发送</button>}</div></form></section>
}
function renderSlot(name, props, options) {return name === ASSISTANT_CONVERSATION_SLOT ? <Conversation/> : options?.fallback}
const picker = {pick:api.folder}, rect = {x:0,y:0,w:100,h:100}, noop = () => {}
const projectOpened = (path, cwd) => api.projectOpened(path, cwd).catch(console.error)
function Editor({initial}) {
  const [cwd,setCwd] = useState(initial.cwd), [extras,setExtras] = useState([]), [pin,setPin] = useState(false)
  const [updating,setUpdating] = useState(false)
  const updateAction = initial.canUpdate && <button type="button" className="world-vscode-title-btn standalone-update" disabled={updating} onClick={async () => {
    setUpdating(true)
    try { await api.checkUpdate() } finally { setUpdating(false) }
  }}>{updating ? '更新处理中…' : '检查更新'}</button>
  const session = React.useMemo(() => ({id:initial.id,cwd}),[initial.id,cwd])
  const openRequest = React.useMemo(() => initial.file ? {path:initial.file} : null,[initial.file])
  return <><VscodeWindow session={session} rpc={rpc} rect={rect} windowKey={initial.id} state="max" rootPath={cwd} extraRoots={extras} openRequest={openRequest}
    sessions={sessions} SessionProvider={SessionProvider} renderSlot={renderSlot} conversationSeat={conversationSeat}
    getDirectoryPicker={() => picker} onDirtyChange={api.dirty} onResizeStart={() => noop} pinned={pin}
    onTogglePin={async () => setPin(await api.window('pin'))} onMinimize={() => api.window('min')} onClose={() => api.window('close')} onToggleMaximize={() => api.window('max')}
    titleAction={updateAction} onRootChange={async (path,append) => {if (append) setExtras(list => [...new Set([...list,path])]); else {setCwd(await api.setRoot(path)); setExtras([])}}}
    onProjectOpened={projectOpened} retainPbBaselines onOpenInNewWindow={api.newWindow}/><ConfirmHost/></>
}
const root = createRoot(document.getElementById('root'))
api.onChat(chat => update([chat]))
api.init().then(async initial => {
  update(initial.chats)
  if (initial.file && isProjectEntry(initial.file)) {
    try { initial.cwd = await api.setRoot(await resolveProject(rpc, initial.file, initial.id)) }
    catch (error) {
      if (!initial.fallback) throw error
      console.warn(error.message)
      initial.cwd = await api.setRoot(initial.fallback)
    }
    initial.file = ''
  }
  root.render(<Editor initial={initial}/>)
}).catch(error => root.render(<p role="alert">{error.message}</p>))
