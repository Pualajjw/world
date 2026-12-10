import React, {useState} from 'react'
import {createRoot} from 'react-dom/client'
import {VscodeWindow, isProjectEntry, resolveProject} from '../vscode-app.js'
import {vscodeExtensions} from '../vscode-extensions.js'
import {apply as installPb} from '../world-vscode-pb/client-src.js'
import {worldConfirm, ConfirmHost} from '../world-confirm.js'
import {errorMessage} from '../vscode-error-details.js'
import worldStyles from '../styles.css'
import buttons from '../buttons.css'
import localStyles from './styles.css'
import {TerminalSurface, terminalBridge} from './terminal-view.jsx'

const api = window.pbDesktop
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
const Session = React.createContext(null)
function SessionProvider({session,children}) {return <Session.Provider value={session.id}>{children}</Session.Provider>}
// 独立版的会话是 CLI 终端标签，不再挂载 DSH 的原生对话面板；其它插槽保持原样交给 fallback。
function renderSlot(name, props, options) {return options?.fallback ?? null}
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
    SessionProvider={SessionProvider} renderSlot={renderSlot}
    getDirectoryPicker={() => picker} onDirtyChange={api.dirty} onResizeStart={() => noop} pinned={pin}
    onTogglePin={async () => setPin(await api.window('pin'))} onMinimize={() => api.window('min')} onClose={() => api.window('close')} onToggleMaximize={() => api.window('max')}
    titleAction={updateAction} onRootChange={async (path,append) => {if (append) setExtras(list => [...new Set([...list,path])]); else {setCwd(await api.setRoot(path)); setExtras([])}}}
    onProjectOpened={projectOpened} retainPbBaselines onOpenInNewWindow={api.newWindow}
    onTerminalOpen={request => terminalBridge.open(request)} onTerminalClose={id => terminalBridge.close(id)} TerminalSurface={TerminalSurface}/><ConfirmHost/></>
}
const root = createRoot(document.getElementById('root'))
api.init().then(async initial => {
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
