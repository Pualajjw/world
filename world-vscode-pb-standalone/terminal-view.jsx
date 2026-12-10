import React from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import xtermCss from '@xterm/xterm/css/xterm.css'

const h = React.createElement
const api = window.pbDesktop

let xtermStyle = false
/** xterm 自带样式表要进 DOM 才画得对；只插一次。 */
function ensureXtermStyle() {
  if (xtermStyle || typeof document === 'undefined') return
  const node = document.createElement('style')
  node.dataset.world = 'xterm'
  node.textContent = xtermCss
  document.head.append(node)
  xtermStyle = true
}

/**
 * 一个终端标签 = 一个 PTY。
 *
 * xterm 实例跨渲染保留：标签切到后台只是隐藏，缓冲区、光标和滚动位置都还在。
 * 数据按标签 id 分发，所以 dsh / codex / claude 可以同时开着互不串台。
 */
export function TerminalSurface({ tab, visible }) {
  const host = React.useRef(null)
  const term = React.useRef(null)
  const fit = React.useRef(null)
  const [state, setState] = React.useState({ status: '正在连接…', error: '' })

  // 终端实例与 fit addon 只建一次。
  React.useEffect(() => {
    ensureXtermStyle()
    const terminal = new Terminal({
      cursorBlink: true, scrollback: 5000,
      fontFamily: 'Consolas, "Cascadia Mono", monospace', fontSize: 13,
      theme: { background: '#1e1e1e', foreground: '#cccccc', cursor: '#cccccc', selectionBackground: '#264f78' },
    })
    const fitAddon = new FitAddon()
    terminal.loadAddon(fitAddon)
    term.current = terminal
    fit.current = fitAddon
    return () => {
      term.current = null
      fit.current = null
      terminal.dispose()
    }
  }, [])

  // 进程输出 → 终端。订阅必须早于下面的 attach，否则补发的开场画面会落空。
  React.useEffect(() => api.onTerminalData((id, data) => {
    if (id !== tab.id) return
    setState(current => current.status ? { status: '', error: '' } : current)
    term.current?.write(data)
  }), [tab.id])

  React.useEffect(() => api.onTerminalExit((id, result) => {
    if (id !== tab.id) return
    const code = result?.exitCode ?? 0
    setState({ status: '', error: code === 0 ? '进程已退出。' : `进程已退出（代码 ${code}）。` })
  }), [tab.id])

  // 挂到 DOM 上再 open：xterm 需要容器尺寸才能算列宽行高。
  React.useEffect(() => {
    const terminal = term.current, node = host.current
    if (!terminal || !node || terminal.element) return undefined
    terminal.open(node)
    // 隐藏标签宽高为 0 时 fit 会把行列算到极小，反过来把 PTY 缩坏；只量可见尺寸。
    const resize = () => {
      if (!node.isConnected || !node.clientWidth || !node.clientHeight) return
      try { fit.current?.fit() } catch { /* 容器尚未稳定 */ }
      if (terminal.cols && terminal.rows) api.resizeTerminal(tab.id, terminal.cols, terminal.rows).catch(() => {})
    }
    const observer = new ResizeObserver(resize)
    observer.observe(node)
    resize()
    // 进程比标签早启动，开场输出先存在主进程；这里挂好后补发一次。
    api.attachTerminal(tab.id).catch(() => {})
    const dispose = terminal.onData(data => { api.writeTerminal(tab.id, data).catch(() => {}) })
    return () => { dispose.dispose(); observer.disconnect() }
  }, [tab.id])

  React.useEffect(() => {
    if (!visible) return undefined
    const timer = setTimeout(() => {
      try { fit.current?.fit() } catch { /* 尚未布局 */ }
      const terminal = term.current
      if (terminal?.cols) api.resizeTerminal(tab.id, terminal.cols, terminal.rows).catch(() => {})
      terminal?.focus()
    }, 30)
    return () => clearTimeout(timer)
  }, [visible, tab.id])

  return h('div', { className: 'world-vscode-terminal', 'data-world-terminal': tab.id },
    h('div', { ref: host, className: 'world-vscode-terminal-host' }),
    state.error ? h('div', { className: 'world-vscode-terminal-status is-error', role: 'status' }, state.error)
      : state.status ? h('div', { className: 'world-vscode-terminal-status', role: 'status' }, state.status) : null)
}

export const terminalBridge = {
  list: () => api.listAgents(),
  open: request => api.openTerminal(request),
  close: id => { api.closeTerminal(id).catch(() => {}) },
}
