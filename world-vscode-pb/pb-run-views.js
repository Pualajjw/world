import { noVncSocketUrl, parseBrowserAddress } from '../browser-frame.js'

/** Desktop-owned, not editor-owned: changing the active project must not orphan its run tab.
 * An ordinary status refresh never launches a viewer; only the initiating run can start a watch. */
export function createPbRunViews(host, delay = 800) {
  const watches = new Map()
  let autoStore = null
  function clear() {
    autoStore = null
    for (const { controller, timer } of watches.values()) { controller.abort(); clearTimeout(timer) }
    watches.clear()
  }
  // Only explicit tab/window close actions call stop. Losing a transport or unmounting React is not a close action.
  async function stop(id) {
    const watch = watches.get(id)
    const h = host()
    if (!watch?.store || watch.store !== h.store) { h.notice('无法确认远程标签对应的 PB 任务，未关闭窗口。'); return false }
    if (!watch.stopping) watch.stopping = h.stop(watch.payload).then(() => true, () => {
      watch.stopping = null
      h.notice('无法确认 PB 程序已退出，请检查连接后再次关闭远程窗口。')
      return false
    })
    return watch.stopping
  }
  function finishTab(store, tab, manual) {
    const h = host(), tabs = store.getSnapshot().tabs
    if (h.store !== store || !tabs.some(t => t.id === tab.id && t.pbRunId === tab.pbRunId)) return
    // Explicit × on the last run dismisses the application, even if it was already
    // open on its home page. Natural process exit leaves an existing browser alone.
    const closeApp = manual ? !tabs.some(t => t.id !== tab.id && t.pbRunId)
      : autoStore === store && tabs.length === 1
    if (closeApp) { autoStore = null; h.close() }
    else store.closeTab(tab.id)
  }
  async function closeTab(tab) {
    const store = host().store, watch = watches.get(tab.pbRunId)
    if (!await stop(tab.pbRunId)) return
    if (watch && watches.get(tab.pbRunId) === watch) {
      watch.controller.abort(); clearTimeout(watch.timer); watches.delete(tab.pbRunId)
      finishTab(store, tab, true)
    }
  }
  async function closeWindow() {
    const h = host(), store = h.store, ids = store.getSnapshot().tabs.map(t => t.pbRunId).filter(Boolean)
    if (ids.length && !(await Promise.all(ids.map(stop))).every(Boolean)) return
    if (host().store !== store || store.getSnapshot().tabs.some(t => t.pbRunId && !ids.includes(t.pbRunId))) return
    clear(); h.close()
  }
  function start({ id, url, root, sessionId, waitForWorker }) {
    if (watches.has(id)) return
    const watch = { controller: new AbortController(), payload: { id, root, sessionId } }
    const { signal } = watch.controller
    watches.set(id, watch)
    const schedule = ms => { watch.timer = setTimeout(poll, ms) }
    const poll = async () => {
      const owned = () => watch.store?.getSnapshot().tabs.find(t => t.pbRunId === id)
      if (watch.store && !owned()) { watches.delete(id); return } // user closed or repurposed it
      let job
      try { job = await host().status({ sessionId, root }, signal) }
      catch { if (!signal.aborted) schedule(delay * 3); return } // a transport failure isn't a process exit
      if (signal.aborted) return
      const h = host()
      if (!job?.running || job.diagnostics?.id !== id) {
        watches.delete(id)
        const tab = owned()
        if (tab) finishTab(watch.store, tab, Boolean(watch.stopping))
        return
      }
      if (!watch.store && job.diagnostics.spawned && (!waitForWorker || ['system', 'private'].includes(job.diagnostics.temp))) {
        const address = parseBrowserAddress(url, h.origin)
        let error
        if (!h.available) error = 'PB 程序已启动；请先安装 World 内置浏览器以显示远程桌面。'
        else if (!address.ok || !noVncSocketUrl(url)) error = '无法打开运行视图，请检查 Linux 宿主的 noVNC 地址。'
        else {
          const tab = h.store.addTab({ url: address.target.url, title: 'PB · 远程桌面', pbRunId: id })
          if (!tab) error = 'PB 程序已启动，但浏览器标签已满，无法打开远程桌面。'
          else {
            if (!h.isOpen) autoStore = h.store
            watch.store = h.store
            h.open()
          }
        }
        if (error) { watches.delete(id); h.notice(error); return }
      }
      schedule(delay)
    }
    // Recheck actual host status after startup; fast failures/exits never open a stale tab.
    schedule(delay)
  }
  return { start, clear, closeTab, closeWindow }
}
