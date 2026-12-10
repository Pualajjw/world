import {app, BrowserWindow, dialog, ipcMain, Menu, net} from 'electron'
import {createHash} from 'node:crypto'
import {once} from 'node:events'
import {fork, spawn} from 'node:child_process'
import {stat} from 'node:fs/promises'

import {dirname, join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {checkRelease, installUpdate, newestInstalled, planUpdate} from './incremental-update.mjs'
import {lastProject} from './last-project.mjs'
import {createTerminals, listAgents} from './terminal-session.mjs'

app.setName('World Vscode')
const windows = new Map(), calls = new Map(), root = import.meta.dirname
const initial = process.argv.slice(app.isPackaged ? 1 : 2).find(arg => !arg.startsWith('--'))
const defaultFolder = app.isPackaged ? app.getPath('documents') : resolve(root,'../../../..')
let worker, terminals, shuttingDown = false
const sessionFor = frame => `editor-${frame.id}`
const slash = path => path.replaceAll('\\','/')
async function locate(target) {
  const path = resolve(target)
  if (/\.zip\.workspace$/i.test(path) && (await stat(path.slice(0,-'.workspace'.length))).isFile()) return {cwd:slash(path),file:''}
  const info = await stat(path)
  return {cwd:slash(info.isDirectory() ? path : dirname(path)), file:info.isFile() ? slash(path) : ''}
}
async function openWindow(target, restoring = false) {
  let location
  try { location = await locate(target) } catch (error) {
    if (!restoring) throw error
    location = await locate(defaultFolder)
  }
  const win = new BrowserWindow({frame:false, title:'World Vscode', icon:join(root,'dist/app.ico'), backgroundColor:'#1e1e1e', show:false,
    webPreferences:{preload:join(root,'preload.cjs'), contextIsolation:true, sandbox:true, nodeIntegration:false}})
  const frame = win.webContents, id = frame.id, state = {...location, fallback:restoring ? defaultFolder : '', win, dirty:false}
  windows.set(id, state)
  frame.setWindowOpenHandler(() => ({action:'deny'}))
  frame.on('will-navigate', event => event.preventDefault())
  win.on('close', e => {
    if (state.dirty && dialog.showMessageBoxSync(win,{type:'question',buttons:['继续编辑','放弃修改并关闭'],defaultId:0,cancelId:0,message:'有尚未保存的修改。要关闭窗口吗？'}) === 0) e.preventDefault()
  })
  win.once('closed', () => {
    windows.delete(id)
    // Terminals belong to their window: closing it must not leave orphaned cli processes.
    // 收终端失败也不能挡住后面的 worker 释放，否则会话和待处理调用会一起泄漏。
    try { for (const key of terminals.ids()) if (key.startsWith(`${id}:`)) terminals.close(key) }
    catch (error) { console.error(error) }
    if (worker?.connected) {
      for (const [key, ref] of calls) if (ref.owner === id) worker.send({method:'$cancel',id:key})
      worker.send({method:'$release',session:`editor-${id}`})
    }
  })
  win.once('ready-to-show', () => {win.maximize(); win.show()})
  await win.loadFile(join(root,'index.html'))
}
function listen(channel, handler) {
  ipcMain.handle(channel, (event, ...args) => {
    const frame = event.sender, state = windows.get(frame.id)
    if (!state || event.senderFrame !== frame.mainFrame || fileURLToPath(frame.getURL()) !== join(root,'index.html')) throw Error('无效窗口。')
    return handler(state, frame, ...args)
  })
}
async function start() {
  Menu.setApplicationMenu(null)
  const image = dirname(process.execPath), current = app.getVersion()
  const publicDir = app.isPackaged ? (process.env.WORLD_VSCODE_PORTABLE_DIR || image) : root
  // Both the ZIP shortcut and the single-file launcher keep selecting updates for their original directory.
  const installKey = createHash('sha256').update(resolve(publicDir).toLowerCase()).digest('hex')
  const cache = join(app.getPath('userData'),'updates',installKey)
  const installed = app.isPackaged && await newestInstalled(cache,current)
  if (installed) {
    const child = spawn(join(cache,installed,'world vscode.exe'),process.argv.slice(1),{detached:true,stdio:'ignore',
      env:{...process.env,WORLD_VSCODE_PORTABLE_DIR:publicDir}})
    await once(child,'spawn'); child.unref(); app.quit(); return
  }
  const projects = lastProject(app.getPath('userData'))
  terminals = createTerminals({cwdFor: cwd => {
    const target = resolve(cwd || defaultFolder)
    return target
  }})
  // 内部 key 是「窗口:标签」，转发给渲染层时只给标签 id——界面按标签过滤，前缀会挡住匹配。
  const forward = (channel, key, value) => {
    const [ownerId, ...rest] = key.split(':'), owner = windows.get(Number(ownerId))
    if (owner && !owner.win.isDestroyed()) owner.win.webContents.send(channel, rest.join(':'), value)
  }
  terminals.setHandlers({
    data: (key, data) => forward('terminal-data', key, data),
    exit: (key, result) => forward('terminal-exit', key, result),
  })
  const workerEnv = {...process.env, ELECTRON_RUN_AS_NODE:'1', WORLD_VSCODE_PBD_DIR:join(publicDir,'pbnpm-pbd')}
  if (app.isPackaged) {
    workerEnv.Path = [join(process.resourcesPath,'git/cmd'),process.env.Path].join(';')
  } else {
    workerEnv.WORLD_VSCODE_PYTHON ||= resolve(root,'../../../../vscode-pypower/bin/python34_full/python.exe')
    workerEnv.PBNPM_PB_RUNTIME_ROOT ||= resolve(root,'../../pbnpm/runtime')
  }
  worker = fork(join(root,'worker.mjs'), [], {execPath:process.execPath, env:workerEnv,
    stdio:['ignore','inherit','inherit','ipc'],windowsHide:true})
  const ended = new Promise(resolve => worker.once('exit', resolve))
  const ready = new Promise((resolve, reject) => {
    worker.on('message', message => {
      if (message.ready) { resolve(); return }
      calls.get(message.id)?.resolve(message.result); calls.delete(message.id)
    })
    worker.once('error',reject)
    ended.then(code => {
      const error = Error(`编辑器服务已退出（${code}）。`); reject(error)
      for (const ref of calls.values()) ref.reject(error); calls.clear()
    })
  })
  let checking = false, restart = false
  const request = (url,options) => net.fetch(url,{...options,cache:'no-store',signal:AbortSignal.timeout(300000)})
  listen('check-update',async ({win}) => {
    if (!app.isPackaged) return
    const show = (message,options={}) => dialog.showMessageBox(win,{title:'World Vscode 更新',message,...options})
    if (checking) { await show('另一个窗口正在检查或安装更新。'); return }
    checking = true
    try {
      let version = await newestInstalled(cache,current)
      if (!version) {
        const release = await checkRelease(current,request)
        if (!release) { await show(`当前 v${current} 已是最新正式版。`); return }
        version = release.version
        const plan = await planUpdate(image,release)
        const confirm = await show(`从 v${current} 更新到 v${version}？`,{type:'question',
          detail:`需要下载 ${plan.changed.length} 个变化文件，约 ${(plan.bytes/1048576).toFixed(2)} MiB。`,
          buttons:['下载更新','取消'],defaultId:0,cancelId:1})
        if (confirm.response !== 0) return
        await installUpdate({cache,image,release,plan,request})
      }
      const answer = await show(`v${version} 已准备好，重启后生效。`,{buttons:['立即重启','稍后'],defaultId:0,cancelId:1})
      if (answer.response !== 0) return
      if ([...windows.values()].some(state => state.dirty)) {
        await show('请先保存已修改的文件，然后重启。'); return
      }
      restart = true
      for (const {win:window} of windows.values()) window.close()
    } catch (error) { if (!win.isDestroyed()) await show(error.message,{type:'error'}) }
    finally { checking = false }
  })
  listen('init',(state, frame) => ({canUpdate:app.isPackaged,cwd:state.cwd, file:state.file, fallback:state.fallback, id:sessionFor(frame)}))
  listen('project-opened',(state, _, path, cwd) => {
    if (cwd === state.cwd) return projects.remember(path)
  })
  listen('rpc',async (state, frame, {id,method,payload}) => {
    await ready
    if (!worker.connected) throw Error('编辑器服务已退出。')
    const key = `${frame.id}:${id}`
    return new Promise((resolve,reject) => { calls.set(key,{resolve,reject,owner:frame.id}); worker.send({id:key,method,payload,session:sessionFor(frame),cwd:state.cwd}) })
  })
  listen('cancel',(_,frame,id) => {if (worker.connected) worker.send({method:'$cancel',id:`${frame.id}:${id}`})})
  listen('select-root',async (state, _, target) => { state.cwd = (await locate(target)).cwd; return state.cwd })
  listen('new-window',(_,__,target) => openWindow(target))
  listen('folder',async ({win}) => (await dialog.showOpenDialog(win,{properties:['openDirectory']})).filePaths[0] || '')
  listen('dirty',(state,_,value) => {state.dirty = value === true})
  listen('window',({win},_,command) => {
    if (command === 'close') win.close()
    if (command === 'min') win.minimize()
    if (command === 'max') win.isMaximized() ? win.unmaximize() : win.maximize()
    if (command === 'pin') {win.setAlwaysOnTop(!win.isAlwaysOnTop()); return win.isAlwaysOnTop()}
  })
  // 会话 = 一个 PTY。key 带上窗口 id，关窗口时能精确收掉属于它的进程。
  listen('terminal-list', () => listAgents())
  listen('terminal-open', (state, frame, request = {}) => {
    const key = `${frame.id}:${request.id}`
    if (!/^[\w-]{1,64}$/.test(String(request.id || ''))) throw Error('终端标识无效。')
    if (request.profile !== undefined && typeof request.profile !== 'string') throw Error('终端 profile 无效。')
    return terminals.open({id: key, agent: request.agent, profile: request.profile,
      cwd: request.cwd || state.cwd, cols: request.cols, rows: request.rows})
  })
  listen('terminal-write', (_, frame, id, data) => {
    if (typeof data !== 'string' || data.length > 65536) throw Error('终端输入无效。')
    terminals.write(`${frame.id}:${id}`, data)
  })
  listen('terminal-attach', (_, frame, id) => terminals.attach(`${frame.id}:${id}`))
  listen('terminal-resize', (_, frame, id, cols, rows) => terminals.resize(`${frame.id}:${id}`, cols, rows))
  listen('terminal-close', (_, frame, id) => terminals.close(`${frame.id}:${id}`))
  app.on('window-all-closed', async () => {
    if (shuttingDown) return
    shuttingDown = true
    terminals.dispose()
    await Promise.all([projects.flush().catch(console.error)])
    if (worker.connected) worker.send({method:'$close'})
    await ended
    if (restart) app.relaunch()
    app.quit()
  })
  await ready
  const saved = !initial && await projects.restore()
  await openWindow(initial || saved || defaultFolder, Boolean(saved))
}
app.whenReady().then(start).catch(error => {
  console.error(error); dialog.showErrorBox('World Vscode', error.message); worker?.kill(); app.exit(1)
})
app.on('before-quit', () => terminals?.dispose())

