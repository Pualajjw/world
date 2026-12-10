const {contextBridge,ipcRenderer} = require('electron')
const invoke = channel => (...args) => ipcRenderer.invoke(channel,...args)
contextBridge.exposeInMainWorld('pbDesktop',{
  init:invoke('init'), checkUpdate:invoke('check-update'), rpc:invoke('rpc'), cancel:invoke('cancel'), folder:invoke('folder'),
  setRoot:invoke('select-root'), projectOpened:invoke('project-opened'), newWindow:invoke('new-window'), dirty:invoke('dirty'), window:invoke('window'),
  listAgents:invoke('terminal-list'), openTerminal:invoke('terminal-open'), writeTerminal:invoke('terminal-write'),
  attachTerminal:invoke('terminal-attach'), resizeTerminal:invoke('terminal-resize'), closeTerminal:invoke('terminal-close'),
  onTerminalData(listener) { const handler = (_,id,data) => listener(id,data); ipcRenderer.on('terminal-data',handler); return () => ipcRenderer.off('terminal-data',handler) },
  onTerminalExit(listener) { const handler = (_,id,result) => listener(id,result); ipcRenderer.on('terminal-exit',handler); return () => ipcRenderer.off('terminal-exit',handler) },
})
