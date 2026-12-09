const {contextBridge,ipcRenderer} = require('electron')
const invoke = channel => (...args) => ipcRenderer.invoke(channel,...args)
contextBridge.exposeInMainWorld('pbDesktop',{
  init:invoke('init'), checkUpdate:invoke('check-update'), rpc:invoke('rpc'), cancel:invoke('cancel'), folder:invoke('folder'),
  setRoot:invoke('select-root'), projectOpened:invoke('project-opened'), newWindow:invoke('new-window'), dirty:invoke('dirty'), window:invoke('window'),
  createChat:invoke('chat-create'), send:invoke('chat-send'), stop:invoke('chat-stop'),
  onChat(listener) { const handler = (_,chat) => listener(chat); ipcRenderer.on('chat-update',handler); return () => ipcRenderer.off('chat-update',handler) },
})
