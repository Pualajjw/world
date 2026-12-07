import { installedOwner } from './app-bindings.js'
import { createAppPlayback } from './app-playback.js'
import { ToolSettings, readToolSettings, subscribeToolSettings } from './app-tool-settings.js'
import { AppToolHistory, toolHeadline } from './app-tool-history.js'
import React from 'react'
import { renderReply, resolveReplyPath } from './reply-code.js'
import { createPortal } from 'react-dom'
import { readDesktopSession, saveDesktopSession } from './desktop-session.js'
import { useWindowCache } from './window-cache.js'
import { ChatIcon, VscodeGlyph, VscodeWindow, isBatchPath, isProjectEntry, resolveProject, projectOpeningText, PROJECT_DRAG_TYPE, lastOpenedFolder } from './vscode-app.js'
import { createWindowDocking, DockableWindow, installWindowDocking } from './window-docking.js'
import { WORLD_DIRECTORY_FLOW, mirrorWorkspaceDirectoryFlow } from './workspace-directory-flow.js'
import { DOCUMENT_SLOT, mirrorNativeDocuments } from './native-document.js'
import { LanChatGlyph, LanChatWindow } from './lan-chat-app.js'
import { createTabStore } from './browser-frame.js'
import { vscodeExtensions } from './vscode-extensions.js'
import { errorMessage } from './vscode-error-details.js'
import { BrowserGlyph, BrowserWindow } from './browser-app.js'
import { TerminalGlyph, TerminalWindow } from './terminal-app.js'
import { DeskWalker } from './walker.js'
import { layoutDeskIcons, groundOf } from './plane.js'
import {
  APP_FILE_PATTERN, parseWorldApp, readExternalApps, saveExternalApps,
  readExternalRect, saveExternalRect, removeExternalRect, clampAppRect,
  ExternalAppGlyph, ExternalAppWindow,
} from './external-apps.js'
import {
  PLUGIN_SLOT, PluginGlyph, PluginWindow, clampPluginRect, createPluginCatalog,
  readPluginRect, savePluginRect,
} from './plugin-apps.js'
import stylesheet from './styles.css'
import buttons from './buttons.css'
import { desktopError, startDesktopClient, waitForDesktop } from './desktop-client.js'
import { createDesktopControl, observeDesktopInput } from './desktop-control.js'
import { createDesktopUi, rootsFor } from './desktop-ui.js'
import { createAssistantPointer } from './assistant-pointer.js'
import { AssistantPointer } from './assistant-pointer-view.js'
import { UI_ACTIONS } from './desktop-ui-protocol.js'
import { createJournalClient } from './journal-client.js'
import { JOURNAL_APPS, JournalPage } from './journal-app.js'
import { TASK_APPS, TasksPage } from './task-app.js'
import { appName, createDebugLog } from './debug-log.js'
import { DebugLogPage } from './debug-log-page.js'
import { PROCESS_APPS, ProcessesPage, ProcessesGlyph } from './process-manager-app.js'
import { INTERNET_APPS, InternetPage, InternetTaskbar } from './internet-app.js'
import { FileLinkGlyph, HolderGlyph, HolderPage, RenameDialog } from './holder-app.js'
import { openNativeSettings } from './native-settings.js'
import { HOST_PANELS, openHostPanel } from './host-panels.js'
import { version as WORLD_VERSION } from './package.json'
import { usePbnpmEntry } from './pbnpm-entry.js'
import { WorldVersion } from './update-panel.js'
import { PHONE_BREAKPOINT, isPhoneViewport, fitSavedDesktopRect } from './responsive.js'
import { WINDOW_Z_BASE, dropWindows, orderByPin, raiseWindow, topWindow } from './window-stack.js'
import { PinGlyph, pinLabel } from './window-pin.js'
import { previewWindowDrag, finishWindowDrag, watchWindowDrag } from './window-drag.js'
import { createKeyboardSettle, KEYBOARD_MIN } from './soft-keyboard.js'
import { WorkbenchSetup } from './workbench-setup.js'
import { readWallpaper, saveWallpaper, wallpaperFor, wallpaperStyle, wallpaperTone } from './wallpaper.js'
import { WallpaperPanel } from './wallpaper-panel.js'
import { ConfirmHost, worldConfirm } from './world-confirm.js'
import { MobileConnect, MobileGlyph } from './mobile-connect.js'
import { captureTaskbarObjects } from './taskbar-objects.js'
import { activityTiming } from './assistant-activity.js'
import { createConversationSeat } from './conversation-seat.js'
import { captureDesktopScreenshot } from './desktop-shot.js'
import {
  ASSISTANT_CONVERSATION_SLOT, AssistantConversation, AssistantConversationContent, TaskbarConversation,
  suspendMainConversation, observeConversationPortals,
} from './assistant-conversation.js'

export const inject = ['slots', 'sessions', 'remote', 'remote.session', 'remote.workspaceFiles', 'connection', 'layout']

const h = React.createElement
const HerReplyBody = React.memo(function HerReplyBody({ text, ticket, onNavigate }) {
  const html = React.useMemo(() => text && renderReply(text, ticket.view?.path, ticket.openObjects), [text, ticket])
  return text ? h('div', { className: 'world-her-answer-body', role: 'status', onClick: event => {
    const link = event.target.closest('a[data-world-code]')
    if (!link) return
    event.preventDefault()
    onNavigate({ path: link.dataset.worldCode, line: Number(link.dataset.line), column: Number(link.dataset.column) })
  }, dangerouslySetInnerHTML: { __html: html } })
    : h('p', { className: 'world-her-answer-body', role: 'status' }, '已送给她，等待答复…')
})
const STORAGE_KEY = 'dsh.world.window.position'
const APPS_STORAGE_KEY = 'dsh.world.apps'
const VSCODE_STORAGE_KEY = 'dsh.world.vscode.window'
const LANCHAT_STORAGE_KEY = 'dsh.world.lanchat.window'
const BROWSER_STORAGE_KEY = 'dsh.world.browser.window'
const TERMINAL_STORAGE_KEY = 'dsh.world.terminal.window'
const VSCODE_MIGRATION_KEY = 'dsh.world.vscode.migrated'
const DEFAULT_INSTALLED_APPS = ['vscode', 'browser', 'terminal']
const BROWSER_MIGRATION_KEY = 'dsh.world.browser.migrated'
const TERMINAL_MIGRATION_KEY = 'dsh.world.terminal.migrated'
// 0.2.95 起默认是平面桌面（原来的「普通桌面」），这个键只在你亲手打开过 3D 时才是 'on'。
// 旧键 dsh.world.depth 是「默认开」那几版每次挂载都会自动写下的 on，分不清是你的选择还是默认，
// 所以换键重来一次：升级后先进平面桌面，想要景深再点任务栏的 3D。
const DEPTH_STORAGE_KEY = 'dsh.world.depth.choice'
const ICON_POSITIONS_KEY = 'dsh.world.iconPositions'
const FILE_LINKS_KEY = 'dsh.world.fileLinks'
const HOLDERS_KEY = 'dsh.world.holders'
const KNOWN_APPS = ['vscode', 'lanchat', 'browser', 'terminal']
const TASKBAR_HEIGHT = 48
/** 窗口最小尺寸（CSS 像素）：主窗口过去没有下限，能被拖成一条 2px 的缝，找不回来。 */
const MIN_WINDOW_WIDTH = 720
const MIN_WINDOW_HEIGHT = 480
/** 甩到桌面顶边多近算「要最大化」（CSS 像素）。 */
const TOP_SNAP_SLACK = 6
/** 甩到桌面左右边多近算「要占半边」。指针到边上本来就有一两个像素的死区，给宽一点。 */
const SIDE_SNAP_SLACK = 8
const DEFAULT_POSITION = { x: 20, y: 9, w: 60, h: 68 }
const EMPTY_APPS = []
const NOOP_SUBSCRIBE = () => () => {}
const EMPTY_CATALOG = { subscribe: NOOP_SUBSCRIBE, getSnapshot: () => EMPTY_APPS }
/** 设置、日记、待办和进程管理器只在开始菜单里出现。 */
const WORLD_SETTINGS = { key: 'world-settings', label: 'World 设置', description: '助手的应用工具绑定与前台动画', icon: SettingsGlyph }
const DEBUG_APP = { key: 'world-debug-log', label: '调试日志', description: '跨应用调用、请求与 PB 运行时间线', icon: ProcessesGlyph }
const DESKTOP_HIDDEN = new Set(['settings', 'plugins', 'plugin:world-settings', 'plugin:world-debug-log', 'plugin:world-diary', 'plugin:world-tasks', 'plugin:world-processes', 'plugin:world-internet'])
const KIND_HINTS = { app: '应用', external: '外部应用', file: '文件', directory: '文件夹', holder: '收纳盒' }
const DIALOG_ROLES = '[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"],[role="tooltip"]'

function dialogVars(node, rect) {
  node.style.setProperty('--world-dialog-x', `${rect.x}vw`)
  node.style.setProperty('--world-dialog-y', `${rect.y}vh`)
  node.style.setProperty('--world-dialog-w', `${rect.w}vw`)
  node.style.setProperty('--world-dialog-h', `${rect.h}vh`)
}

function currentMainSession(list) {
  const row = list && Object.values(list.byId || {}).find(item => (item.retainedBy?.mainView || 0) > 0)
  return row ? { id: row.id, cwd: row.cwd || '' } : null
}

/**
 * VSCode、浏览器和终端默认已安装、允许卸载。每个应用只迁移一次，之后尊重卸载选择。
 */
function readInstalledApps() {
  try {
    const raw = window.localStorage.getItem(APPS_STORAGE_KEY)
    const value = raw === null ? DEFAULT_INSTALLED_APPS : JSON.parse(raw || '[]')
    const apps = Array.isArray(value) ? new Set(value.filter(id => KNOWN_APPS.includes(id))) : new Set()
    if (!window.localStorage.getItem(VSCODE_MIGRATION_KEY)) {
      apps.add('vscode')
      saveInstalledApps(apps)
      window.localStorage.setItem(VSCODE_MIGRATION_KEY, '1')
    }
    if (!window.localStorage.getItem(BROWSER_MIGRATION_KEY)) {
      apps.add('browser')
      saveInstalledApps(apps)
      window.localStorage.setItem(BROWSER_MIGRATION_KEY, '1')
    }
    if (!window.localStorage.getItem(TERMINAL_MIGRATION_KEY)) {
      apps.add('terminal')
      saveInstalledApps(apps)
      window.localStorage.setItem(TERMINAL_MIGRATION_KEY, '1')
    }
    return apps
  } catch { return new Set(DEFAULT_INSTALLED_APPS) }
}

function saveInstalledApps(apps) {
  try { window.localStorage.setItem(APPS_STORAGE_KEY, JSON.stringify([...apps])) } catch {}
}

// 3D 景深默认开启；关掉后退回原来的平面壁纸（视差与地面透视全部停止）。
function readDepth() {
  try {
    return window.localStorage.getItem(DEPTH_STORAGE_KEY) === 'on'
  } catch { return false }
}

function saveDepth(on) {
  try { window.localStorage.setItem(DEPTH_STORAGE_KEY, on ? 'on' : 'off') } catch {}
}

function readIconPositions() {
  const sane = value => {
    const out = {}
    if (!value || typeof value !== 'object' || Array.isArray(value)) return out
    for (const [key, position] of Object.entries(value)) {
      if (typeof key !== 'string' || !key || !position || typeof position !== 'object') continue
      const x = Number(position.x), y = Number(position.y)
      if (Number.isFinite(x) && Number.isFinite(y)) {
        // vw/vh 是存下这个位置时的视口（平面模式是容器）尺寸，换尺寸时按比例还原。
        const vw = Number(position.vw), vh = Number(position.vh)
        out[key] = Number.isFinite(vw) && Number.isFinite(vh) && vw > 0 && vh > 0
          ? { x, y, vw, vh }
          : { x, y }
      }
    }
    return out
  }
  try {
    const value = JSON.parse(window.localStorage.getItem(ICON_POSITIONS_KEY) || '{}')
    return { flat: sane(value?.flat), depth: sane(value?.depth) }
  } catch { return { flat: {}, depth: {} } }
}

function saveIconPositions(value) {
  try { window.localStorage.setItem(ICON_POSITIONS_KEY, JSON.stringify(value)) } catch {}
}

/** 图标当前的边长：窗口缩小时 plane.js 会整档降低，拖动/落点都得按它收边。 */
function iconSizeOf(container) {
  if (!container) return 0
  if (typeof window === 'undefined' || !window.getComputedStyle) return 0
  const raw = getComputedStyle(container).getPropertyValue('--world-icon-size')
  const value = Number.parseFloat(raw)
  return Number.isFinite(value) && value > 0 ? value : 96
}

const newId = () => crypto.randomUUID?.() || [...crypto.getRandomValues(new Uint32Array(4))].map(value => value.toString(16)).join('')
const slashPath = path => String(path || '').replaceAll('\\', '/')
const baseNameOf = path => slashPath(path).split('/').filter(Boolean).at(-1) || slashPath(path)
function dirNameOf(path) {
  const text = slashPath(path)
  const index = text.lastIndexOf('/')
  if (index < 0) return ''
  const dir = text.slice(0, index)
  return /^[a-zA-Z]:$/u.test(dir) ? `${dir}/` : dir
}

function readFileLinks() {
  try {
    const value = JSON.parse(window.localStorage.getItem(FILE_LINKS_KEY) || '[]')
    if (!Array.isArray(value)) return []
    return value.filter(item => item && typeof item.id === 'string' && item.id.startsWith('file:')
      && typeof item.path === 'string' && item.path && typeof item.name === 'string' && item.name)
      .map(item => ({ id: item.id, path: item.path, name: item.name, type: item.type === 'directory' ? 'directory' : 'file' }))
  } catch { return [] }
}

function saveFileLinks(value) {
  try { window.localStorage.setItem(FILE_LINKS_KEY, JSON.stringify(value)) } catch {}
}

function readHolders() {
  try {
    const value = JSON.parse(window.localStorage.getItem(HOLDERS_KEY) || '[]')
    if (!Array.isArray(value)) return []
    return value.filter(item => item && typeof item.id === 'string' && item.id.startsWith('holder:')
      && typeof item.name === 'string' && item.name && Array.isArray(item.items))
      .map(item => ({ id: item.id, name: item.name.slice(0, 40), items: item.items.filter(id => typeof id === 'string' && id) }))
  } catch { return [] }
}

function saveHolders(value) {
  try { window.localStorage.setItem(HOLDERS_KEY, JSON.stringify(value)) } catch {}
}

function readLanChatRect() {
  try {
    const value = JSON.parse(window.localStorage.getItem(LANCHAT_STORAGE_KEY) || 'null')
    if (Number.isFinite(value?.x) && Number.isFinite(value?.y)) return fitSavedDesktopRect(value, clampVscodeRect)
  } catch {}
  return defaultVscodeRect()
}

function readBrowserRect() {
  try {
    const value = JSON.parse(window.localStorage.getItem(BROWSER_STORAGE_KEY) || 'null')
    if (Number.isFinite(value?.x) && Number.isFinite(value?.y)) return fitSavedDesktopRect(value, clampVscodeRect)
  } catch {}
  return defaultVscodeRect()
}

function readTerminalRect() {
  try {
    const value = JSON.parse(window.localStorage.getItem(TERMINAL_STORAGE_KEY) || 'null')
    if (Number.isFinite(value?.x) && Number.isFinite(value?.y)) return fitSavedDesktopRect(value, clampVscodeRect)
  } catch {}
  return defaultVscodeRect()
}

function defaultVscodeRect() {
  const width = window.innerWidth || 1
  const height = window.innerHeight || 1
  const top = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--dsh-windows-titlebar-height')) || 0
  const availableHeight = Math.max(0, height - top - TASKBAR_HEIGHT)
  const windowWidth = Math.min(width, Math.max(Math.min(720, width), width * 0.8))
  const windowHeight = Math.min(availableHeight, Math.max(Math.min(480, availableHeight), height * 0.8))
  return { x: Math.max(0, (width - windowWidth) / 2) / width * 100,
    y: (top + Math.max(0, (availableHeight - windowHeight) / 2)) / height * 100,
    w: windowWidth / width * 100, h: windowHeight / height * 100 }
}

function readVscodeRect() {
  try {
    const value = JSON.parse(window.localStorage.getItem(VSCODE_STORAGE_KEY) || 'null')
    if (Number.isFinite(value?.x) && Number.isFinite(value?.y)) return fitSavedDesktopRect(value, clampVscodeRect)
  } catch {}
  return defaultVscodeRect()
}

/** 任务栏显示文件夹名：多开时一眼看出哪个窗口开的是哪个目录。 */
function folderName(path) {
  const text = String(path || '').replace(/[\\/]+$/u, '')
  return text.split(/[\\/]/u).filter(Boolean).at(-1) || 'Visual Studio Code'
}

/** 文件夹身份：统一分隔符、去掉结尾斜杠；Windows 盘符 / UNC 路径大小写不敏感。 */
function vscodeFolderKey(path) {
  const normalized = String(path || '').replace(/\\/g, '/')
  if (normalized === '/') return '/'
  if (/^[a-zA-Z]:\/*$/u.test(normalized)) return `${normalized[0].toLowerCase()}:/`
  const text = normalized.replace(/\/+$/u, '')
  return /^[a-zA-Z]:\//u.test(text) || text.startsWith('//') ? text.toLowerCase() : text
}

function clampVscodeRect(rect) {
  const width = window.innerWidth || 1
  const height = window.innerHeight || 1
  const top = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--dsh-windows-titlebar-height')) || 0
  const minW = Math.min(width, 720) / width * 100
  const minH = Math.min(Math.max(0, height - top - TASKBAR_HEIGHT), 480) / height * 100
  const w = Math.min(100, Math.max(minW, Number(rect.w) || minW))
  const h = Math.min(Math.max(0, (height - top - TASKBAR_HEIGHT) / height * 100), Math.max(minH, Number(rect.h) || minH))
  const x = Math.min(100 - w, Math.max(0, Number(rect.x) || 0))
  const minY = top / height * 100
  const maxY = Math.max(minY, (height - TASKBAR_HEIGHT - height * h / 100) / height * 100)
  return { x, y: Math.min(maxY, Math.max(minY, Number(rect.y) || minY)), w, h }
}

function clampRect(rect) {
  const width = window.innerWidth || 1
  const height = window.innerHeight || 1
  const desktopTop = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--dsh-windows-titlebar-height')) || 0
  const minY = desktopTop / height * 100
  const maxWidth = 100
  const maxHeight = Math.max(0, (height - desktopTop - TASKBAR_HEIGHT) / height * 100)
  const minW = Math.min(width, MIN_WINDOW_WIDTH) / width * 100
  const minH = Math.min(Math.max(0, height - desktopTop - TASKBAR_HEIGHT), MIN_WINDOW_HEIGHT) / height * 100
  const w = Math.min(maxWidth, Math.max(minW, Number(rect?.w) || minW))
  const h = Math.min(maxHeight, Math.max(minH, Number(rect?.h) || minH))
  const x = Math.min(100 - w, Math.max(0, Number(rect?.x) || 0))
  const maxY = Math.max(minY, (height - TASKBAR_HEIGHT - height * h / 100) / height * 100)
  return {
    x,
    y: Math.min(maxY, Math.max(minY, Number(rect?.y) || minY)),
    w,
    h,
  }
}

/** 指针在桌面顶边松手：按 Windows 的手感把这个窗口最大化，而不是留一条贴在标题栏下的缝。 */
function droppedOnTopEdge(event) {
  const top = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--dsh-windows-titlebar-height')) || 0
  return event.clientY <= top + TOP_SNAP_SLACK
}

/** 指针在桌面左/右边缘松手：占这半边（和甩到顶边是一套 Windows 手感）。 */
function droppedOnSideEdge(event) {
  const width = window.innerWidth || 0
  if (!width) return null
  if (event.clientX <= SIDE_SNAP_SLACK) return 'left'
  if (event.clientX >= width - SIDE_SNAP_SLACK) return 'right'
  return null
}

/** 半屏的矩形（百分比）：左边 0~50，右边 50~100，高度铺满桌面。 */
function sideSnapRect(side) {
  return { x: side === 'left' ? 0 : 50, y: 0, w: 50, h: 100 }
}

/**
 * 拖动中指针落在哪条边上（顶边 = 最大化，左右边 = 半屏）。
 * 松手时才真吸附，这个只用来画「将要占到哪儿」的预览。
 */
function snapTargetFor(event) {
  if (droppedOnTopEdge(event)) return 'top'
  return droppedOnSideEdge(event)
}

/**
 * 松手落点在这半屏就把它变成矩形。返回 true 表示已经处理完，调用方不必再落盘拖动中的位置。
 * 顶边优先于左右（顶边是最大化，角落也照 Windows 走最大化）。
 */
function applySideSnap(event, drag, clamp, commit) {
  if (drag.kind !== 'move' || !dragTraveled(event, drag)) return false
  const side = droppedOnSideEdge(event)
  if (!side) return false
  commit(clamp(sideSnapRect(side)))
  return true
}

/**
 * 最大化状态下开始拖标题栏时，把窗口还原成原来的大小，并让它落在光标下面。
 * 光标原来落在最大化窗口横向的哪个比例上，还原后就还落在那个比例上（Windows 就是这样跟手的）；
 * 纵向固定让光标停在标题栏中间，不然窗口会一半在桌面顶栏上面。
 */
function restoreUnderPointer(rect, event) {
  const width = window.innerWidth || 1
  const height = window.innerHeight || 1
  const wPx = width * (Number(rect?.w) || 0) / 100
  const ratio = Math.min(1, Math.max(0, event.clientX / width))
  const x = (event.clientX - wPx * ratio) / width * 100
  const y = (event.clientY - 20) / height * 100
  return { x, y, w: rect.w, h: rect.h }
}

/**
 * 各种窗口通用的「最大化也能拖」：第一次行程 ≥ 4px 时把窗口还原成原来大小、落到光标下面，
 * 并把拖动基点重置到当前光标（否则这一段的位移会被重复算一次）。
 * 返回 true 表示这一帧刚还原过，调用方照常按 drag.rect 继续算就行。
 */
function restoreMaxForDrag(event, drag, clamp, apply) {
  if (!drag?.maxed || !dragTraveled(event, drag)) return false
  drag.maxed = false
  drag.rect = clamp(restoreUnderPointer(drag.rect, event))
  drag.x = event.clientX
  drag.y = event.clientY
  apply(drag.rect)
  return true
}

/**
 * 这次拖动到底动没动（不是点了一下）。
 * 不能只看窗口坐标有没有变：窗口已经贴在顶边时再往上拖，clamp 之后位置一个像素都不变，
 * 那种情况恰恰是最想「甩到顶部」的一次。
 */
function dragTraveled(event, drag) {
  const x = Number.isFinite(drag?.startX) ? drag.startX : drag?.x
  const y = Number.isFinite(drag?.startY) ? drag.startY : drag?.y
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false
  return Math.hypot(event.clientX - x, event.clientY - y) >= 4
}

function readPosition() {
  try {
    const stored = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || 'null')
    if (Number.isFinite(stored?.x) && Number.isFinite(stored?.y)) return fitSavedDesktopRect({ ...DEFAULT_POSITION, ...stored }, clampRect)
  } catch {}
  return DEFAULT_POSITION
}

function savePosition(position) {
  saveRect(STORAGE_KEY, position)
}

/** 窗口位置落盘：localStorage 不可用（file://、无存储的 webview）时不能把拖拽/缩放也带崩。 */
function saveRect(key, rect) {
  try { window.localStorage.setItem(key, JSON.stringify(rect)) } catch {}
}

function usePortalContainer() {
  const [container, setContainer] = React.useState(null)
  React.useLayoutEffect(() => {
    // Electron combines drag regions in document order. Place the native row
    // before the host menus so their no-drag regions keep accepting clicks.
    const titlebar = document.createElement('div')
    titlebar.className = 'world-desktop-titlebar'
    titlebar.dataset.worldPortal = 'dsh-world-titlebar'
    titlebar.setAttribute('aria-hidden', 'true')
    document.body.prepend(titlebar)
    const node = document.createElement('div')
    node.dataset.worldPortal = 'dsh-world'
    node.style.display = 'contents'
    document.body.append(node)
    setContainer(node)
    return () => { node.remove(); titlebar.remove() }
  }, [])
  return container
}

function useHostWindow(state, nextPosition) {
  // Keep the last displayed rect while the virtual DSH window is hidden. Re-clamping
  // its restore rect on a native resize must not invalidate inherited body styles
  // across the visible editor or tear down the host inert/portal observer.
  const lastShownPosition = React.useRef(nextPosition)
  const position = state === 'closed' || state === 'min' ? lastShownPosition.current : nextPosition
  const [rootReady, setRootReady] = React.useState(() => Boolean(document.getElementById('root')))

  React.useLayoutEffect(() => {
    const body = document.body
    lastShownPosition.current = position
    const previousState = body.getAttribute('data-world-window')
    const propertyNames = ['--world-win-x', '--world-win-y', '--world-win-w', '--world-win-h']
    const previousProperties = new Map(propertyNames.map(name => [name, [body.style.getPropertyValue(name), body.style.getPropertyPriority(name)]]))
    const previousInert = new Map()

    const syncRoot = () => {
      const root = document.getElementById('root')
      const locked = new Set()
      if (root && (state === 'closed' || state === 'min')) {
        const overlay = root.querySelector('[data-shell-overlay]')
        const frame = overlay?.parentElement
        if (frame) for (const sibling of frame.children) if (sibling !== overlay) locked.add(sibling)
        for (const sibling of body.children) {
          if (sibling !== root && sibling.dataset.worldPortal !== 'dsh-world' && sibling.dataset.worldPortal !== 'dsh-world-titlebar'
            && sibling.dataset.windowsMenu === undefined && sibling.dataset.worldDialog === undefined) locked.add(sibling)
        }
      }
      for (const [element, inert] of previousInert) if (!locked.has(element)) {
        element.inert = inert
        previousInert.delete(element)
      }
      for (const element of locked) {
        if (!previousInert.has(element)) previousInert.set(element, element.inert)
        element.inert = true
      }
      setRootReady(Boolean(root))
    }

    body.dataset.worldWindow = state
    body.style.setProperty('--world-win-x', `${position.x}vw`)
    body.style.setProperty('--world-win-y', `${position.y}vh`)
    body.style.setProperty('--world-win-w', `${position.w}vw`)
    body.style.setProperty('--world-win-h', `${position.h}vh`)
    syncRoot()

    const observer = new MutationObserver(syncRoot)
    observer.observe(document.documentElement, { childList: true, subtree: true,
      attributes: true, attributeFilter: ['data-world-portal'] })
    return () => {
      observer.disconnect()
      for (const [element, inert] of previousInert) element.inert = inert
      if (previousState === null) body.removeAttribute('data-world-window')
      else body.setAttribute('data-world-window', previousState)
      for (const [name, [value, priority]] of previousProperties) {
        if (value) body.style.setProperty(name, value, priority)
        else body.style.removeProperty(name)
      }
    }
  }, [state, position.x, position.y, position.w, position.h])

  return rootReady
}

/** Mirror the native layout state; the Host remains the only owner of sidebar visibility. */
function useHostSidebar() {
  const [sidebar, setSidebar] = React.useState(null)
  React.useLayoutEffect(() => {
    const sync = () => {
      const root = document.getElementById('root')
      const frame = root?.querySelector('[data-shell-overlay]')?.parentElement
      const nativeToggle = root?.querySelector('[data-sidebar-toggle],[data-sidebar-opener]')
      const next = frame && nativeToggle ? { collapsed: frame.hasAttribute('data-sidebar-collapsed'), blocked: root.inert } : null
      setSidebar(previous => previous?.collapsed === next?.collapsed && previous?.blocked === next?.blocked ? previous : next)
    }
    sync()
    const observer = new MutationObserver(sync)
    observer.observe(document.body, { childList: true, subtree: true, attributes: true,
      attributeFilter: ['data-sidebar-collapsed', 'inert'] })
    return () => observer.disconnect()
  }, [])
  return sidebar
}

/**
 * 手机软键盘：键盘吃掉多少高度，手机窗口就收多少，别让正在编辑的那一行躲在键盘下面。
 *
 * 高度算一次要「等键盘动画结束」再写（soft-keyboard.js 里那道闸），不跟着每一帧跳：
 * 跟着跳的话，整个桌面会在一两百毫秒里被重排十几次，看着就是界面在抽。
 * 桌面布局、以及不吃键盘的浏览器里 overlap 恒为 0，这个 effect 等于没开。
 */
function useSoftKeyboard(phone) {
  React.useEffect(() => {
    if (!phone || typeof window === 'undefined' || !window.visualViewport) return undefined
    const viewport = window.visualViewport
    const root = document.documentElement
    let frame = 0
    let motion = 0
    /* 过渡只在键盘这段里生效：布局切换（桌面↔手机）必须瞬时到位，
       所以不能把 transition 写死在手机窗口那条规则上。改成提前挂 class。 */
    const armMotion = on => {
      window.clearTimeout(motion)
      if (on) document.body.classList.add('is-keyboard-motion')
      else motion = window.setTimeout(() => document.body.classList.remove('is-keyboard-motion'), 260)
    }
    const write = height => {
      root.style.setProperty('--world-keyboard', `${height}px`)
      // 键盘占着屏幕时，设计组要靠这个标记把没在编辑的那一栏收起来（见 styles.css）。
      document.body.classList.toggle('has-keyboard', height > 0)
      if (!height) armMotion(false)
      // 键盘把版面顶起来时，浏览器顺手也滚了一下文档——固定定位的窗口不受它影响，
      // 但视觉视口会跟着偏，下一次算出来的高度就变，于是自己跟自己打架。按回去。
      if (window.scrollX || window.scrollY) window.scrollTo(0, 0)
    }
    const settle = createKeyboardSettle({ commit: write })
    const measure = () => {
      frame = 0
      // 捏合放大时视觉视口也会变矮，那不是键盘。
      const overlap = viewport.scale > 1.01 ? 0 : window.innerHeight - viewport.height - (viewport.offsetTop || 0)
      // 先挂过渡再改高度：两件事同一帧发生的话，浏览器看不到「起点值」，过渡等于没有。
      // 反过来：键盘没开就摘掉——包括「挂上 class 之后又缩回去、一个高度都没提交」那种半路取消，
      // 否则这个 class 会一直留在 body 上，把桌面↔手机的布局切换也变成 160ms 动画。
      if (overlap >= KEYBOARD_MIN) armMotion(true)
      else if (!settle.value) armMotion(false)
      settle.push(overlap)
    }
    const schedule = () => { if (!frame) frame = window.requestAnimationFrame(measure) }
    measure()
    viewport.addEventListener('resize', schedule)
    viewport.addEventListener('scroll', schedule)
    // 少数安卓浏览器只在 window 上发 resize：两条都听着，多算一次不花钱（同值不会重复提交）
    window.addEventListener('resize', schedule)
    return () => {
      if (frame) window.cancelAnimationFrame(frame)
      window.clearTimeout(motion)
      document.body.classList.remove('is-keyboard-motion', 'has-keyboard')
      viewport.removeEventListener('resize', schedule)
      viewport.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
      root.style.setProperty('--world-keyboard', '0px')
    }
  }, [phone])
}

/** Keep background apps mounted, but remove them from phone input and keyboard navigation. */
function usePhoneWindows(phone, activeWindow) {
  React.useLayoutEffect(() => {
    if (!phone) return
    const previous = new Map()
    const sync = () => {
      for (const node of document.querySelectorAll('.world-window-frame,.world-vscode-window,.world-plugin-window,body > [data-world-dialog]')) {
        if (node.dataset.worldAssistantDialog === 'true') continue
        const owner = node.closest('.world-dock-host.is-docked')?.closest('.world-vscode-window[data-world-vscode-key]')
        const id = owner ? `vscode:${owner.dataset.worldVscodeKey}` : node.classList.contains('world-window-frame') ? 'dsh'
          : node.dataset.worldPlugin ? `plugin:${node.dataset.worldPlugin}`
          : node.dataset.worldVscodeDialog ? `vscode:${node.dataset.worldVscodeDialog}`
          : node.dataset.worldDialog ? `plugin:${node.dataset.worldDialog}`
          : node.dataset.worldAppId ? `ext:${node.dataset.worldAppId}`
          : node.dataset.worldVscodeKey ? `vscode:${node.dataset.worldVscodeKey}`
          : node.classList.contains('world-lanchat-window') ? 'lanchat' : node.dataset.worldApp
        if (!previous.has(node)) previous.set(node, node.inert)
        const hidden = id !== activeWindow
        node.toggleAttribute('data-world-phone-hidden', hidden)
        node.inert = hidden || previous.get(node)
      }
    }
    sync()
    const observer = new MutationObserver(sync)
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-world-dialog'] })
    return () => {
      observer.disconnect()
      for (const [node, inert] of previous) {
        node.inert = inert
        node.removeAttribute('data-world-phone-hidden')
      }
    }
  }, [phone, activeWindow])
}

function PhoneGlyph({ kind }) {
  return h('svg', { width: 20, height: 20, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, 'aria-hidden': true },
    kind === 'home' ? h('circle', { cx: 12, cy: 12, r: 7 })
      : kind === 'recent' ? h('rect', { x: 5, y: 5, width: 14, height: 14, rx: 2 })
        : h('path', { d: 'M5 6h14M5 12h14M5 18h14', strokeLinecap: 'round' }))
}

/** 留言框右端的箭头：一句话送出去，不打开对话。 */
function SendGlyph({ size = 14 }) {
  return h('svg', {
    width: size, height: size, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': true,
    stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round',
  }, h('path', { d: 'M5 12h12' }), h('path', { d: 'M12 6l6 6-6 6' }))
}

/**
 * 任务栏留言：一句一句插进她的会话，桌面和手机都用这一个。
 *
 * 发出去就清空、光标留在框里，下一句可以立刻接着写（不等她回、也不显示对话）。
 * 顺序由本地 promise 链保证：连按两次 Enter 不会把两句话调换顺序；
 * 送不出去就把原文放回输入框，别让人白打一遍。
 */
function HerMessageBox({ phone, onInsert, capture, captureObjects, activity, onOpenConversation, onNavigate }) {
  const [text, setText] = React.useState('')
  const [pending, setPending] = React.useState(0)
  const inputRef = React.useRef(null)
  const chain = React.useRef(Promise.resolve())
  const anchor = React.useRef(null), unmark = React.useRef(null), pointer = React.useRef(false)
  const [ticket, setTicket] = React.useState(null), [previewOpen, setPreviewOpen] = React.useState(false)
  const [seen, setSeen] = React.useState(null)
  const replyButton = React.useRef(null), previewId = React.useId()
  const remember = node => {
    unmark.current?.()
    const { source, ...origin } = capture(node)
    anchor.current = origin
    unmark.current = source?.mark()
  }
  const reply = ticket && activity?.sessionId === ticket.sessionId && activity.messages?.findLast(row => row.role === 'assistant' && row.requestId === ticket.requestId && ticket.requestId)
  const [retained, setRetained] = React.useState(null)
  React.useEffect(() => { if (reply) setRetained(reply) }, [reply?.id, reply?.text, reply?.requestId])
  const answer = reply || (ticket?.requestId && retained?.requestId === ticket.requestId ? retained : null)
  const unread = Boolean(answer && !previewOpen && (seen?.requestId !== ticket.requestId || seen?.id !== answer.id))
  React.useEffect(() => {
    if (previewOpen && answer) setSeen({ requestId: answer.requestId, id: answer.id })
  }, [previewOpen, answer?.requestId, answer?.id])
  const alive = React.useRef(true)
  React.useEffect(() => () => {
    alive.current = false
    unmark.current?.()
    delete document.body.dataset.worldHerTyping
  }, [])
  // 手机软键盘会盖住任务栏：只有在这个框里打字时，才让任务栏贴到键盘上沿（见 styles.css）。
  const typing = on => {
    if (on) document.body.dataset.worldHerTyping = 'on'
    else delete document.body.dataset.worldHerTyping
  }
  const submit = () => {
    const value = text.trim()
    if (!value) return
    const origin = anchor.current || capture(null)
    const objects = captureObjects(origin.id)
    setText('')
    setPending(count => count + 1)
    chain.current = chain.current.then(async () => {
      let sent = false
      try { sent = await onInsert(value, origin, objects) } catch { sent = false }
      if (!alive.current) return
      if (sent) { setTicket({ ...sent, view: origin.view, name: origin.name, origin: origin.location, openObjects: objects.openObjects }); setPreviewOpen(false) }
      else setText(current => current || value)
    }).then(
      () => { if (alive.current) setPending(count => count - 1) },
      () => { if (alive.current) setPending(count => count - 1) },
    )
  }
  // 引用里带着窗口的工作文件夹；文件路径不在它下面（设计器里的库内路径、或者只读到窗口）时补进表头，
  // 路径本身已经说明了位置就不重复一遍。
  const folder = ticket?.view?.folder || ''
  const navigate = position => {
    setPreviewOpen(false)
    onNavigate(ticket, position)
  }
  const folderInHead = folder && !String(ticket?.view?.path || '').startsWith(folder.replace(/\/+$/u, '') + '/')
  return h('div', {
    className: `world-her-message${phone ? ' is-phone' : ''}${pending ? ' is-sending' : ''}`,
    'data-world-her-message': pending ? 'sending' : 'ready',
  }, h('button', { type: 'button', ref: replyButton, className: 'world-her-reply', disabled: !ticket?.requestId,
    'aria-expanded': previewOpen, 'aria-controls': previewOpen ? previewId : undefined, 'data-unread': unread,
    'aria-label': unread ? '查看她的新回复' : '查看她的回复', title: unread ? '她有新回复' : '查看她的回复',
    onMouseDown: event => event.preventDefault(),
    onClick: () => {
      // 手机上答复是一整屏，不收起软键盘的话它会盖住下半页。
      if (phone && !previewOpen && document.activeElement instanceof HTMLElement) document.activeElement.blur()
      setPreviewOpen(open => !open)
    },
  }, h(ChatIcon, { size: 14 })), h('form', { className: 'world-her-compose',
    'aria-label': '给她留言',
    onSubmit: event => { event.preventDefault(); submit() },
  },
  h('input', {
    ref: inputRef, type: 'text', value: text, maxLength: 4000,
    placeholder: phone ? '和她说一句…' : '和她说一句，Enter 插队',
    'aria-label': '给她留言，回车插队', enterKeyHint: 'send', autoComplete: 'off', spellCheck: false,
    onChange: event => setText(event.target.value),
    // 中文输入法里回车是「选词」：isComposing / 229 都是它，别把拼音当消息送出去。
    onKeyDown: event => {
      if (event.key !== 'Enter' || event.nativeEvent?.isComposing || event.keyCode === 229) return
      event.preventDefault()
      submit()
    },
    onPointerDown: () => { if (document.activeElement !== inputRef.current) { remember(document.activeElement); pointer.current = true } },
    onFocus: event => { if (!pointer.current) remember(event.relatedTarget); pointer.current = false; typing(true) },
    onBlur: () => { typing(false); unmark.current?.(); unmark.current = null; pointer.current = false },
  }),
  h('button', {
    type: 'submit', className: 'world-her-send', 'aria-label': '插队发送', title: '插队发送（Enter）',
    disabled: !text.trim(), onMouseDown: event => event.preventDefault(),
  }, h(SendGlyph, { size: 14 }))), previewOpen && ticket && h('aside', { id: previewId, className: 'world-her-answer', 'aria-label': '她的答复' },
      h('div', { className: 'world-her-answer-head' },
        h('strong', null, [ticket.name, folderInHead && folder, ticket.view?.path, ticket.view?.label, ticket.view?.line && `光标 ${ticket.view.line}:${ticket.view.column}`,
          ticket.view?.selectionStartLine && `选区 ${ticket.view.selectionStartLine}:${ticket.view.selectionStartColumn}–${ticket.view.selectionEndLine}:${ticket.view.selectionEndColumn}`, ticket.view?.dirty && '未保存'].filter(Boolean).join(' · ') || '任务栏留言'),
        h('button', { type: 'button', className: 'world-her-close', 'aria-label': '关闭答复', title: '关闭答复',
          onClick: () => { setPreviewOpen(false); replyButton.current?.focus() } }, '×')),
      h(HerReplyBody, { text: answer?.text, ticket, onNavigate: navigate }),
      h('div', { className: 'world-her-answer-actions' },
        ticket.view?.path && h('button', { type: 'button', onClick: () => navigate({ path: '', line: ticket.view.line, column: ticket.view.column }) }, '回到代码'),
        h('button', { type: 'button', onClick: () => { setPreviewOpen(false); onOpenConversation(ticket.sessionId, ticket.view?.folder) } }, '展开对话'),
        h('button', { type: 'button', onClick: () => { setPreviewOpen(false); replyButton.current?.focus() } }, '收起'))))
}

/** 开始菜单 / 桌面上的「设置」图标：一个齿轮，跟桌面其它图标一样用 currentColor。 */
function SettingsGlyph({ size = 20 }) {
  return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, 'aria-hidden': true },
    h('circle', { cx: 12, cy: 12, r: 3.1 }),
    h('path', {
      strokeLinecap: 'round', strokeLinejoin: 'round',
      d: 'M19.1 14.6a1.6 1.6 0 0 0 .32 1.77l.06.06a1.94 1.94 0 1 1-2.75 2.75l-.06-.06a1.6 1.6 0 0 0-1.77-.32 1.6 1.6 0 0 0-.97 1.47V20.5a1.94 1.94 0 1 1-3.88 0v-.1a1.6 1.6 0 0 0-1.04-1.46 1.6 1.6 0 0 0-1.77.32l-.06.06a1.94 1.94 0 1 1-2.75-2.75l.06-.06a1.6 1.6 0 0 0 .32-1.77 1.6 1.6 0 0 0-1.47-.97H3.5a1.94 1.94 0 1 1 0-3.88h.1a1.6 1.6 0 0 0 1.46-1.04 1.6 1.6 0 0 0-.32-1.77l-.06-.06A1.94 1.94 0 1 1 7.43 4.9l.06.06a1.6 1.6 0 0 0 1.77.32H9.3a1.6 1.6 0 0 0 .97-1.47V3.5a1.94 1.94 0 1 1 3.88 0v.1a1.6 1.6 0 0 0 .97 1.47 1.6 1.6 0 0 0 1.77-.32l.06-.06a1.94 1.94 0 1 1 2.75 2.75l-.06.06a1.6 1.6 0 0 0-.32 1.77v.05a1.6 1.6 0 0 0 1.47.97h.1a1.94 1.94 0 1 1 0 3.88h-.1a1.6 1.6 0 0 0-1.47.97z',
    }))
}

/** 开始菜单 / 搜索里的「插件」：只能在 DSH 窗口里打开的宿主页面。 */
function PluginsGlyph({ size = 20 }) {
  return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, 'aria-hidden': true },
    h('rect', { x: 3, y: 3, width: 7.4, height: 7.4, rx: 1.6 }),
    h('rect', { x: 13.6, y: 3, width: 7.4, height: 7.4, rx: 1.6 }),
    h('rect', { x: 3, y: 13.6, width: 7.4, height: 7.4, rx: 1.6 }),
    h('rect', { x: 13.6, y: 13.6, width: 7.4, height: 7.4, rx: 1.6, strokeDasharray: '2.6 2.2' }))
}

function DshMark({ size = 48 }) {
  return h('svg', { width: size, height: size, viewBox: '0 0 48 48', 'aria-hidden': true },
    h('rect', { x: 2, y: 2, width: 44, height: 44, rx: 11, fill: '#4cc2ff' }),
    h('path', { d: 'M13 17.5 19.5 24 13 30.5', fill: 'none', stroke: '#062b47', strokeWidth: 4, strokeLinecap: 'round', strokeLinejoin: 'round' }),
    h('path', { d: 'M23 30.5h11', stroke: '#062b47', strokeWidth: 4, strokeLinecap: 'round' }))
}

function WindowControls({ state, pinned, onTogglePin, onMinimize, onToggleMaximize, onClose }) {
  const maximized = state === 'max'
  return h('div', { className: 'world-window-controls' },
    h('button', {
      className: `world-cap world-pin-cap${pinned ? ' is-pinned' : ''}`, type: 'button',
      title: pinLabel(pinned), 'aria-label': pinLabel(pinned), 'aria-pressed': pinned, onClick: onTogglePin,
    }, h(PinGlyph, { size: 12, filled: pinned })),
    h('button', { className: 'world-cap', type: 'button', title: '最小化', 'aria-label': '最小化', onClick: onMinimize },
      h('svg', { width: 10, height: 10, viewBox: '0 0 10 10', 'aria-hidden': true }, h('path', { d: 'M0 5h10', stroke: 'currentColor', strokeWidth: 1 }))),
    h('button', { className: 'world-cap', type: 'button', title: maximized ? '还原' : '最大化', 'aria-label': maximized ? '还原' : '最大化', onClick: onToggleMaximize },
      maximized
        ? h('svg', { width: 10, height: 10, viewBox: '0 0 10 10', 'aria-hidden': true },
          h('rect', { x: 0.5, y: 2.5, width: 7, height: 7, fill: 'none', stroke: 'currentColor', strokeWidth: 1 }),
          h('path', { d: 'M2.5 2.5V.5h7v7h-2', fill: 'none', stroke: 'currentColor', strokeWidth: 1 }))
        : h('svg', { width: 10, height: 10, viewBox: '0 0 10 10', 'aria-hidden': true }, h('rect', { x: 0.5, y: 0.5, width: 9, height: 9, fill: 'none', stroke: 'currentColor', strokeWidth: 1 }))),
    h('button', { className: 'world-cap world-close', type: 'button', title: '关闭', 'aria-label': '关闭', onClick: onClose },
      h('svg', { width: 10, height: 10, viewBox: '0 0 10 10', 'aria-hidden': true }, h('path', { d: 'M0 0l10 10M10 0L0 10', stroke: 'currentColor', strokeWidth: 1 }))))
}

function DepthGlyph({ size = 15 }) {
  return h('svg', {
    width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true,
    stroke: 'currentColor', strokeWidth: 1.3, strokeLinejoin: 'round', strokeLinecap: 'round',
  },
  h('path', { d: 'M8 1.7l5.3 2.7v6.2L8 13.3 2.7 10.6V4.4L8 1.7z' }),
  h('path', { d: 'M2.7 4.4L8 7.1l5.3-2.7' }),
  h('path', { d: 'M8 7.1v6.2' }))
}

function ControlGlyph() {
  return h('svg', {
    width: 20, height: 20, viewBox: '0 0 20 20', fill: 'none', 'aria-hidden': true,
    stroke: 'currentColor', strokeWidth: 1.5, strokeLinejoin: 'round', strokeLinecap: 'round',
  }, h('path', { d: 'M4 2.5v14l3.8-3.8 2.8 5.3 2.7-1.4-2.7-5.1 5.4-.6L4 2.5z' }))
}

/** 电源：一条竖线加一圈开口的弧，和 Win11 开始菜单右下角那颗一致。 */
function PowerGlyph({ size = 16 }) {
  return h('svg', {
    width: size, height: size, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': true,
    stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round',
  }, h('path', { d: 'M12 3.4v8.2' }), h('path', { d: 'M7.6 6.3a7.4 7.4 0 1 0 8.8 0' }))
}

function AssistantActivity({ activity, control }) {
  const [now, setNow] = React.useState(Date.now)
  React.useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  const host = activity?.sessionId === control.sessionId ? activity : null
  const explanation = control.message?.startsWith('已接手桌面，') ? '' : control.message
  // 一句话说清"我在做什么"：先说状态再说细节，没有细节就不硬凑一行。
  const saying = control.phase === 'working' ? `正在操作桌面 · ${control.message}`
    : host ? `${host.label} · ${explanation || host.summary}`
    : explanation ? `刚接手 · ${explanation}`
    : '刚接过桌面，正在看看状况。'
  return h(React.Fragment, null,
    h('p', { role: 'status', 'aria-live': 'polite', title: saying, 'data-world-assistant-activity': host?.phase || 'syncing' }, saying),
    h('span', { 'data-world-assistant-timing': true }, activityTiming(host, now)))
}

// This caption, unlike an editor window, also cares about renames of the fixed assistant.
function AssistantSessionCaption({ sessions, sessionId, assistantName }) {
  const title = React.useSyncExternalStore(sessions?.list?.subscribe || NOOP_SUBSCRIBE,
    () => sessions?.list?.getSnapshot?.()?.byId?.[sessionId]?.title)
  return h('span', { className: 'world-control-session', title: `会话 ${title || sessionId || '未绑定'}` },
    title ? `${assistantName} · ${title}` : `${assistantName} · 桌面交给我了`)
}

function DesktopLayer({ sessions, remote, rpc: hostRpc, renderSlot, renderFactorySlot, SessionProvider, catalog, conversationSeat, getDirectoryPicker, getShortcuts, openSettings, openPanel, toggleSidebar }) {
  const [debug] = React.useState(createDebugLog)
  const rpc = React.useMemo(() => debug.wrap(hostRpc), [debug, hostRpc])
  const editorRpc = React.useMemo(() => debug.wrap(hostRpc, 'VSCode'), [debug, hostRpc])
  const [docking] = React.useState(createWindowDocking)
  const dockedApps = React.useSyncExternalStore(docking.subscribe, docking.getSnapshot)
  const portal = usePortalContainer()
  const hostSidebar = useHostSidebar()
  const sidebarControl = hostSidebar && typeof toggleSidebar === 'function'
  const catalogApi = catalog || EMPTY_CATALOG
  const pluginApps = React.useSyncExternalStore(catalogApi.subscribe, catalogApi.getSnapshot)
  const [journalClient] = React.useState(() => createJournalClient(rpc))
  const taskDirtyRef = React.useRef(false)
  React.useEffect(() => {
    const guard = event => { if (journalClient.hasDirty() || taskDirtyRef.current) { event.preventDefault(); event.returnValue = '' } }
    window.addEventListener('beforeunload', guard)
    return () => { window.removeEventListener('beforeunload', guard); journalClient.dispose() }
  }, [journalClient])
  const [installedApps, setInstalledApps] = React.useState(readInstalledApps)
  const [externalApps, setExternalApps] = React.useState(readExternalApps)
  const [holders, setHolders] = React.useState(readHolders)
  const [restored] = React.useState(() => readDesktopSession({
    installed:installedApps, external:new Set(externalApps.map(a => a.id)), holders:new Set(holders.map(h => h.id)),
    plugins:new Set([WORLD_SETTINGS,DEBUG_APP,...JOURNAL_APPS,...TASK_APPS,...PROCESS_APPS,...INTERNET_APPS,...pluginApps].map(a => a.key).concat(holders.map(h => h.id))),
    fit:(kind,r) => fitSavedDesktopRect(r,kind === 'dsh' ? clampRect : kind === 'plugin' ? clampPluginRect : kind === 'ext' ? clampAppRect : clampVscodeRect),
  }))
  const [state, setState] = React.useState(restored.single.dsh?.state || 'closed')
  const [selected, setSelected] = React.useState(false)
  const [startOpen, setStartOpen] = React.useState(false)
  const [startQuery, setStartQuery] = React.useState('')
  const [startHit, setStartHit] = React.useState(0)
  const startPanelRef = React.useRef(null)
  const startSearchRef = React.useRef(null)
  // The menu stays mounted (only its class changes), so the caret is placed on open rather than on mount,
  // and taken away again on close: a hidden field that still has focus eats keystrokes meant for the desktop.
  React.useEffect(() => {
    if (!startOpen) {
      setStartQuery(''); setStartHit(0)
      startSearchRef.current?.blur()
      return
    }
    if (startPanelRef.current) startPanelRef.current.dataset.worldStartOpened = 'true'
    // 桌面上开菜单把光标放进搜索框：想搜直接打字。手机上不能这么做——一开菜单软键盘就弹起来，
    // 半边屏幕连同底下的应用一起被盖住，还得先收键盘才能点。手机上等手指点头那个框再说。
    // 这里只能用 isPhoneViewport()：phone 这个 state 在下面才声明，放进依赖数组会撞上暂时性死区。
    if (!isPhoneViewport()) startSearchRef.current?.focus()
  }, [startOpen])
  const [position, setPosition] = React.useState(() => restored.single.dsh?.rect || readPosition())
  const installedAppsRef = React.useRef(installedApps)
  installedAppsRef.current = installedApps
  const [vscodeWindows, setVscodeWindows] = React.useState(restored.editors)
  const [vscodeDirty, setVscodeDirty] = React.useState(() => new Set())
  const [lanChatOpen, setLanChatOpen] = React.useState(Boolean(restored.single.lanchat))
  const [lanChatState, setLanChatState] = React.useState(restored.single.lanchat?.state || 'normal')
  const [lanChatRect, setLanChatRect] = React.useState(() => restored.single.lanchat?.rect || readLanChatRect())
  const [browserOpen, setBrowserOpen] = React.useState(Boolean(restored.single.browser))
  const [browserState, setBrowserState] = React.useState(restored.single.browser?.state || 'normal')
  const [browserRect, setBrowserRect] = React.useState(() => restored.single.browser?.rect || readBrowserRect())
  const [browserSession] = React.useState(() => ({ store: createTabStore(), generation: 0, open: browserOpen }))
  browserSession.open = browserOpen
  const runViewHost = React.useRef(null)
  const pb = React.useSyncExternalStore(vscodeExtensions.subscribe, vscodeExtensions.getSnapshot)
  const runViews = React.useMemo(() => pb?.createPbRunViews(() => runViewHost.current), [pb])
  React.useEffect(() => () => runViews?.clear(), [runViews])
  const [browserLaunch, setBrowserLaunch] = React.useState(null)
  const [immersive, setImmersive] = React.useState(null)
  const [launchReady, setLaunchReady] = React.useState(false)
  const immersiveRef = React.useRef(immersive)
  immersiveRef.current = immersive
  const immersiveRestoreRef = React.useRef(null)
  const launchHandlerRef = React.useRef(null)
  const [terminalOpen, setTerminalOpen] = React.useState(Boolean(restored.single.terminal))
  const [terminalState, setTerminalState] = React.useState(restored.single.terminal?.state || 'normal')
  const [terminalRect, setTerminalRect] = React.useState(() => restored.single.terminal?.rect || readTerminalRect())
  const [externalWindows, setExternalWindows] = React.useState(restored.external)
  const [fileLinks, setFileLinks] = React.useState(readFileLinks)
  const [rename, setRename] = React.useState(null)
  const holderApps = holders.map(holder => ({ key: holder.id, label: holder.name, icon: HolderGlyph, description: '收纳盒' }))
  const windowApps = [WORLD_SETTINGS, DEBUG_APP, ...JOURNAL_APPS, ...TASK_APPS, ...PROCESS_APPS, ...INTERNET_APPS, ...holderApps, ...pluginApps]
  const pluginWindowApp = win => win.conversationSessionId ? { key: win.key, label: '和她的对话', icon: ChatIcon }
    : windowApps.find(app => app.key === win.key) || { key: win.key, label: win.key, icon: null }
  const [contextMenu, setContextMenu] = React.useState(null)
  const [powerMenu, setPowerMenu] = React.useState(null)
  const [powerBusy, setPowerBusy] = React.useState(false)
  const [dropActive, setDropActive] = React.useState(false)
  const [notice, setNotice] = React.useState('')
  const [noticeErrors, setNoticeErrors] = React.useState([])
  const linkRequests = React.useRef(new Map())
  const [openingLink, setOpeningLink] = React.useState('')
  const [pluginWindows, setPluginWindows] = React.useState(restored.plugins)
  const [session, setSession] = React.useState(() => currentMainSession(sessions?.list?.getSnapshot?.()))
  /**
   * 窗口叠放：从底到顶记录最近一次激活顺序。最小化 / 关闭出栈，前台交给栈里剩下的最上面一个。
   * 钉住集合只影响渲染时的分组排序（钉住的永远在未钉住之上），随桌面窗口一起恢复。
   */
  const [windowStack, setWindowStack] = React.useState(restored.stack)
  const windowStackRef = React.useRef(windowStack)
  windowStackRef.current = windowStack
  const [pinnedWindows, setPinnedWindows] = React.useState(() => new Set(restored.pinned))
  const pinnedWindowsRef = React.useRef(pinnedWindows)
  pinnedWindowsRef.current = pinnedWindows
  const [desktopReturn, setDesktopReturn] = React.useState(null)
  const [activeWindow, setActiveWindowState] = React.useState(restored.active)
  /** 所有「把窗口拿到前台」都走这里：既切前台，也真的把它提到叠放栈顶。 */
  const setActiveWindow = id => {
    if (id && id !== 'desktop') {
      setDesktopReturn(null)
      setWindowStack(stack => raiseWindow(stack, id))
    }
    setActiveWindowState(id)
  }
  /** 最小化 / 关闭：出栈；关闭时连钉住一起清掉，最小化保留（还原后还钉着）。 */
  const dropVirtualWindows = (ids, { keepPinned = false } = {}) => {
    const gone = ids instanceof Set ? ids : new Set(Array.isArray(ids) ? ids : [ids])
    setWindowStack(stack => dropWindows(stack, gone))
    if (!keepPinned) {
      setPinnedWindows(current => {
        let changed = false
        const next = new Set(current)
        for (const id of gone) if (next.delete(id)) changed = true
        return changed ? next : current
      })
    }
    if (gone.has(activeWindowRef.current)) setActiveWindowState(topWindow(dropWindows(windowStackRef.current, gone)))
  }
  const toggleWindowPin = id => {
    const pin = !pinnedWindowsRef.current.has(id)
    setPinnedWindows(current => {
      const next = new Set(current)
      if (pin) next.add(id)
      else next.delete(id)
      return next
    })
    // 刚钉住的窗口排到钉住组的最上面；取消钉住就退回未钉住组原来的位置。
    if (pin) setWindowStack(stack => raiseWindow(stack, id))
  }
  const [phone, setPhone] = React.useState(isPhoneViewport)
  const [phoneRecent, setPhoneRecent] = React.useState(false)
  const desktopFocusRef = React.useRef('dsh')
  const phoneDesktopRects = React.useRef(new Map())
  const recentRef = React.useRef(null)
  const [clock, setClock] = React.useState(null)
  const [depth, setDepth] = React.useState(readDepth)
  const [wallpaper, setWallpaper] = React.useState(readWallpaper)
  const [wallpaperOpen, setWallpaperOpen] = React.useState(false)
  const [mobileOpen, setMobileOpen] = React.useState(false)
  /**
   * 拖动中「松手会吸到哪儿」的预览：null / 'left' / 'right' / 'top'。
   * 吸附本身只在松手时算，这个只负责在拖动途中把目标位置画出来——不然用户根本发现不了
   * 窗口可以甩到边上。用 ref 记住上一次的值，只有变了才 setState：拖动是每帧一次事件，
   * 每次 setState 都会重渲染整个桌面。
   */
  const [snapPreview, setSnapPreview] = React.useState(null)
  const snapPreviewRef = React.useRef('')
  /**
   * @param clamp 这个窗口自己的约束函数——预览必须和松手后的实际矩形一致。
   *   半屏不是死板的 50vw：主窗口有 720px 最小宽度，1280 宽的屏上会收成 56.25vw。
   *   预览画成 50vw 而结果变 56.25vw，等于在骗用户。
   */
  const updateSnapPreview = (event, drag, clamp) => {
    const side = drag.kind === 'move' && dragTraveled(event, drag) ? snapTargetFor(event) : null
    const rect = side && side !== 'top' && clamp ? clamp(sideSnapRect(side)) : null
    const key = side ? `${side}:${rect ? `${rect.x}/${rect.w}` : ''}` : ''
    if (snapPreviewRef.current === key) return
    snapPreviewRef.current = key
    setSnapPreview(side ? { side, rect } : null)
  }
  const hideSnapPreview = () => {
    if (!snapPreviewRef.current) return
    snapPreviewRef.current = ''
    setSnapPreview(null)
  }
  // 兜底：万一某个窗口的 pointerup / pointercancel 没走到自己的 end 处理（比如拖动中途被系统取消），
  // 也不能把高亮留在桌面上。只在预览存在时挂监听，拖完就摘。
  React.useEffect(() => {
    if (!snapPreview) return undefined
    const clear = () => hideSnapPreview()
    window.addEventListener('pointerup', clear, true)
    window.addEventListener('pointercancel', clear, true)
    return () => {
      window.removeEventListener('pointerup', clear, true)
      window.removeEventListener('pointercancel', clear, true)
    }
  }, [snapPreview])

  React.useEffect(() => {
    const syncTheme = () => {
      const body = document.body, root = document.documentElement
      const dark = body.hasAttribute('data-ds-dark-theme') || root.hasAttribute('data-ds-dark-theme')
        || body.dataset.theme === 'dark' || root.dataset.theme === 'dark'
      const theme = dark ? 'dark' : 'light'
      if (body.dataset.worldTheme !== theme) body.dataset.worldTheme = theme
    }
    syncTheme()
    const observer = new MutationObserver(syncTheme)
    const themeAttributes = ['data-ds-dark-theme', 'data-theme', 'class']
    observer.observe(document.body, { attributes: true, attributeFilter: themeAttributes })
    observer.observe(document.documentElement, { attributes: true, attributeFilter: themeAttributes })
    return () => { observer.disconnect(); delete document.body.dataset.worldTheme }
  }, [])
  // 壁纸配置每改一次就落盘；纯色时给图标文字标一个明暗，避免浅底白字。
  const wallpaperConfig = wallpaperFor(wallpaper, depth)
  const wallpaperToneValue = wallpaperTone(wallpaperConfig)
  React.useEffect(() => { saveWallpaper(wallpaper) }, [wallpaper])
  React.useEffect(() => {
    if (wallpaperToneValue) document.body.dataset.worldWallTone = wallpaperToneValue
    else delete document.body.dataset.worldWallTone
    return () => { delete document.body.dataset.worldWallTone }
  }, [wallpaperToneValue])
  const depthRef = React.useRef(depth)
  const clockRef = React.useRef(null)
  const iconsRef = React.useRef(null)
  const lastOpenState = React.useRef(restored.single.dsh?.lastOpen || 'normal')
  const lastLanChatOpenState = React.useRef(restored.single.lanchat?.lastOpen || 'normal')
  const lastBrowserOpenState = React.useRef(restored.single.browser?.lastOpen || 'normal')
  const lastTerminalOpenState = React.useRef(restored.single.terminal?.lastOpen || 'normal')
  // File tabs change on every tab switch. Keep them out of the window state (a tab
  // switch must not re-render the whole desktop) and merge them in when the session
  // is written. null means "this window has no files", which is not the same as unset.
  const vscodeFileSessions = React.useRef(new Map())
  const { schedule: scheduleDesktopSession } = useWindowCache(() => saveDesktopSession({
    single:{dsh:{state,rect:position,lastOpen:lastOpenState.current},
      browser:{state:browserOpen ? browserState : 'closed',rect:browserRect,lastOpen:lastBrowserOpenState.current},
      terminal:{state:terminalOpen ? terminalState : 'closed',rect:terminalRect,lastOpen:lastTerminalOpenState.current},
      lanchat:{state:lanChatOpen ? lanChatState : 'closed',rect:lanChatRect,lastOpen:lastLanChatOpenState.current}},
    editors:vscodeWindows.map(win => vscodeFileSessions.current.has(win.key)
      ? { ...win, fileSession: vscodeFileSessions.current.get(win.key) } : win),
    plugins:pluginWindows, external:externalWindows, active:activeWindow, stack:windowStack, pinned:pinnedWindows, docked:dockedApps,
  }), [state,position,browserOpen,browserState,browserRect,terminalOpen,terminalState,terminalRect,lanChatOpen,lanChatState,lanChatRect,
    vscodeWindows,pluginWindows,externalWindows,activeWindow,windowStack,pinnedWindows,dockedApps])
  const dragRef = React.useRef(null)
  const appDragRef = React.useRef(null)
  const lanChatDragRef = React.useRef(null)
  const browserDragRef = React.useRef(null)
  const terminalDragRef = React.useRef(null)
  const externalDragRef = React.useRef(null)
  const pluginDragRef = React.useRef(null)
  const ignoreDoubleClick = React.useRef(false)
  const iconPositionsRef = React.useRef(readIconPositions())
  const iconDragRef = React.useRef(null)
  const suppressIconClickRef = React.useRef(false)
  const suppressIconTimerRef = React.useRef(0)
  const noticeTimer = React.useRef(0)
  React.useEffect(() => () => window.clearTimeout(noticeTimer.current), [])
  const activeWindowRef = React.useRef(activeWindow)
  const pluginWindowsRef = React.useRef(pluginWindows)
  const externalAppsRef = React.useRef(externalApps)
  const fileLinksRef = React.useRef(fileLinks)
  const holdersRef = React.useRef(holders)
  const sessionRef = React.useRef(session)
  const externalWindowsRef = React.useRef(externalWindows)
  const vscodeWindowsRef = React.useRef(vscodeWindows)
  const vscodeDirtyRef = React.useRef(vscodeDirty)
  const nextVscodeKey = React.useRef(restored.sequence)
  const desktopApi = React.useRef(null)
  const desktopClient = React.useRef(null), taskbarGrants = React.useRef(new Map())
  const [control] = React.useState(createDesktopControl)
  const [toolPrefs, setToolPrefs] = React.useState(readToolSettings)
  React.useEffect(() => subscribeToolSettings(() => setToolPrefs(readToolSettings())), [])
  const [, redrawTools] = React.useReducer(n => n + 1, 0)
  const [playback] = React.useState(() => createAppPlayback({
    onReceive: row => { const id = debug.trace(); debug.add(id, '助手', appName(row.appId), '应用接收工具调用'); return id },
    onResult: (id, row) => debug.add(id, appName(row.appId), '助手', row.failed ? '工具调用失败' : '工具调用完成', row.failed ? 'error' : 'info', row.doneAt-row.receivedAt),
    canInvoke: command => {
      const state = desktopApi.current.getState()
      return state.control.owner === 'assistant' && command.controlId === state.control.controlId
        && command.actor.sessionId === state.control.sessionId && installedOwner(command.tool, state) === command.appId
    },
    present: (row, signal) => desktopApi.current.present(row, signal),
    presentResult: (row, signal, id) => desktopApi.current.presentResult(row, signal, id), changed: redrawTools,
    onError: message => desktopApi.current.showError(`应用操作已记录，但前台呈现失败：${message}`),
  }))
  React.useEffect(() => control.subscribe(() => { if (control.getSnapshot().owner !== 'assistant') playback.revoke() }), [control, playback])
  const playing = playback.current()
  React.useLayoutEffect(() => {
    if (!playing) return
    document.body.dataset.worldAppReplay = 'true'
    return () => { delete document.body.dataset.worldAppReplay }
  }, [playing])
  const [assistantPointer] = React.useState(() => createAssistantPointer({ getControl: control.getSnapshot }))
  const [desktopUi] = React.useState(() => createDesktopUi({
    getState: () => desktopApi.current.getState(), activate: (id, signal) => desktopApi.current.focusForUi(id, signal),
    dispatch: body => control.dispatchInput(body), onHumanInput: () => control.takeOver(),
    onPointer: (point, controlId, action) => assistantPointer.move(point, controlId, action),
  }))
  React.useEffect(() => () => desktopUi.dispose(), [desktopUi])
  const [brainSessionId, setBrainSessionId] = React.useState(null)
  const [brainProfile, setBrainProfile] = React.useState(null)
  const brainRequest = React.useRef(0)
  const preferenceRead = React.useRef(null)
  const [assistantActivity, setAssistantActivity] = React.useState(null)
  const [assistantCollapsed, setAssistantCollapsed] = React.useState(false)
  const [brainSetup, setBrainSetup] = React.useState(null)
  const [personalization, setPersonalization] = React.useState(null)
  const controlState = React.useSyncExternalStore(control.subscribe, control.getSnapshot)
  const assistantCardRef = React.useRef(null)
  const [playingHeading, setPlayingHeading] = React.useState(null)
  React.useLayoutEffect(() => {
    const grant = controlState.controlId
    if (controlState.owner !== 'assistant' || !grant) return
    const kind = playing ? 'record' : 'home'
    const target = playing ? playingHeading : assistantCardRef.current
    // While a window opens, keep the previous landing point, not another receipt or the screen centre.
    if (!target || (playing && target.parentElement?.dataset.worldAppReceipt !== playing.id)) return
    let lastRect
    const place = (initial = false) => {
      if (!target.isConnected) return
      const rect = target.getBoundingClientRect()
      if (!initial && lastRect && rect.x === lastRect.x && rect.y === lastRect.y && rect.width === lastRect.width && rect.height === lastRect.height) return
      lastRect = rect; assistantPointer.follow(rect, kind, grant, initial)
    }
    place(true)
    // Window transforms and editor/terminal reflow can move a receipt without resizing it.
    // Observe only its live playback turn; the idle card needs only size and viewport notifications.
    let frame
    const track = () => { place(); frame = requestAnimationFrame(track) }
    if (playing) frame = requestAnimationFrame(track)
    const update = () => place()
    const observer = new ResizeObserver(update)
    observer.observe(target); window.addEventListener('resize', update)
    return () => { cancelAnimationFrame(frame); observer.disconnect(); window.removeEventListener('resize', update) }
  }, [controlState.owner, controlState.controlId, playing, playingHeading, assistantPointer])
  const assistantPanelInteractionRef = React.useRef(false)
  React.useLayoutEffect(() => {
    assistantPanelInteractionRef.current = false
    if (controlState.owner === 'assistant' && assistantCardRef.current) return observeConversationPortals(assistantCardRef.current)
  }, [controlState.owner])
  const editorHandles = React.useRef(new Map())
  const registerDesktopEditor = React.useCallback((key, handle) => {
    editorHandles.current.set(key, handle)
    return () => { if (editorHandles.current.get(key) === handle) editorHandles.current.delete(key) }
  }, [])
  activeWindowRef.current = activeWindow
  pluginWindowsRef.current = pluginWindows
  externalAppsRef.current = externalApps
  externalWindowsRef.current = externalWindows
  fileLinksRef.current = fileLinks
  holdersRef.current = holders
  sessionRef.current = session
  depthRef.current = depth
  vscodeWindowsRef.current = vscodeWindows
  vscodeDirtyRef.current = vscodeDirty

  React.useLayoutEffect(() => {
    const media = window.matchMedia(`(max-width: ${PHONE_BREAKPOINT}px)`)
    const sync = () => {
      if (media.matches) desktopFocusRef.current = activeWindowRef.current
      else if (activeWindowRef.current === 'desktop') {
        const last = desktopFocusRef.current
        setActiveWindowState(windowStackRef.current.includes(last) ? last : topWindow(windowStackRef.current))
      }
      setPhone(media.matches)
      setPhoneRecent(false)
    }
    media.addEventListener('change', sync)
    return () => media.removeEventListener('change', sync)
  }, [])
  React.useLayoutEffect(() => {
    document.body.dataset.worldLayout = phone ? 'phone' : 'desktop'
    return () => { delete document.body.dataset.worldLayout }
  }, [phone])
  React.useLayoutEffect(() => {
    if (!phone) return
    for (const [id, rect] of [['dsh', position], ['browser', browserRect], ['terminal', terminalRect], ['lanchat', lanChatRect],
      ...vscodeWindows.map(win => [`vscode:${win.key}`, win.rect]), ...pluginWindows.map(win => [`plugin:${win.key}`, win.rect])]) {
      if (!phoneDesktopRects.current.has(id)) phoneDesktopRects.current.set(id, rect)
    }
  }, [phone, position, browserRect, terminalRect, lanChatRect, vscodeWindows, pluginWindows])
  usePhoneWindows(phone, phoneRecent ? 'desktop' : activeWindow)
  useSoftKeyboard(phone)
  React.useEffect(() => {
    if (!phoneRecent) return
    recentRef.current?.querySelector('button')?.focus()
    const onKeyDown = event => { if (event.key === 'Escape') { event.preventDefault(); setPhoneRecent(false) } }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [phoneRecent])

  const showNotice = message => {
    setNotice(message)
    window.clearTimeout(noticeTimer.current)
    noticeTimer.current = window.setTimeout(() => setNotice(''), 2600)
  }
  // Errors stay until dismissed; unrelated successes and later errors must not erase them.
  const showError = message => {
    const text = String(message || '操作失败，请重试。')
    setNoticeErrors(errors => errors.includes(text) ? errors : [...errors, text])
  }
  const rootReady = useHostWindow(phone && !docking.entry('dsh') && (activeWindow !== 'dsh' || phoneRecent) && state !== 'closed' ? 'min' : state, position)
  const brainCall = async (operation, payload, signal) => {
    const request = ++brainRequest.current
    const result = await rpc.call('/api', `world-desktop-brain/${operation}`, payload, signal)
    signal?.throwIfAborted()
    if (!result?.ok) throw desktopError(result?.error?.message || '无法连接固定助手。', result?.error?.code)
    if (request === brainRequest.current) {
      setBrainSessionId(result.value.sessionId)
      setBrainProfile(result.value.profile || null)
    }
    return result.value
  }
  const insertMessage = async (text, origin, objects) => {
    const key = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('')
    try {
      const windows = openTaskbarWindows.slice(0, 128).map(({ id, label, minimized }) => ({ id, name: label, minimized }))
      const grants = taskbarGrants.current
      if (grants.size >= 16) grants.delete(grants.keys().next().value)
      grants.set(key, { until: Date.now() + 600000, windows: new Set(windows.map(row => row.id)) })
      const result = await rpc.call('/api', 'world-her-message/insert', { text, context: { windows, ...objects, active: origin.id, view: origin.view, desktopId: desktopClient.current?.desktopId, key } })
      if (!result?.ok) throw desktopError(result?.error?.message || '这句话没能送出去。', result?.error?.code)
      return result.value
    } catch (error) {
      taskbarGrants.current.delete(key)
      showError(error.message)
      return false
    }
  }
  const workbenchCall = async operation => {
    const result = await rpc.call('/api', `world-workbench/${operation}`, {})
    if (!result?.ok) throw desktopError(result?.error?.message || '无法调整自动推进。', result?.error?.code)
    return result.value
  }
  // 关机 / 重启：动的是 DSH 主程序，world 只负责按钮和确认。
  const powerCall = async operation => {
    const result = await rpc.call('/api', `world-power/${operation}`, {})
    if (!result?.ok) throw desktopError(result?.error?.message || '无法操作 DSH 主程序。', result?.error?.code)
    return result.value
  }
  const openPowerMenu = async event => {
    if (powerBusy) return
    if (powerMenu) { setPowerMenu(null); return }
    const rect = event.currentTarget.getBoundingClientRect()
    setPowerBusy(true)
    try {
      const info = await powerCall('probe')
      if (!info.supported) { showError(info.reason || '当前环境不支持关机。'); return }
      // 贴着按钮往左上展开：菜单 176px 宽、两行约 100px 高，别顶出视口。
      const width = 176, height = 100
      setPowerMenu({
        info, x: Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8)),
        y: Math.max(8, rect.top - height - 8),
      })
    } catch (error) { showError(error.message) }
    finally { setPowerBusy(false) }
  }
  const requestPower = async (action, info) => {
    setStartOpen(false)
    setPowerMenu(null)
    const label = action === 'restart' ? '重启' : '关机'
    // Search results enter here without opening the power menu first.
    try { info ??= await powerCall('probe') } catch (error) { showError(error.message); return }
    if (!info?.supported) { showError(info?.reason || '当前环境不支持电源操作。'); return }
    const web = info.target === 'linux-web'
    const what = action === 'restart' ? '关闭并重新打开 DSH 主程序' : '让 DSH 主程序立即退出'
    const ok = await worldConfirm({
      title: `${label} ${web ? 'DSH Web 服务' : 'DSH 主程序'}`,
      message: web ? `${action === 'restart' ? '重启' : '停止'} DSH Web 服务会断开所有连接，中断正在进行的任务。不会关闭 Linux 主机。`
        : `${label}会${what}，正在进行的回合会被中断。`,
      ...(web && { detail: action === 'restart' ? '服务恢复后，请刷新此页面。' : '停止后无法从网页开机，请从宿主机或 1Panel 启动服务。' }),
      confirmLabel: label,
      danger: true,
    })
    if (!ok) return
    try {
      await powerCall(action)
      showNotice(`正在${label}…`)
    } catch (error) { showError(error.message) }
  }
  const paused = Boolean(assistantActivity?.paused)
  const [pauseBusy, setPauseBusy] = React.useState(false)
  const togglePause = async () => {
    if (pauseBusy) return
    setPauseBusy(true)
    try { await workbenchCall(paused ? 'resume' : 'pause') }
    catch (error) { showError(error.message) }
    finally { setPauseBusy(false) }
  }
  const closePersonalization = () => {
    preferenceRead.current?.abort()
    preferenceRead.current = null
    setPersonalization(null)
  }
  const openPersonalization = async () => {
    setStartOpen(false)
    preferenceRead.current?.abort()
    const pending = new AbortController()
    preferenceRead.current = pending
    setPersonalization({ loading: true })
    try {
      const info = await brainCall('get', {}, pending.signal)
      if (!pending.signal.aborted) setPersonalization({ info, loading: false })
    } catch (error) {
      if (!pending.signal.aborted) setPersonalization({ loading: false, error: error.message })
    }
  }

  React.useEffect(() => {
    const stopInput = observeDesktopInput(control)
    const onFrameInput = event => {
      if (event.data?.type !== 'world-human-input') return
      for (const frame of document.querySelectorAll('.world-lanchat-frame')) {
        if (frame.contentWindow === event.source && event.origin === new URL(frame.src, document.baseURI).origin) {
          control.takeOver()
          break
        }
      }
    }
    window.addEventListener('message', onFrameInput)
    return () => { stopInput(); window.removeEventListener('message', onFrameInput); control.dispose() }
  }, [control])
  React.useEffect(() => {
    const lifetime = new AbortController()
    if (rpc?.call) void brainCall('get', {}, lifetime.signal).catch(() => {})
    return () => { lifetime.abort(); preferenceRead.current?.abort(); ++brainRequest.current }
  }, [rpc])

  React.useEffect(() => {
    let previousMinute = ''
    const update = () => {
      const now = new Date()
      const minute = `${now.getFullYear()}/${now.getMonth() + 1}/${now.getDate()} ${now.getHours()}:${now.getMinutes()}`
      if (minute === previousMinute) return
      previousMinute = minute
      const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
      const date = `${now.getFullYear()}/${now.getMonth() + 1}/${now.getDate()}`
      if (clockRef.current) {
        clockRef.current.querySelector('[data-world-time]').textContent = time
        clockRef.current.querySelector('[data-world-date]').textContent = date
      } else setClock({ time, date })
    }
    update()
    const timer = window.setInterval(update, 1000)
    return () => window.clearInterval(timer)
  }, [phone])

  // 3D 景深：把指针位置写进 CSS 变量，让地面网格与光晕做反向视差。
  // 只移动壁纸层，图标列与窗口保持原坐标，拖拽/点击/测试用的 rect 都不受影响。
  React.useEffect(() => {
    document.body.dataset.worldDepth = depth ? 'on' : 'off'
    saveDepth(depth)
    if (!depth) {
      document.body.style.removeProperty('--world-par-x')
      document.body.style.removeProperty('--world-par-y')
      return
    }
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    let frame = 0
    let target = null
    const flush = () => {
      frame = 0
      if (!target) return
      document.body.style.setProperty('--world-par-x', `${target.x.toFixed(2)}px`)
      document.body.style.setProperty('--world-par-y', `${target.y.toFixed(2)}px`)
    }
    const queue = (x, y) => {
      target = { x, y }
      if (!frame) frame = window.requestAnimationFrame(flush)
    }
    const onPointerMove = event => {
      const width = window.innerWidth || 1
      const height = window.innerHeight || 1
      const nx = (event.clientX / width - .5) * 2
      const ny = (event.clientY / height - .5) * 2
      // 反方向、小幅度：像透过一扇窗看进去；幅度再大就会让人晕。
      queue(-nx * 18, -ny * 12)
    }
    const onLeave = () => queue(0, 0)
    window.addEventListener('pointermove', onPointerMove, { passive: true })
    window.addEventListener('blur', onLeave)
    document.addEventListener('pointerleave', onLeave)
    return () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('blur', onLeave)
      document.removeEventListener('pointerleave', onLeave)
      if (frame) window.cancelAnimationFrame(frame)
    }
  }, [depth])

  // 3D 开启时，图标站到地面上：按深度缩放、向消失点收敛；关掉就回到左侧常规网格。
  // 图标数量变了（装/卸 .worldapp、开关内置应用）要重排。
  React.useEffect(() => {
    const container = iconsRef.current
    if (!container) return
    const apply = () => { if (!isPhoneViewport()) layoutDeskIcons(container, depth, iconPositionsRef.current[depth ? 'depth' : 'flat']) }
    let frame = 0
    const relayout = () => { if (!isPhoneViewport()) layoutDeskIcons(container, depth,
      iconPositionsRef.current[depth ? 'depth' : 'flat'], { resolveCollisions: true }) }
    const schedule = () => {
      if (frame) return
      frame = window.requestAnimationFrame(() => { frame = 0; relayout() })
    }
    apply()
    // The fixed desktop container tracks the viewport and taskbar. ResizeObserver
    // already runs before paint: observe once rather than laying icons out again
    // in a second animation frame after the desktop has grown.
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(relayout) : null
    if (observer) observer.observe(container)
    else window.addEventListener('resize', schedule)
    return () => {
      if (observer) observer.disconnect()
      else window.removeEventListener('resize', schedule)
      if (frame) window.cancelAnimationFrame(frame)
    }
  }, [depth, portal, installedApps, externalApps, fileLinks, holders, phone])

  // 收纳盒被移除后，它的窗口和对应的 VSCode 收纳盒视图一起关掉。
  React.useEffect(() => {
    const ids = new Set(holders.map(holder => holder.id))
    setPluginWindows(list => {
      const next = list.filter(win => !win.key.startsWith('holder:') || ids.has(win.key))
      return next.length === list.length ? list : next
    })
  }, [holders])
  React.useEffect(() => {
    const ids = new Set(holders.map(holder => holder.id))
    // 收纳盒被移除时，连带移除它的 VSCode 窗口。文件会话存在 React 状态之外的 Map 里，
    // 窗口键单调递增不复用，不在这里删就会永久累积；脏标记同理会让卸载误报"有未保存修改"。
    const removed = vscodeWindowsRef.current.filter(win => win.collectionId && !ids.has(win.collectionId))
    if (!removed.length) return
    for (const win of removed) vscodeFileSessions.current.delete(win.key)
    setVscodeWindows(list => {
      const next = list.filter(win => !win.collectionId || ids.has(win.collectionId))
      return next.length === list.length ? list : next
    })
    setVscodeDirty(current => {
      let next = null
      for (const win of removed) {
        if (!current.has(win.key)) continue
        if (!next) next = new Set(current)
        next.delete(win.key)
      }
      return next || current
    })
  }, [holders])

  // 只在 World 桌面层接收拖放；宿主 #root（包括聊天输入框）不参与插件安装。
  React.useEffect(() => {
    if (!portal) return
    const controller = new AbortController()
    let installing = false, depth = 0
    const hasFiles = event => {
      const types = Array.from(event.dataTransfer?.types || [])
      return types.includes('Files') || (types.includes(PROJECT_DRAG_TYPE) && event.target.closest?.('.world-wall,.world-icons'))
    }
    const onDragEnter = event => {
      if (!hasFiles(event)) return
      event.preventDefault()
      depth += 1
      setDropActive(true)
    }
    const onDragOver = event => {
      if (!hasFiles(event)) return
      event.preventDefault()
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
      setDropActive(true)
    }
    const onDragLeave = event => {
      if (!Array.from(event.dataTransfer?.types || []).some(type => type === 'Files' || type === PROJECT_DRAG_TYPE)) return
      depth = Math.max(0, depth - 1)
      if (!depth) setDropActive(false)
    }
    const onDrop = async event => {
      if (!hasFiles(event)) return
      event.preventDefault()
      depth = 0
      setDropActive(false)
      const files = Array.from(event.dataTransfer?.files || [])
      if ((event.target === portal || event.target.closest?.('.world-wall,.world-icons,.world-drop-hint')) && files.some(file => /\.tgz$/iu.test(file.name))) {
        if (files.length !== 1) return showError('请一次拖入一个 .tgz 插件包。')
        if (installing) return showNotice('正在处理上一个插件包。')
        const file = files[0], signal = controller.signal
        if (!file.size || file.size > 32 * 1024 * 1024) return showError('插件包必须是非空且不超过 32 MiB 的 .tgz 文件。')
        installing = true
        const value = r => { if (!r?.ok) throw new Error(r?.error?.message || '插件安装服务不可用'); return r.value }
        const call = async (op, args) => value(await rpc.call('/api', `world-drop-plugin/${op}`, args, signal))
        let token
        try {
          showNotice(`正在上传 ${file.name}…`)
          // Same authenticated Blob transport as DSH file drops; this route doesn't create a chat attachment.
          const carrier = globalThis.__DSH_FILE_UPLOAD__?.fetch || globalThis.fetch.bind(globalThis)
          const response = await carrier('api/world-drop-plugin/upload', {method:'POST', body:file, signal,
            credentials:'same-origin', headers:{'Content-Type':'application/octet-stream'}})
          if (!response.ok) throw new Error(`插件上传失败（HTTP ${response.status}）`)
          const plan = value(await response.json()); token = plan.token
          if (signal.aborted || !await worldConfirm({ title:'安装 DSH 插件', message:`安装 ${plan.name} v${plan.version}？`,
            detail:`文件：${file.name}。插件可以在 DSH 宿主上运行代码，请只安装可信来源的包。`, confirmLabel:'安装', danger:true })) return
          if (signal.aborted) return
          showNotice(`正在安装 ${plan.name}…`)
          const result = await call('install', {token:plan.token, confirmed:true})
          token = null
          showNotice(`已安装 ${plan.name} v${plan.version}${result.restartRequired ? '，请重启 DSH 生效' : ''}`)
        } catch (error) { if (!signal.aborted) showError(error.message || String(error)) }
        finally {
          if (token && !signal.aborted) await call('discard', {token}).catch(() => {})
          installing = false
        }
        return
      }
      const appFile = files.find(item => APP_FILE_PATTERN.test(item.name))
      if (appFile) {
        if (appFile.size > 64 * 1024) return showError('应用包超过 64 KB')
        let parsed
        try { parsed = parseWorldApp(await appFile.text(), appFile.size) }
        catch { return showError('读取应用包失败') }
        if (!parsed.ok) return showError(parsed.error)
        const app = parsed.app
        const exists = externalAppsRef.current.some(item => item.id === app.id)
        const next = exists
          ? externalAppsRef.current.map(item => item.id === app.id ? app : item)
          : [...externalAppsRef.current, app]
        externalAppsRef.current = next
        saveExternalApps(next)
        setExternalApps(next)
        showNotice(exists ? `已更新「${app.name}」` : `已安装「${app.name}」`)
        return
      }
      const projectPath = event.dataTransfer?.getData(PROJECT_DRAG_TYPE) || ''
      const projectDrop = !files.length && isProjectEntry(projectPath) && /^(?:[a-z]:[\\/]|[\\/]{2}|\/)/i.test(projectPath)
      if (!files.length && !projectDrop) return
      const pathFor = window.__DSH_HOST_PATHS__?.pathFor
      if (!projectDrop && typeof pathFor !== 'function') return showError('当前环境拿不到文件的绝对路径，请在桌面版里拖入文件')
      const paths = projectDrop ? [projectPath] : files.map(file => { try { return pathFor(file) || file.path || '' } catch { return '' } }).filter(Boolean)
      if (!paths.length) return showError('没有拿到拖入文件的绝对路径')
      const known = new Set(fileLinksRef.current.map(link => slashPath(link.path).toLowerCase()))
      const fresh = paths.filter(path => !known.has(slashPath(path).toLowerCase()))
      if (!fresh.length) return showNotice('这些文件已经在桌面上了')
      const sessionId = sessionRef.current?.id
      const probed = await Promise.all(fresh.map(async path => {
        try {
          const result = await rpc.call('/api', 'world-vscode-source/probe', { sessionId, path })
          const value = result?.ok ? result.value : null
          return { path: slashPath(value?.path || path), type: value?.type === 'directory' ? 'directory' : 'file',
            name: value?.name || baseNameOf(path) }
        } catch { return { path: slashPath(path), type: 'file', name: baseNameOf(path) } }
      }))
      const links = probed.map(item => ({ id: `file:${newId()}`, path: item.path, name: item.name, type: item.type }))
      const positions = iconPositionsRef.current
      const origin = iconsRef.current?.getBoundingClientRect()
      links.forEach((link, index) => {
        if (depthRef.current) {
          const width = window.innerWidth || 1280, height = window.innerHeight || 800
          const ground = groundOf(width, height)
          const y = ground.clampY(event.clientY), scale = ground.scaleAt(y)
          positions.depth[link.id] = { x: Math.min(Math.max(event.clientX + index * 104, 48 * scale), width - 48 * scale), y }
        } else if (origin) {
          // 图标档位会随窗口缩小降档，落点得按当前实际边长收边，不能写死 96。
          const size = iconSizeOf(iconsRef.current) || 96
          positions.flat[link.id] = {
            x: Math.min(Math.max(event.clientX - origin.left - size / 2 + index * 104, 0), Math.max(0, origin.width - size)),
            y: Math.min(Math.max(event.clientY - origin.top - size / 2, 0), Math.max(0, origin.height - size)),
            vw: origin.width, vh: origin.height,
          }
        }
      })
      saveIconPositions(positions)
      const next = [...fileLinksRef.current, ...links]
      fileLinksRef.current = next
      setFileLinks(next)
      saveFileLinks(next)
      showNotice(`已登记 ${links.length} 个文件（只记录路径，不复制）`)
    }
    const endDrag = () => { depth = 0; setDropActive(false) }
    portal.addEventListener('dragend', endDrag)
    portal.addEventListener('dragenter', onDragEnter)
    portal.addEventListener('dragover', onDragOver)
    portal.addEventListener('dragleave', onDragLeave)
    portal.addEventListener('drop', onDrop)
    return () => {
      controller.abort()
      portal.removeEventListener('dragend', endDrag)
      portal.removeEventListener('dragenter', onDragEnter)
      portal.removeEventListener('dragover', onDragOver)
      portal.removeEventListener('dragleave', onDragLeave)
      portal.removeEventListener('drop', onDrop)
    }
  }, [portal])

  React.useEffect(() => {
    // The host republishes the catalog during active turns. Only a main-view binding
    // change belongs in desktop state; turn activity is rendered by the native conversation.
    let binding = sessionRef.current
    const update = () => {
      const list = sessions?.list?.getSnapshot?.(), main = currentMainSession(list)
      if (main?.id !== binding?.id || main?.cwd !== binding?.cwd) {
        binding = main
        setSession(main)
      }
      if (!vscodeWindowsRef.current.some(w => w.restoreSessionId !== undefined)) return
      setVscodeWindows(wins => {
        let next = wins
        for (const [i,w] of wins.entries()) {
          if (w.restoreSessionId === undefined) continue
          const row = list?.byId?.[w.restoreSessionId] || ((!w.restoreSessionId || list?.phase === 'ready') && main)
          if (!row) continue
          if (next === wins) next = [...wins]
          next[i] = {...w, session:{id:row.id,cwd:row.cwd || ''}, restoreSessionId:undefined}
        }
        return next
      })
    }
    update()
    const unsubscribe = sessions?.list?.subscribe?.(update)
    return () => unsubscribe?.()
  }, [sessions])

  React.useEffect(() => {
    const onKeyDown = event => {
      if (event.key === 'Escape') { setStartOpen(false); setContextMenu(null); setPowerMenu(null) }
    }
    const onPointerDown = event => {
      const dockOwner = event.target.closest?.('.world-dock-host.is-docked')?.closest('.world-vscode-window[data-world-vscode-key]')
      const pluginWindow = event.target.closest?.('.world-plugin-window')
      const externalWindow = event.target.closest?.('.world-external-window')
      const vscodeWindow = event.target.closest?.('.world-vscode-window')
      if (dockOwner) setActiveWindow(`vscode:${dockOwner.dataset.worldVscodeKey}`)
      else if (pluginWindow) setActiveWindow(`plugin:${pluginWindow.dataset.worldPlugin}`)
      else if (externalWindow) setActiveWindow(`ext:${externalWindow.dataset.worldAppId}`)
      else if (event.target.closest?.('.world-lanchat-window')) setActiveWindow('lanchat')
      else if (event.target.closest?.('.world-browser-window')) setActiveWindow('browser')
      else if (event.target.closest?.('.world-terminal-window')) setActiveWindow('terminal')
      else if (vscodeWindow) setActiveWindow(`vscode:${vscodeWindow.dataset.worldVscodeKey}`)
      else if (event.target.closest?.('.world-window-frame')
        || (['normal', 'max'].includes(document.body.dataset.worldWindow) && event.target.closest?.('#root'))) setActiveWindow('dsh')
      if (!event.target.closest?.('.world-start, .world-start-button')) setStartOpen(false)
      if (!event.target.closest?.('.world-power-menu, .world-start-power')) setPowerMenu(null)
      if (!event.target.closest?.('.world-desktop-icon')) setSelected(false)
      if (!event.target.closest?.('.world-context-menu')) setContextMenu(null)
    }
    // Retain the desktop rectangles throughout the resize gesture, including the
    // intermediate 601px desktop viewport on the way back to a wide window.
    const resizedRect = (id, current, clamp) => {
      const saved = phoneDesktopRects.current
      if (!saved.has(id)) saved.set(id, current)
      if (isPhoneViewport()) return current
      const rect = clamp(saved.get(id))
      // vw/vh already track the native window. Don't rerender the desktop (and every
      // file row) just because clamp returned an equivalent rectangle on resize.
      return rect.x === current.x && rect.y === current.y && rect.w === current.w && rect.h === current.h ? current : rect
    }
    const onResize = () => {
      const resizeList = (list, prefix, clamp) => {
        let changed = false
        const next = list.map(win => {
          const rect = resizedRect(`${prefix}:${win.key}`, win.rect, clamp)
          if (rect === win.rect) return win
          changed = true
          return { ...win, rect }
        })
        return changed ? next : list
      }
      setPosition(current => resizedRect('dsh', current, clampRect))
      setVscodeWindows(list => resizeList(list, 'vscode', clampVscodeRect))
      setLanChatRect(current => resizedRect('lanchat', current, clampVscodeRect))
      setBrowserRect(current => resizedRect('browser', current, clampVscodeRect))
      setTerminalRect(current => resizedRect('terminal', current, clampVscodeRect))
      setPluginWindows(list => resizeList(list, 'plugin', clampPluginRect))
    }
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('resize', onResize)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('resize', onResize)
    }
  }, [])

  React.useLayoutEffect(() => {
    // data-world-active-kind 留给 3D 抬高、终端 accent 这类按类别生效的样式；层级由叠放栈决定
    const kind = activeWindow.startsWith('vscode:') ? 'vscode'
      : activeWindow.startsWith('plugin:') ? 'plugin'
        : activeWindow.startsWith('ext:') ? 'external' : activeWindow
    document.body.dataset.worldActiveWindow = activeWindow
    document.body.dataset.worldActiveKind = kind
    document.body.dataset.worldActiveId = activeWindow
    return () => {
      if (document.body.dataset.worldActiveWindow === activeWindow) {
        delete document.body.dataset.worldActiveWindow
        delete document.body.dataset.worldActiveKind
        delete document.body.dataset.worldActiveId
      }
    }
  }, [activeWindow])

  React.useEffect(() => {
    const tagDialogs = () => {
      if (control.getSnapshot().owner === 'assistant' && assistantPanelInteractionRef.current) return
      const id = activeWindowRef.current
      const vscode = id.startsWith('vscode:'), key = id.slice(7)
      if (vscode ? !document.querySelector(`[data-world-vscode-key="${CSS.escape(key)}"][data-world-directory-flow]`) : !id.startsWith('plugin:')) return
      const win = (vscode ? vscodeWindowsRef : pluginWindowsRef).current.find(item => item.key === key)
      if (!win) return
      for (const node of document.body.children) {
        if (!(node instanceof Element) || node.id === 'root' || node.dataset.worldPortal
          || node.dataset.windowsMenu !== undefined || node.dataset.worldDialog) continue
        if (!node.matches(DIALOG_ROLES) && !node.querySelector(DIALOG_ROLES)) continue
        if (vscode) node.dataset.worldVscodeDialog = key
        node.dataset.worldDialog = key
        node.dataset.worldPortal = 'dsh-world'
        dialogVars(node, win.rect)
      }
    }
    let scheduled = false
    const onChange = () => {
      tagDialogs()
      if (scheduled) return
      scheduled = true
      window.requestAnimationFrame(() => { scheduled = false; tagDialogs() })
    }
    const observer = new MutationObserver(onChange)
    observer.observe(document.body, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [])

  React.useEffect(() => {
    for (const node of document.body.querySelectorAll('[data-world-dialog]')) {
      if (node.dataset.worldAssistantDialog === 'true') continue
      const win = (node.dataset.worldVscodeDialog ? vscodeWindows : pluginWindows).find(item => item.key === node.dataset.worldDialog)
      if (win) dialogVars(node, win.rect)
      else {
        delete node.dataset.worldVscodeDialog
        delete node.dataset.worldDialog
        delete node.dataset.worldPortal
        for (const name of ['x', 'y', 'w', 'h']) node.style.removeProperty(`--world-dialog-${name}`)
      }
    }
  }, [pluginWindows, vscodeWindows])

  const openWindow = () => {
    setPhoneRecent(false)
    if (state === 'closed') { lastOpenState.current = 'normal'; setState('normal') }
    else if (state === 'min') setState(lastOpenState.current)
    setActiveWindow('dsh')
    setStartOpen(false)
  }
  const minimize = () => {
    if (state === 'normal' || state === 'max') {
      lastOpenState.current = state
      setState('min')
      dropVirtualWindows('dsh', { keepPinned: true })
    }
  }
  const toggleMaximize = () => {
    if (state === 'normal') { lastOpenState.current = 'max'; setState('max') }
    else if (state === 'max') { lastOpenState.current = 'normal'; setState('normal') }
  }
  const closeWindow = () => {
    lastOpenState.current = 'normal'
    setState('closed')
    setStartOpen(false)
    dropVirtualWindows('dsh')
  }

  const focusPlugin = key => setActiveWindow(`plugin:${key}`)
  const openPlugin = (key, conversationSessionId, conversationFolder) => {
    setStartOpen(false)
    setPluginWindows(list => {
      const found = list.find(win => win.key === key)
      if (found) return list.map(win => win.key === key
        ? { ...win, state: win.state === 'min' ? (win.lastOpen || 'normal') : win.state,
          ...(conversationSessionId ? { viewedSessionId: conversationSessionId, conversationFolder } : {}) } : win)
      return [...list, { key, conversationSessionId, conversationFolder, state: 'normal', lastOpen: 'normal', rect: readPluginRect(key, list.length) }]
    })
    focusPlugin(key)
  }
  const minimizePlugin = key => {
    setPluginWindows(list => list.map(win => win.key === key
      ? { ...win, lastOpen: win.state === 'max' ? 'max' : 'normal', state: 'min' } : win))
    dropVirtualWindows(`plugin:${key}`, { keepPinned: true })
  }
  const toggleMaximizePlugin = key => setPluginWindows(list => list.map(win => {
    if (win.key !== key) return win
    if (win.state === 'max') return { ...win, state: 'normal', lastOpen: 'normal' }
    return { ...win, state: 'max', lastOpen: 'max' }
  }))
  const closePlugin = key => {
    setPluginWindows(list => list.filter(win => win.key !== key))
    dropVirtualWindows(`plugin:${key}`)
  }
  const restoreWindow = id => {
    setPhoneRecent(false)
    setStartOpen(false)
    if (id === 'dsh') return openWindow()
    if (id.startsWith('vscode:')) {
      const key = id.slice('vscode:'.length)
      // 点任务栏还原：回到最小化前的那一层（最大化过的窗还原后仍是最大化）
      setVscodeWindows(list => list.map(win => win.key === key && win.state === 'min'
        ? { ...win, state: win.lastOpen === 'max' ? 'max' : 'normal' } : win))
      setActiveWindow(id)
      return
    }
    if (id === 'lanchat') return openLanChat()
    if (id === 'browser') return openBrowser()
    if (id === 'terminal') return openTerminal()
    if (id.startsWith('ext:')) return openExternalApp(id.slice(4))
    if (id.startsWith('plugin:')) openPlugin(id.slice(7))
  }

  /**
   * 点任务栏按钮（Windows 的手感）：窗口已经在前台就收回任务栏，否则叫回来。
   * 助手派的 `focus_window` 仍走 restoreWindow —— 那里「把窗口拿到前台」是字面意思，
   * 不该因为目标已经在前面就把它最小化。
   */
  const taskbarToggle = id => {
    const minimized = (() => {
      if (id === 'dsh') return state === 'min' || state === 'closed'
      if (id.startsWith('vscode:')) return vscodeWindowsRef.current.find(win => win.key === id.slice(7))?.state === 'min'
      if (id === 'lanchat') return lanChatState === 'min'
      if (id === 'browser') return browserState === 'min'
      if (id === 'terminal') return terminalState === 'min'
      if (id.startsWith('plugin:')) return pluginWindowsRef.current.find(win => win.key === id.slice(7))?.state === 'min'
      if (id.startsWith('ext:')) return externalWindowsRef.current.find(win => win.id === id.slice(4))?.state === 'min'
      return false
    })()
    if (!minimized && activeWindowRef.current === id) {
      if (id === 'dsh') return minimize()
      if (id.startsWith('vscode:')) return minimizeVscode(id.slice(7))
      if (id === 'lanchat') return minimizeLanChat()
      if (id === 'browser') return minimizeBrowser()
      if (id === 'terminal') return minimizeTerminal()
      if (id.startsWith('plugin:')) return minimizePlugin(id.slice(7))
      if (id.startsWith('ext:')) return minimizeExternalApp(id.slice(4))
    }
    restoreWindow(id)
  }

  /** 开始菜单 / 桌面上的「设置」：先把 DSH 窗口立起来，再打开原生设置面板。
   * 面板是 body 级浮层，world 的 CSS 按 DSH 窗口矩形给它定位；窗口关着或最小化时
   * 它被 `visibility:hidden` 藏住，所以必须先把窗口还原，否则点了像没反应。 */
  const openSettingsPanel = () => {
    setContextMenu(null)
    openWindow()
    const opened = typeof openSettings === 'function' ? openSettings() : false
    if (!opened) showError('没能打开设置：当前宿主没有暴露原生设置面板。')
  }

  /** 插件管理页声明了自己的子槽位，搬不进虚拟窗口，所以和设置一样：立起 DSH 窗口再切面板。 */
  const openHostPage = id => {
    setContextMenu(null)
    openWindow()
    const opened = typeof openPanel === 'function' ? openPanel(id) : false
    const page = HOST_PANELS.find(item => item.id === id)
    if (!opened) showError(`没能打开${page?.label || id}页：当前宿主没有这个面板。`)
  }

  const beginPluginDrag = key => event => {
    if (isPhoneViewport()) return
    if (event.target.closest('button')) return
    const win = pluginWindowsRef.current.find(item => item.key === key)
    // 最大化也能拖：拖起来先还原（和主窗口、VSCode 一致），别让整条标题栏成为死区
    if (!win || (win.state !== 'normal' && win.state !== 'max')) return
    phoneDesktopRects.current.delete(`plugin:${key}`)
    focusPlugin(key)
    pluginDragRef.current = {
      kind: 'move', key, pointerId: event.pointerId,
      x: event.clientX, y: event.clientY, rect: win.rect, maxed: win.state === 'max',
    }
    event.currentTarget.setPointerCapture?.(event.pointerId)
    event.preventDefault()
  }
  const beginPluginResize = key => edge => event => {
    phoneDesktopRects.current.delete(`plugin:${key}`)
    event.stopPropagation()
    event.preventDefault()
    const win = pluginWindowsRef.current.find(item => item.key === key)
    if (!win || win.state !== 'normal') return
    focusPlugin(key)
    pluginDragRef.current = {
      kind: 'resize', edge, key, pointerId: event.pointerId,
      x: event.clientX, y: event.clientY, rect: win.rect,
    }
    event.currentTarget.setPointerCapture?.(event.pointerId)
  }
  const movePluginDrag = event => {
    const drag = pluginDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    updateSnapPreview(event, drag, clampPluginRect)
    restoreMaxForDrag(event, drag, clampPluginRect, rect => {
      setPluginWindows(list => list.map(win => win.key === drag.key ? { ...win, state: 'normal', rect } : win))
    })
    const dx = (event.clientX - drag.x) / (window.innerWidth || 1) * 100
    const dy = (event.clientY - drag.y) / (window.innerHeight || 1) * 100
    const next = { ...drag.rect }
    if (drag.kind === 'move') { next.x += dx; next.y += dy }
    else {
      if (drag.edge.includes('w')) { next.x += dx; next.w -= dx }
      if (drag.edge.includes('e')) next.w += dx
      if (drag.edge.includes('n')) { next.y += dy; next.h -= dy }
      if (drag.edge.includes('s')) next.h += dy
    }
    const rect = clampPluginRect(next)
    drag.next = rect
    previewWindowDrag(event, drag, rect => setPluginWindows(list => list.map(win => win.key === drag.key ? { ...win, rect } : win)))
  }
  const endPluginDrag = event => {
    const drag = pluginDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    finishWindowDrag(drag)
    // 松手（无论落在哪儿）先把预览撤掉，再按落点决定怎么吸
    hideSnapPreview()
    pluginDragRef.current = null
    // 甩到顶边：把矩形退回拖动前再最大化，还原时才不会贴在标题栏下面
    if (drag.kind === 'move' && dragTraveled(event, drag) && droppedOnTopEdge(event)) {
      setPluginWindows(list => list.map(win => win.key === drag.key
        ? { ...win, rect: drag.rect, state: 'max', lastOpen: 'max' } : win))
      return
    }
    if (applySideSnap(event, drag, clampPluginRect, next => {
      setPluginWindows(list => list.map(win => win.key === drag.key ? { ...win, rect: next, state: 'normal' } : win))
      savePluginRect(drag.key, next)
    })) return
    if (drag.next) savePluginRect(drag.key, drag.next)
  }

  const installApp = id => setInstalledApps(current => {
    const next = new Set(current)
    next.add(id)
    saveInstalledApps(next)
    return next
  })
  const uninstallApp = id => setInstalledApps(current => {
    const next = new Set(current)
    next.delete(id)
    saveInstalledApps(next)
    return next
  })
  const installVscode = () => installApp('vscode')

  /**
   * 新窗口斜向错开：每列露出 60px，正好盖过 48px 活动栏，后面的窗口看得出是完整的一列图标；
   * 每满 3 列换一行，第 4 个窗口不会又叠回第一个身上。
   */
  const nextVscodeRect = index => {
    const base = readVscodeRect()
    const width = window.innerWidth || 1
    const height = window.innerHeight || 1
    return clampVscodeRect({
      ...base,
      x: base.x + (index % 3) * 60 / width * 100,
      y: base.y + Math.floor(index / 3) * 26 / height * 100,
    })
  }

  /** 目录窗口按目录复用；默认启动也可查找唯一的空白窗口。 */
  const focusVscodeFolder = (folder, excludeKey, allowEmpty = false, sessionId) => {
    const key = vscodeFolderKey(folder)
    if (!key && !allowEmpty) return ''
    const existing = vscodeWindowsRef.current.find(win => !win.collectionId && win.key !== excludeKey && (!sessionId || win.session?.id === sessionId) && vscodeFolderKey(win.rootPath) === key)
    if (!existing) return ''
    setVscodeWindows(list => list.map(win => win.key === existing.key && win.state === 'min'
      ? { ...win, state: win.lastOpen === 'max' ? 'max' : 'normal' } : win))
    setActiveWindow(`vscode:${existing.key}`)
    return existing.key
  }

  const openVscode = (rootPath, owner = session, matchSession = false) => {
    setStartOpen(false)
    // 从事件处理直接调用时第一个参数是事件对象，只认字符串。
    // 默认打开最近目录；该目录已打开时，打开或还原唯一的空白窗口。
    // 显式指定目录则始终激活唯一的目录窗口。
    const folder = typeof rootPath === 'string' ? rootPath : ''
    if (folder) {
      const focused = focusVscodeFolder(folder, undefined, false, matchSession ? owner?.id : undefined)
      if (focused) return `vscode:${focused}`
    }
    const recent = folder || lastOpenedFolder() || owner?.cwd || ''
    const root = !folder && vscodeWindowsRef.current.some(win => !win.collectionId && vscodeFolderKey(win.rootPath) === vscodeFolderKey(recent)) ? '' : recent
    if (!root) {
      const focused = focusVscodeFolder('', undefined, true)
      if (focused) return `vscode:${focused}`
    }
    const key = `win${++nextVscodeKey.current}`
    const created = {
      key,
      session: owner,
      rootPath: root,
      rect: nextVscodeRect(vscodeWindowsRef.current.length),
      state: 'normal',
    }
    // Reserve the folder before React renders so two launch requests in one turn cannot duplicate it.
    vscodeWindowsRef.current = [...vscodeWindowsRef.current, created]
    setVscodeWindows(list => [...list, created])
    setActiveWindow(`vscode:${key}`)
    return `vscode:${key}`
  }

  /** Open a real file in a VSCode window rooted at its folder, reusing that folder's window. */
  const openVscodeFile = (filePath, options) => {
    if (!installedApps.has('vscode')) { showError('先从开始菜单安装 VSCode'); return }
    setStartOpen(false)
    const dir = dirNameOf(filePath)
    const owner = options?.owner || sessionRef.current
    const root = options?.root || dir || owner?.cwd || ''
    // 显式要新窗口时不复用同目录窗口：设计组可以在旁边单独放一个窗口。
    const focused = options?.newWindow ? '' : focusVscodeFolder(root)
    if (focused) {
      setVscodeWindows(list => list.map(win => win.key === focused
        ? { ...win, openRequest: { path: filePath, nonce: (win.openRequest?.nonce || 0) + 1 } } : win))
      return `vscode:${focused}`
    }
    const key = `win${++nextVscodeKey.current}`
    const created = {
      key, session: owner, rootPath: root, openRequest: { path: filePath, position: options?.position, nonce: 1 },
      rect: nextVscodeRect(vscodeWindowsRef.current.length), state: 'normal',
    }
    vscodeWindowsRef.current = [...vscodeWindowsRef.current, created]
    setVscodeWindows(list => [...list, created])
    setActiveWindow(`vscode:${key}`)
    return `vscode:${key}`
  }

  const openVscodeCollection = holder => {
    if (!installedApps.has('vscode')) { showError('先从开始菜单安装 VSCode'); return }
    setStartOpen(false)
    setContextMenu(null)
    const entries = holder.items.map(id => fileLinksRef.current.find(link => link.id === id)).filter(Boolean)
    if (!entries.length) { showNotice('收纳盒里还没有文件或文件夹'); return }
    const existing = vscodeWindowsRef.current.find(win => win.collectionId === holder.id)
    if (existing) {
      setVscodeWindows(list => list.map(win => win.key === existing.key && win.state === 'min'
        ? { ...win, state: win.lastOpen === 'max' ? 'max' : 'normal' } : win))
      setActiveWindow(`vscode:${existing.key}`)
      return
    }
    const key = `win${++nextVscodeKey.current}`
    setVscodeWindows(list => [...list, {
      key, session: sessionRef.current, collectionId: holder.id, rootPath: '',
      rect: nextVscodeRect(list.length), state: 'normal',
    }])
    setActiveWindow(`vscode:${key}`)
  }

  /** 最小化：记住最小化前是不是最大化，任务栏还原时回到那一层。 */
  const minimizeVscode = key => {
    setVscodeWindows(list => list.map(win => win.key === key
      ? { ...win, state: 'min', lastOpen: win.state === 'max' ? 'max' : 'normal' } : win))
    dropVirtualWindows(`vscode:${key}`, { keepPinned: true })
  }

  const toggleMaximizeVscode = key => setVscodeWindows(list => list.map(win => win.key === key
    ? { ...win, state: win.state === 'max' ? 'normal' : 'max' } : win))

  const closeVscode = async key => {
    if (vscodeDirtyRef.current.has(key)) {
      const ok = await worldConfirm({
        title: '关闭 VSCode 窗口',
        message: '这个窗口里还有未保存的修改，关闭后就没了。',
        confirmLabel: '仍然关闭',
        danger: true,
      })
      if (!ok) return
    }
    const remaining = vscodeWindowsRef.current.filter(win => win.key !== key)
    vscodeWindowsRef.current = remaining
    setVscodeWindows(remaining)
    vscodeFileSessions.current.delete(key)
    setVscodeDirty(current => {
      if (!current.has(key)) return current
      const next = new Set(current)
      next.delete(key)
      return next
    })
    dropVirtualWindows(`vscode:${key}`)
  }

  const uninstallVscode = async () => {
    if (vscodeDirtyRef.current.size) {
      const ok = await worldConfirm({
        title: '卸载 VSCode',
        message: `有 ${vscodeDirtyRef.current.size} 个窗口还有未保存的修改。卸载会关掉所有 VSCode 窗口并放弃这些修改。`,
        confirmLabel: '卸载',
        danger: true,
      })
      if (!ok) return
    }
    uninstallApp('vscode')
    const closingIds = vscodeWindowsRef.current.map(win => `vscode:${win.key}`)
    vscodeWindowsRef.current = []
    vscodeFileSessions.current.clear()
    setVscodeWindows([])
    setVscodeDirty(new Set())
    dropVirtualWindows(closingIds)
  }

  const setVscodeFileSession = React.useCallback((key, fileSession) => {
    // Persist the tab list without touching React state; `flush` re-reads this map.
    vscodeFileSessions.current.set(key, fileSession)
    scheduleDesktopSession()
  }, [scheduleDesktopSession])

  const updateVscodeRoot = (key, rootPath, append = false) => {
    if (!append && focusVscodeFolder(rootPath, key)) return
    const update = list => list.map(win => {
      if (win.key !== key) return win
      if (!append || !win.rootPath) return { ...win, rootPath, extraRoots: undefined }
      const roots = win.extraRoots || []
      if ([win.rootPath, ...roots].some(path => vscodeFolderKey(path) === vscodeFolderKey(rootPath))) return win
      return { ...win, extraRoots: [...roots, rootPath] }
    })
    vscodeWindowsRef.current = update(vscodeWindowsRef.current)
    setVscodeWindows(update)
  }

  const setVscodeWindowDirty = (key, dirty) => setVscodeDirty(current => {
    if (current.has(key) === dirty) return current
    const next = new Set(current)
    if (dirty) next.add(key)
    else next.delete(key)
    return next
  })

  // 内置局域网聊天：安装状态与 VSCode 共用同一份应用目录
  const installLanChat = () => installApp('lanchat')
  const uninstallLanChat = () => {
    uninstallApp('lanchat')
    setLanChatOpen(false)
    setLanChatState('normal')
    dropVirtualWindows('lanchat')
  }
  const openLanChat = () => {
    setStartOpen(false)
    setLanChatOpen(true)
    setLanChatState(current => current === 'min' ? lastLanChatOpenState.current : current)
    setActiveWindow('lanchat')
  }
  const closeLanChat = () => {
    setLanChatOpen(false)
    setLanChatState('normal')
    dropVirtualWindows('lanchat')
  }
  const minimizeLanChat = () => {
    if (lanChatState === 'normal' || lanChatState === 'max') {
      lastLanChatOpenState.current = lanChatState
      setLanChatState('min')
      dropVirtualWindows('lanchat', { keepPinned: true })
    }
  }
  const toggleMaximizeLanChat = () => setLanChatState(current => current === 'max' ? 'normal' : 'max')

  // 内置浏览器：P1 单窗口多标签，状态机与局域网聊天同构；标签状态在 BrowserWindow 内部，不进 desktopState
  const installBrowser = () => installApp('browser')
  const uninstallBrowser = () => {
    uninstallApp('browser')
    closeBrowser()
  }
  const openBrowser = () => {
    browserSession.open = true
    setStartOpen(false)
    setBrowserOpen(true)
    setBrowserState(current => current === 'min' ? lastBrowserOpenState.current : current)
    setActiveWindow('browser')
  }
  const resetBrowser = () => {
    browserSession.store = createTabStore(); browserSession.generation++; browserSession.open = false
    setBrowserOpen(false)
    setBrowserState('normal')
    setBrowserLaunch(null)
    dropVirtualWindows('browser')
  }
  const closeBrowser = runViews?.closeWindow || resetBrowser
  runViewHost.current = {
    get store() { return browserSession.store }, get isOpen() { return browserSession.open },
    available: installedApps.has('browser'), origin: window.location.origin,
    open: openBrowser, close: resetBrowser, notice: showNotice,
    rpc,
  }
  const minimizeBrowser = () => {
    if (browserState === 'normal' || browserState === 'max') {
      lastBrowserOpenState.current = browserState
      setBrowserState('min')
      dropVirtualWindows('browser', { keepPinned: true })
    }
  }
  const toggleMaximizeBrowser = () => setBrowserState(current => current === 'max' ? 'normal' : 'max')

  // 内置终端：窗口状态机与浏览器/聊天同构，命令由宿主端的 world-terminal 服务执行
  const installTerminal = () => installApp('terminal')
  const uninstallTerminal = () => {
    uninstallApp('terminal')
    setTerminalOpen(false)
    setTerminalState('normal')
    dropVirtualWindows('terminal')
  }
  const openTerminal = () => {
    setStartOpen(false)
    setTerminalOpen(true)
    setTerminalState(current => current === 'min' ? lastTerminalOpenState.current : current)
    setActiveWindow('terminal')
  }
  const closeTerminal = () => {
    setTerminalOpen(false)
    setTerminalState('normal')
    dropVirtualWindows('terminal')
  }
  const minimizeTerminal = () => {
    if (terminalState === 'normal' || terminalState === 'max') {
      lastTerminalOpenState.current = terminalState
      setTerminalState('min')
      dropVirtualWindows('terminal', { keepPinned: true })
    }
  }
  const toggleMaximizeTerminal = () => setTerminalState(current => current === 'max' ? 'normal' : 'max')
  const beginTerminalDrag = event => {
    if (isPhoneViewport()) return
    if (event.target.closest('button') || (terminalState !== 'normal' && terminalState !== 'max')) return
    phoneDesktopRects.current.delete('terminal')
    setActiveWindow('terminal')
    terminalDragRef.current = {
      kind: 'move', pointerId: event.pointerId, x: event.clientX, y: event.clientY,
      rect: terminalRect, maxed: terminalState === 'max',
    }
    event.currentTarget.setPointerCapture?.(event.pointerId)
    event.preventDefault()
  }
  const beginTerminalResize = edge => event => {
    phoneDesktopRects.current.delete('terminal')
    event.stopPropagation()
    event.preventDefault()
    if (terminalState !== 'normal') return
    setActiveWindow('terminal')
    terminalDragRef.current = { kind: 'resize', edge, pointerId: event.pointerId, x: event.clientX, y: event.clientY, rect: terminalRect }
    event.currentTarget.setPointerCapture?.(event.pointerId)
  }
  const moveTerminal = event => {
    const drag = terminalDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    updateSnapPreview(event, drag, clampVscodeRect)
    restoreMaxForDrag(event, drag, clampVscodeRect, rect => { setTerminalRect(rect); setTerminalState('normal') })
    const dx = (event.clientX - drag.x) / (window.innerWidth || 1) * 100
    const dy = (event.clientY - drag.y) / (window.innerHeight || 1) * 100
    const next = { ...drag.rect }
    if (drag.kind === 'move') { next.x += dx; next.y += dy }
    else {
      if (drag.edge.includes('w')) { next.x += dx; next.w -= dx }
      if (drag.edge.includes('e')) next.w += dx
      if (drag.edge.includes('n')) { next.y += dy; next.h -= dy }
      if (drag.edge.includes('s')) next.h += dy
    }
    terminalDragRef.current.next = clampVscodeRect(next)
    previewWindowDrag(event, drag, setTerminalRect)
  }
  const endTerminalDrag = event => {
    const drag = terminalDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    finishWindowDrag(drag)
    // 松手（无论落在哪儿）先把预览撤掉，再按落点决定怎么吸
    hideSnapPreview()
    terminalDragRef.current = null
    if (drag.kind === 'move' && dragTraveled(event, drag) && droppedOnTopEdge(event)) {
      setTerminalRect(drag.rect)
      toggleMaximizeTerminal()
      return
    }
    if (applySideSnap(event, drag, clampVscodeRect, next => {
      setTerminalRect(next)
      saveRect(TERMINAL_STORAGE_KEY, next)
    })) return
    saveRect(TERMINAL_STORAGE_KEY, drag.next || terminalRect)
  }
  const beginBrowserDrag = event => {
    if (isPhoneViewport()) return
    if (event.target.closest('button') || (browserState !== 'normal' && browserState !== 'max')) return
    phoneDesktopRects.current.delete('browser')
    setActiveWindow('browser')
    browserDragRef.current = {
      kind: 'move', pointerId: event.pointerId, x: event.clientX, y: event.clientY,
      rect: browserRect, maxed: browserState === 'max',
    }
    event.currentTarget.setPointerCapture?.(event.pointerId)
    event.preventDefault()
  }
  const beginBrowserResize = edge => event => {
    phoneDesktopRects.current.delete('browser')
    event.stopPropagation()
    event.preventDefault()
    if (browserState !== 'normal') return
    setActiveWindow('browser')
    browserDragRef.current = { kind: 'resize', edge, pointerId: event.pointerId, x: event.clientX, y: event.clientY, rect: browserRect }
    event.currentTarget.setPointerCapture?.(event.pointerId)
  }
  const moveBrowser = event => {
    const drag = browserDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    updateSnapPreview(event, drag, clampVscodeRect)
    restoreMaxForDrag(event, drag, clampVscodeRect, rect => { setBrowserRect(rect); setBrowserState('normal') })
    const dx = (event.clientX - drag.x) / (window.innerWidth || 1) * 100
    const dy = (event.clientY - drag.y) / (window.innerHeight || 1) * 100
    const next = { ...drag.rect }
    if (drag.kind === 'move') { next.x += dx; next.y += dy }
    else {
      if (drag.edge.includes('w')) { next.x += dx; next.w -= dx }
      if (drag.edge.includes('e')) next.w += dx
      if (drag.edge.includes('n')) { next.y += dy; next.h -= dy }
      if (drag.edge.includes('s')) next.h += dy
    }
    browserDragRef.current.next = clampVscodeRect(next)
    previewWindowDrag(event, drag, setBrowserRect)
  }
  const endBrowserDrag = event => {
    const drag = browserDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    finishWindowDrag(drag)
    // 松手（无论落在哪儿）先把预览撤掉，再按落点决定怎么吸
    hideSnapPreview()
    browserDragRef.current = null
    if (drag.kind === 'move' && dragTraveled(event, drag) && droppedOnTopEdge(event)) {
      setBrowserRect(drag.rect)
      toggleMaximizeBrowser()
      return
    }
    if (applySideSnap(event, drag, clampVscodeRect, next => {
      setBrowserRect(next)
      saveRect(BROWSER_STORAGE_KEY, next)
    })) return
    saveRect(BROWSER_STORAGE_KEY, drag.next || browserRect)
  }

  const captureVscodeDrag = (event, drag) => {
    const node = event.currentTarget
    const interrupt = () => {
      if (appDragRef.current !== drag) return
      appDragRef.current = null
      finishWindowDrag(drag); hideSnapPreview()
      if (drag.next) saveRect(VSCODE_STORAGE_KEY, drag.next)
      if (node.hasPointerCapture?.(drag.pointerId)) node.releasePointerCapture(drag.pointerId)
    }
    drag.unwatch = watchWindowDrag(node, drag.pointerId, interrupt)
    appDragRef.current = drag
    node.setPointerCapture?.(drag.pointerId)
  }
  const beginVscodeDrag = key => event => {
    if (event.button !== 0 || appDragRef.current || isPhoneViewport()) return
    if (event.target.closest('button')) return
    const win = vscodeWindowsRef.current.find(item => item.key === key)
    // 最大化也能拖：拖起来先还原成原来大小再跟手（Windows 的手感），否则整条标题栏是死区
    if (!win || (win.state !== 'normal' && win.state !== 'max')) return
    phoneDesktopRects.current.delete(`vscode:${key}`)
    setActiveWindow(`vscode:${key}`)
    captureVscodeDrag(event, {
      key, kind: 'move', pointerId: event.pointerId, x: event.clientX, y: event.clientY,
      rect: win.rect, maxed: win.state === 'max',
    })
    event.preventDefault()
  }
  const beginVscodeResize = key => edge => event => {
    if (event.button !== 0 || appDragRef.current) return
    phoneDesktopRects.current.delete(`vscode:${key}`)
    event.stopPropagation()
    event.preventDefault()
    const win = vscodeWindowsRef.current.find(item => item.key === key)
    if (!win || win.state !== 'normal') return
    setActiveWindow(`vscode:${key}`)
    captureVscodeDrag(event, { key, kind: 'resize', edge, pointerId: event.pointerId, x: event.clientX, y: event.clientY, rect: win.rect })
  }
  const moveVscode = event => {
    const drag = appDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    updateSnapPreview(event, drag, clampVscodeRect)
    // 最大化状态下开始拖：先还原成原来大小并落到光标下面，再跟着走
    if (drag.maxed && dragTraveled(event, drag)) {
      drag.maxed = false
      drag.rect = clampVscodeRect(restoreUnderPointer(drag.rect, event))
      drag.x = event.clientX
      drag.y = event.clientY
      setVscodeWindows(list => list.map(win => win.key === drag.key ? { ...win, state: 'normal', rect: drag.rect } : win))
    }
    const dx = (event.clientX - drag.x) / (window.innerWidth || 1) * 100
    const dy = (event.clientY - drag.y) / (window.innerHeight || 1) * 100
    const next = { ...drag.rect }
    if (drag.kind === 'move') { next.x += dx; next.y += dy }
    else {
      if (drag.edge.includes('w')) { next.x += dx; next.w -= dx }
      if (drag.edge.includes('e')) next.w += dx
      if (drag.edge.includes('n')) { next.y += dy; next.h -= dy }
      if (drag.edge.includes('s')) next.h += dy
    }
    drag.next = clampVscodeRect(next)
    previewWindowDrag(event, drag, rect => setVscodeWindows(list => list.map(win => win.key === drag.key ? { ...win, rect } : win)))
  }
  const endVscodeDrag = event => {
    const drag = appDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    finishWindowDrag(drag)
    // 松手（无论落在哪儿）先把预览撤掉，再按落点决定怎么吸
    hideSnapPreview()
    appDragRef.current = null
    if (drag.kind === 'move' && dragTraveled(event, drag) && droppedOnTopEdge(event)) {
      setVscodeWindows(list => list.map(win => win.key === drag.key
        ? { ...win, rect: drag.rect, state: 'max' } : win))
      return
    }
    if (applySideSnap(event, drag, clampVscodeRect, next => {
      setVscodeWindows(list => list.map(win => win.key === drag.key ? { ...win, rect: next, state: 'normal' } : win))
      saveRect(VSCODE_STORAGE_KEY, next)
    })) return
    if (drag.next) saveRect(VSCODE_STORAGE_KEY, drag.next)
  }

  const beginLanChatDrag = event => {
    if (isPhoneViewport()) return
    if (event.target.closest('button') || (lanChatState !== 'normal' && lanChatState !== 'max')) return
    phoneDesktopRects.current.delete('lanchat')
    setActiveWindow('lanchat')
    lanChatDragRef.current = {
      kind: 'move', pointerId: event.pointerId, x: event.clientX, y: event.clientY,
      rect: lanChatRect, maxed: lanChatState === 'max',
    }
    event.currentTarget.setPointerCapture?.(event.pointerId)
    event.preventDefault()
  }
  const beginLanChatResize = edge => event => {
    phoneDesktopRects.current.delete('lanchat')
    event.stopPropagation()
    event.preventDefault()
    if (lanChatState !== 'normal') return
    setActiveWindow('lanchat')
    lanChatDragRef.current = { kind: 'resize', edge, pointerId: event.pointerId, x: event.clientX, y: event.clientY, rect: lanChatRect }
    event.currentTarget.setPointerCapture?.(event.pointerId)
  }
  const moveLanChat = event => {
    const drag = lanChatDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    updateSnapPreview(event, drag, clampVscodeRect)
    restoreMaxForDrag(event, drag, clampVscodeRect, rect => { setLanChatRect(rect); setLanChatState('normal') })
    const dx = (event.clientX - drag.x) / (window.innerWidth || 1) * 100
    const dy = (event.clientY - drag.y) / (window.innerHeight || 1) * 100
    const next = { ...drag.rect }
    if (drag.kind === 'move') { next.x += dx; next.y += dy }
    else {
      if (drag.edge.includes('w')) { next.x += dx; next.w -= dx }
      if (drag.edge.includes('e')) next.w += dx
      if (drag.edge.includes('n')) { next.y += dy; next.h -= dy }
      if (drag.edge.includes('s')) next.h += dy
    }
    lanChatDragRef.current.next = clampVscodeRect(next)
    previewWindowDrag(event, drag, setLanChatRect)
  }
  const endLanChatDrag = event => {
    const drag = lanChatDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    finishWindowDrag(drag)
    // 松手（无论落在哪儿）先把预览撤掉，再按落点决定怎么吸
    hideSnapPreview()
    lanChatDragRef.current = null
    if (drag.kind === 'move' && dragTraveled(event, drag) && droppedOnTopEdge(event)) {
      setLanChatRect(drag.rect)
      toggleMaximizeLanChat()
      return
    }
    if (applySideSnap(event, drag, clampVscodeRect, next => {
      setLanChatRect(next)
      saveRect(LANCHAT_STORAGE_KEY, next)
    })) return
    saveRect(LANCHAT_STORAGE_KEY, drag.next || lanChatRect)
  }

  // 外部 .worldapp 应用：安装后的窗口状态机
  const uninstallExternalApp = id => {
    const next = externalAppsRef.current.filter(item => item.id !== id)
    externalAppsRef.current = next
    saveExternalApps(next)
    setExternalApps(next)
    setExternalWindows(list => list.filter(win => win.id !== id))
    removeExternalRect(id)
    dropVirtualWindows(`ext:${id}`)
    showNotice('已卸载应用')
  }
  const openExternalApp = id => {
    const app = externalAppsRef.current.find(item => item.id === id)
    if (!app) return
    setStartOpen(false)
    setExternalWindows(list => {
      const found = list.find(win => win.id === id)
      if (found) return list.map(win => win.id === id
        ? { ...win, state: win.state === 'min' ? (win.lastOpen || 'normal') : win.state } : win)
      return [...list, { id, state: 'normal', rect: readExternalRect(id, list.length, app.size) }]
    })
    setActiveWindow(`ext:${id}`)
  }

  /** 退出沉浸：先撤 CSS，再把窗口状态还原到进沉浸前的那一档。 */
  const exitImmersive = () => {
    const restore = immersiveRestoreRef.current
    immersiveRestoreRef.current = null
    setImmersive(null)
    try { restore?.() } catch { /* 窗口可能已经被用户关掉，还原失败不影响退出 */ }
  }

  const enterImmersive = (target, restore) => {
    immersiveRestoreRef.current = restore
    setImmersive({ target })
  }

  /**
   * 消费快捷方式的启动意图：打开应用、强制最大化、进入 world 沉浸模式。
   * 不碰 DSH 原生窗口，只把 world 自己的任务栏 / 窗口标题栏收起来，铺满 DSH 内容区。
   */
  const applyLaunchIntent = intent => {
    if (!intent || typeof intent.app !== 'string' || !intent.app) return
    if (immersiveRef.current) exitImmersive()
    const app = intent.app
    debug.add(debug.trace(), '快捷方式', appName(app), '收到启动请求')
    const arg = typeof intent.arg === 'string' ? intent.arg : ''
    const argKind = typeof intent.argKind === 'string' ? intent.argKind : 'folder'

    if (app === 'dsh') {
      const previous = state
      openWindow()
      setState('max')
      enterImmersive('dsh', () => setState(current => current === 'closed' ? current : (previous === 'min' || previous === 'closed') ? 'normal' : previous))
      return
    }

    if (app === 'vscode') {
      if (!installedAppsRef.current.has('vscode')) { showError('VSCode 还没有安装'); return }
      const id = argKind === 'file' && arg ? openVscodeFile(arg) : openVscode(arg || undefined)
      const key = typeof id === 'string' && id.startsWith('vscode:') ? id.slice('vscode:'.length) : ''
      if (!key) return
      const previous = vscodeWindowsRef.current.find(win => win.key === key)?.state || 'normal'
      setVscodeWindows(list => list.map(win => win.key === key ? { ...win, state: 'max', lastOpen: 'max' } : win))
      setActiveWindow(`vscode:${key}`)
      enterImmersive(`vscode:${key}`, () => setVscodeWindows(list => list.map(win => win.key === key
        ? { ...win, state: previous === 'min' ? 'normal' : previous } : win)))
      return
    }

    if (app === 'browser') {
      if (!installedAppsRef.current.has('browser')) { showError('浏览器还没有安装'); return }
      const previous = browserState
      setBrowserOpen(true)
      setBrowserState('max')
      setActiveWindow('browser')
      setBrowserLaunch(arg && argKind === 'url' ? { url: arg, nonce: intent.nonce } : null)
      enterImmersive('browser', () => setBrowserState(previous === 'min' ? 'normal' : previous))
      return
    }

    if (app === 'terminal') {
      if (!installedAppsRef.current.has('terminal')) { showError('终端还没有安装'); return }
      const previous = terminalState
      setTerminalOpen(true)
      setTerminalState('max')
      setActiveWindow('terminal')
      enterImmersive('terminal', () => setTerminalState(previous === 'min' ? 'normal' : previous))
      return
    }

    if (app === 'lanchat') {
      if (!installedAppsRef.current.has('lanchat')) { showError('局域网聊天还没有安装'); return }
      const previous = lanChatState
      setLanChatOpen(true)
      setLanChatState('max')
      setActiveWindow('lanchat')
      enterImmersive('lanchat', () => setLanChatState(previous === 'min' ? 'normal' : previous))
      return
    }

    if (app.startsWith('plugin:')) {
      const key = app.slice('plugin:'.length)
      if (!key) return
      const previous = pluginWindowsRef.current.find(win => win.key === key)?.state || 'normal'
      openPlugin(key)
      setPluginWindows(list => list.map(win => win.key === key ? { ...win, state: 'max', lastOpen: 'max' } : win))
      enterImmersive(`plugin:${key}`, () => setPluginWindows(list => list.map(win => win.key === key
        ? { ...win, state: previous === 'min' ? 'normal' : previous } : win)))
      return
    }

    const externalId = app.startsWith('ext:') ? app.slice('ext:'.length)
      : externalAppsRef.current.some(item => item.id === app) ? app : ''
    if (externalId) {
      if (!externalAppsRef.current.some(item => item.id === externalId)) { showError('这个外部应用已经不在桌面上'); return }
      const previous = externalWindowsRef.current.find(win => win.id === externalId)?.state || 'normal'
      openExternalApp(externalId)
      setExternalWindows(list => list.map(win => win.id === externalId ? { ...win, state: 'max', lastOpen: 'max' } : win))
      enterImmersive(`ext:${externalId}`, () => setExternalWindows(list => list.map(win => win.id === externalId
        ? { ...win, state: previous === 'min' ? 'normal' : previous } : win)))
      return
    }

    showError(`不是可启动的桌面应用：${app}`)
  }
  launchHandlerRef.current = applyLaunchIntent

  React.useEffect(() => {
    const body = document.body
    if (immersive) body.dataset.worldImmersive = 'true'
    else delete body.dataset.worldImmersive
    return () => { delete body.dataset.worldImmersive }
  }, [immersive])

  React.useEffect(() => {
    if (!immersive) return undefined
    const onKey = event => {
      if (event.key !== 'F11' || event.isComposing) return
      event.preventDefault()
      event.stopPropagation()
      exitImmersive()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [immersive])

  // 冷启动：界面可能先出来，sessions / 子进程服务还没齐。先等宿主就绪再取意图，
  // 否则 VSCode 这类应用会先画出空 UI，之后也不会自己补数据。
  React.useEffect(() => {
    if (launchReady || !portal || !rpc?.call) return undefined
    let stopped = false
    let timer = 0
    const started = Date.now()
    const check = async () => {
      let backendReady = false
      try {
        const reply = await rpc.call('/api', 'world-launch/ready', {})
        backendReady = reply?.ok === true && reply.value?.ready === true
      } catch { /* 宿主还没注册这个 RPC 时继续等 */ }
      const list = sessions?.list?.getSnapshot?.()
      const sessionReady = list?.phase === 'ready' || Boolean(currentMainSession(list)?.id)
        || Object.keys(list?.byId || {}).length > 0
      if (!stopped && backendReady && sessionReady) { setLaunchReady(true); return }
      // 没有会话 / 宿主确实没有子进程服务时不能永远不开，给一个兜底时间。
      if (!stopped && Date.now() - started >= 12_000) { setLaunchReady(true); return }
      if (!stopped) timer = window.setTimeout(() => { void check() }, 500)
    }
    void check()
    return () => { stopped = true; window.clearTimeout(timer) }
  }, [launchReady, portal, rpc, sessions])

  // 启动器写入文件；这里轮询取走。poll 本身就是一次性的，多开 window 时只有第一个请求会启动应用。
  React.useEffect(() => {
    // 只有 DSH 原生桌面（preload 标了 data-platform）消费快捷方式意图；
    // 手机页面和普通浏览器里的 world 不抢电脑上的启动动作。
    if (!launchReady || !portal || !rpc?.call || !document.documentElement.dataset.platform || globalThis.__WORLD_MOBILE_ACCESS__) return undefined
    let stopped = false
    let timer = 0
    const tick = async () => {
      try {
        const reply = await rpc.call('/api', 'world-launch/poll', {})
        if (!stopped && reply?.ok === true && reply.value?.intent) {
          launchHandlerRef.current?.(reply.value.intent)
        }
      } catch { /* 宿主还没有这个 RPC 时保持安静，下一轮再试 */ }
      if (!stopped) timer = window.setTimeout(() => { void tick() }, 1000)
    }
    void tick()
    return () => { stopped = true; window.clearTimeout(timer) }
  }, [launchReady, portal, rpc])
  const closeExternalApp = id => {
    setExternalWindows(list => list.filter(win => win.id !== id))
    dropVirtualWindows(`ext:${id}`)
  }
  const minimizeExternalApp = id => {
    setExternalWindows(list => list.map(win => win.id === id && win.state !== 'min'
      ? { ...win, state: 'min', lastOpen: win.state === 'max' ? 'max' : 'normal' } : win))
    dropVirtualWindows(`ext:${id}`, { keepPinned: true })
  }
  const toggleMaximizeExternalApp = id => setExternalWindows(list => list.map(win => win.id === id
    ? { ...win, state: win.state === 'max' ? 'normal' : 'max' } : win))
  const beginExternalDrag = id => event => {
    if (isPhoneViewport()) return
    if (event.target.closest('button')) return
    const win = externalWindowsRef.current.find(item => item.id === id && (item.state === 'normal' || item.state === 'max'))
    if (!win) return
    setActiveWindow(`ext:${id}`)
    externalDragRef.current = {
      id, kind: 'move', pointerId: event.pointerId, x: event.clientX, y: event.clientY,
      rect: win.rect, maxed: win.state === 'max',
    }
    event.currentTarget.setPointerCapture?.(event.pointerId)
    event.preventDefault()
  }
  const beginExternalResize = id => edge => event => {
    event.stopPropagation()
    event.preventDefault()
    const win = externalWindowsRef.current.find(item => item.id === id && item.state === 'normal')
    if (!win) return
    setActiveWindow(`ext:${id}`)
    externalDragRef.current = { id, kind: 'resize', edge, pointerId: event.pointerId, x: event.clientX, y: event.clientY, rect: win.rect }
    event.currentTarget.setPointerCapture?.(event.pointerId)
  }
  const moveExternalDrag = event => {
    const drag = externalDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    updateSnapPreview(event, drag, clampAppRect)
    restoreMaxForDrag(event, drag, clampAppRect, rect => {
      setExternalWindows(list => list.map(win => win.id === drag.id ? { ...win, state: 'normal', rect } : win))
    })
    const dx = (event.clientX - drag.x) / (window.innerWidth || 1) * 100
    const dy = (event.clientY - drag.y) / (window.innerHeight || 1) * 100
    const next = { ...drag.rect }
    if (drag.kind === 'move') { next.x += dx; next.y += dy }
    else {
      if (drag.edge.includes('w')) { next.x += dx; next.w -= dx }
      if (drag.edge.includes('e')) next.w += dx
      if (drag.edge.includes('n')) { next.y += dy; next.h -= dy }
      if (drag.edge.includes('s')) next.h += dy
    }
    drag.next = clampAppRect(next)
    previewWindowDrag(event, drag, rect => setExternalWindows(list => list.map(win => win.id === drag.id ? { ...win, rect } : win)))
  }
  const endExternalDrag = event => {
    const drag = externalDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    finishWindowDrag(drag)
    // 松手（无论落在哪儿）先把预览撤掉，再按落点决定怎么吸
    hideSnapPreview()
    externalDragRef.current = null
    if (drag.kind === 'move' && dragTraveled(event, drag) && droppedOnTopEdge(event)) {
      setExternalWindows(list => list.map(win => win.id === drag.id
        ? { ...win, rect: drag.rect, state: 'max' } : win))
      return
    }
    if (applySideSnap(event, drag, clampAppRect, next => {
      setExternalWindows(list => list.map(win => win.id === drag.id ? { ...win, rect: next, state: 'normal' } : win))
      saveExternalRect(drag.id, next)
    })) return
    if (drag.next) saveExternalRect(drag.id, drag.next)
  }

  // 桌面图标右键菜单：DSH 主应用只给「打开」，其它应用才可以卸载
  const openContextMenu = (event, appId, label, kind = 'app') => {
    event.preventDefault()
    event.stopPropagation()
    setStartOpen(false)
    setContextMenu({
      x: Math.min(event.clientX, (window.innerWidth || 1280) - 200),
      y: Math.min(event.clientY, (window.innerHeight || 800) - 260),
      appId, label, kind,
    })
  }
  /** 刷新桌面：重读落盘的桌面数据（其它窗口动过也能同步），图标随之重排。 */
  const refreshDesktop = () => {
    setContextMenu(null)
    setSelected(false)
    setStartOpen(false)
    setInstalledApps(readInstalledApps())
    setExternalApps(readExternalApps())
    setFileLinks(readFileLinks())
    setHolders(readHolders())
    setWallpaper(readWallpaper())
    showNotice('桌面已刷新')
  }
  const menuOpen = id => {
    setContextMenu(null)
    entryById(id)?.open()
  }
  const menuUninstall = id => {
    setContextMenu(null)
    if (id === 'dsh' || [WORLD_SETTINGS, DEBUG_APP, ...JOURNAL_APPS, ...TASK_APPS, ...PROCESS_APPS, ...INTERNET_APPS].some(app => `plugin:${app.key}` === id)) return
    if (id === 'vscode') uninstallVscode()
    else     if (id === 'lanchat') uninstallLanChat()
    else if (id === 'browser') uninstallBrowser()
    else if (id === 'terminal') uninstallTerminal()
    else uninstallExternalApp(id)
  }
  /** 右键桌面应用：生成一个桌面快捷方式，双击后直接以沉浸模式打开这个应用。 */
  const createLaunchShortcut = async id => {
    setContextMenu(null)
    const entry = entryById(id)
    if (!entry || !rpc?.call) { showError('当前宿主不支持创建快捷方式'); return }
    const app = entry.kind === 'external' ? `ext:${entry.id}` : id
    let arg = ''
    let argKind = 'folder'
    if (id === 'vscode') arg = lastOpenedFolder() || sessionRef.current?.cwd || ''
    else if (id === 'browser') argKind = 'url'
    try {
      const reply = await rpc.call('/api', 'world-launch/shortcut', { app, arg, argKind, label: entry.label })
      if (reply?.ok !== true) throw new Error(reply?.error?.message || '创建快捷方式失败')
      const value = reply.value || {}
      if (value.shortcut) showNotice(`已创建快捷方式：${value.shortcut}`)
      else if (value.shortcutError) showError(`启动器已生成：${value.wrapper}。快捷方式失败：${value.shortcutError}`)
      else showNotice(`启动器已生成：${value.wrapper}`)
    } catch (error) {
      showError(`创建快捷方式失败：${String(error?.message || error)}`)
    }
  }

  // 桌面图标拖动：松手后把位置写进本机；3D 下脚底跟着地面交点走，带深度缩放。
  const moveIconDrag = event => {
    const drag = iconDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    if (!drag.moved) {
      if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 4) return
      drag.moved = true
      drag.icon.classList.add('is-dragging')
      drag.icon.style.zIndex = '9999'
      document.body.dataset.worldIconDragging = 'true'
    }
    event.preventDefault()
    const origin = drag.origin
    if (drag.mode === 'flat') {
      const size = drag.size || 96
      const x = Math.min(Math.max(event.clientX - origin.left - drag.grabX, 0), Math.max(0, origin.width - size))
      const y = Math.min(Math.max(event.clientY - origin.top - drag.grabY, 0), Math.max(0, origin.height - size))
      drag.icon.style.left = `${x}px`
      drag.icon.style.top = `${y}px`
    } else {
      const width = window.innerWidth || 1280, height = window.innerHeight || 800
      const ground = groundOf(width, height)
      const feetY = ground.clampY(event.clientY + drag.offsetY)
      const scale = ground.scaleAt(feetY), half = 48 * scale
      const feetX = Math.min(Math.max(event.clientX + drag.offsetX, half), width - half)
      drag.icon.style.left = `${feetX - 48 - origin.left}px`
      drag.icon.style.top = `${feetY - 96 - origin.top}px`
      drag.icon.style.transform = `scale(${scale.toFixed(3)})`
    }
    const nextTarget = findMergeTarget(drag)
    if (nextTarget !== drag.mergeTarget) {
      drag.mergeTarget?.classList.remove('is-merge-target')
      drag.mergeTarget = nextTarget
      nextTarget?.classList.add('is-merge-target')
    }
  }
  const endIconDrag = event => {
    const drag = iconDragRef.current
    if (!drag || (event && drag.pointerId !== event.pointerId)) return
    iconDragRef.current = null
    window.removeEventListener('pointermove', drag.handlers.move)
    window.removeEventListener('pointerup', drag.handlers.end)
    window.removeEventListener('pointercancel', drag.handlers.end)
    delete document.body.dataset.worldIconDragging
    drag.icon.classList.remove('is-dragging')
    const mergeTarget = drag.mergeTarget
    mergeTarget?.classList.remove('is-merge-target')
    drag.mergeTarget = null
    if (!drag.moved) return
    if (mergeTarget && mergeIcons(mergeTarget, drag.icon)) {
      suppressIconClickRef.current = true
      window.clearTimeout(suppressIconTimerRef.current)
      suppressIconTimerRef.current = window.setTimeout(() => { suppressIconClickRef.current = false }, 320)
      return
    }
    const value = iconPositionsRef.current
    if (drag.mode === 'flat') {
      value.flat[drag.id] = {
        x: Number.parseFloat(drag.icon.style.left) || 0, y: Number.parseFloat(drag.icon.style.top) || 0,
        vw: drag.origin.width, vh: drag.origin.height,
      }
    } else {
      const left = Number.parseFloat(drag.icon.style.left) || 0
      const top = Number.parseFloat(drag.icon.style.top) || 0
      value.depth[drag.id] = {
        x: left + 48 + drag.origin.left, y: top + 96 + drag.origin.top,
        vw: window.innerWidth || 1, vh: window.innerHeight || 1,
      }
    }
    saveIconPositions(value)
    layoutDeskIcons(iconsRef.current, depth, value[drag.mode])
    suppressIconClickRef.current = true
    window.clearTimeout(suppressIconTimerRef.current)
    suppressIconTimerRef.current = window.setTimeout(() => { suppressIconClickRef.current = false }, 320)
  }
  const beginIconDrag = event => {
    if (isPhoneViewport()) return
    if (event.button !== 0) return
    const icon = event.target.closest?.('.world-desktop-icon')
    if (!icon || !iconsRef.current?.contains(icon)) return
    const id = icon.dataset.worldIconId
    if (!id) return
    const rect = icon.getBoundingClientRect(), origin = iconsRef.current.getBoundingClientRect()
    const handlers = { move: moveIconDrag, end: endIconDrag }
    iconDragRef.current = {
      id, icon, handlers, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY,
      grabX: event.clientX - rect.left, grabY: event.clientY - rect.top,
      offsetX: rect.left + rect.width / 2 - event.clientX, offsetY: rect.bottom - event.clientY,
      origin, mode: depth ? 'depth' : 'flat', moved: false,
      size: iconSizeOf(iconsRef.current) || 96,
    }
    window.addEventListener('pointermove', handlers.move, { passive: false })
    window.addEventListener('pointerup', handlers.end)
    window.addEventListener('pointercancel', handlers.end)
  }
  React.useEffect(() => () => {
    window.clearTimeout(suppressIconTimerRef.current)
    const drag = iconDragRef.current
    if (drag) {
      window.removeEventListener('pointermove', drag.handlers.move)
      window.removeEventListener('pointerup', drag.handlers.end)
      window.removeEventListener('pointercancel', drag.handlers.end)
      delete document.body.dataset.worldIconDragging
    }
  }, [])
  const resetIconPosition = appId => {
    const value = iconPositionsRef.current
    delete value.flat[appId]
    delete value.depth[appId]
    saveIconPositions(value)
    layoutDeskIcons(iconsRef.current, depth, value[depth ? 'depth' : 'flat'])
    setContextMenu(null)
    showNotice('已还原图标位置')
  }
  const resetAllIconPositions = () => {
    iconPositionsRef.current = { flat: {}, depth: {} }
    saveIconPositions(iconPositionsRef.current)
    layoutDeskIcons(iconsRef.current, depth, {})
    setContextMenu(null)
    showNotice('已重排全部图标')
  }

  const commitFileLinks = next => { fileLinksRef.current = next; setFileLinks(next); saveFileLinks(next) }
  const commitHolders = next => { holdersRef.current = next; setHolders(next); saveHolders(next) }
  const iconPositionOf = icon => {
    const origin = iconsRef.current.getBoundingClientRect()
    const left = Number.parseFloat(icon.style.left) || 0
    const top = Number.parseFloat(icon.style.top) || 0
    return depth ? { x: left + 48 + origin.left, y: top + 96 + origin.top } : { x: left, y: top }
  }
  const applyHolderItems = (holder, items) => {
    if (items.length >= 2) commitHolders(holdersRef.current.map(item => item.id === holder.id ? { ...item, items } : item))
    else {
      commitHolders(holdersRef.current.filter(item => item.id !== holder.id))
      setPluginWindows(list => list.filter(win => win.key !== holder.id))
      dropVirtualWindows(`plugin:${holder.id}`)
      const positions = iconPositionsRef.current
      delete positions.flat[holder.id]
      delete positions.depth[holder.id]
      saveIconPositions(positions)
      if (items.length === 1) showNotice('收纳盒只剩一个项目，已自动解散并放回桌面')
    }
  }
  const removeHolderItem = (holder, itemId) => {
    applyHolderItems(holder, holder.items.filter(id => id !== itemId))
    if (holder.items.length > 2) showNotice('已移出收纳盒')
  }
  const dissolveHolder = async holder => {
    const ok = await worldConfirm({
      title: '解散收纳盒',
      message: `「${holder.name}」里的 ${holder.items.length} 个项目会回到桌面。`,
      confirmLabel: '解散',
      danger: true,
    })
    if (!ok) return
    commitHolders(holdersRef.current.filter(item => item.id !== holder.id))
    setPluginWindows(list => list.filter(win => win.key !== holder.id))
    dropVirtualWindows(`plugin:${holder.id}`)
    const positions = iconPositionsRef.current
    delete positions.flat[holder.id]
    delete positions.depth[holder.id]
    saveIconPositions(positions)
    showNotice('已解散收纳盒')
  }
  const renameHolderTo = (holder, name) => {
    const next = String(name || '').trim().slice(0, 40)
    if (!next) return
    commitHolders(holdersRef.current.map(item => item.id === holder.id ? { ...item, name: next } : item))
    setRename(null)
    showNotice('已重命名收纳盒')
  }
  const mergeIcons = (targetIcon, sourceIcon) => {
    const targetId = targetIcon?.dataset.worldIconId, sourceId = sourceIcon?.dataset.worldIconId
    if (!targetId || !sourceId || targetId === sourceId) return false
    if (targetId === 'dsh' || sourceId === 'dsh') { showNotice('DeepSeek Harness 主应用不能放进收纳盒'); return false }
    if (sourceId.startsWith('holder:')) { showNotice('收纳盒不能放进另一个收纳盒'); return false }
    const targetHolder = holdersRef.current.find(holder => holder.id === targetId)
    if (targetHolder) {
      if (targetHolder.items.includes(sourceId)) return false
      commitHolders(holdersRef.current.map(holder => holder.id === targetId
        ? { ...holder, items: [...holder.items, sourceId] } : holder))
      showNotice(`已放进「${targetHolder.name}」`)
      return true
    }
    const holder = { id: `holder:${newId()}`, name: '收纳盒', items: [targetId, sourceId] }
    const used = new Set(holdersRef.current.map(item => item.name))
    if (used.has(holder.name)) {
      let index = 2
      while (used.has(`收纳盒 ${index}`)) index++
      holder.name = `收纳盒 ${index}`
    }
    const value = iconPositionsRef.current
    value[depth ? 'depth' : 'flat'][holder.id] = iconPositionOf(targetIcon)
    saveIconPositions(value)
    commitHolders([...holdersRef.current, holder])
    showNotice('已创建收纳盒，右键可以重命名')
    return true
  }
  const findMergeTarget = drag => {
    if (!drag || drag.id === 'dsh' || drag.id.startsWith('holder:')) return null
    const rect = drag.icon.getBoundingClientRect()
    let best = null, bestRatio = 0
    for (const icon of iconsRef.current.querySelectorAll('.world-desktop-icon[data-world-icon-id]')) {
      if (icon === drag.icon) continue
      const id = icon.dataset.worldIconId
      if (!id || id === 'dsh') continue
      const other = icon.getBoundingClientRect()
      const width = Math.max(0, Math.min(rect.right, other.right) - Math.max(rect.left, other.left))
      const height = Math.max(0, Math.min(rect.bottom, other.bottom) - Math.max(rect.top, other.top))
      const ratio = (width * height) / Math.max(1, Math.min(rect.width * rect.height, other.width * other.height))
      if (ratio > bestRatio) { bestRatio = ratio; best = icon }
    }
    return bestRatio >= .35 ? best : null
  }
  const openHolder = holder => openPlugin(holder.id)
  const openFileLink = async link => {
    if (link.type === 'directory') return openVscode(link.path)
    if (!isProjectEntry(link.path)) return openVscodeFile(link.path)
    if (!installedApps.has('vscode')) return showError('先从开始菜单安装 VSCode')
    const key = JSON.stringify([session?.id, vscodeFolderKey(link.path)])
    const pending = linkRequests.current
    if (pending.has(key)) return
    pending.set(key, link.path); setOpeningLink(link.path)
    try { openVscode(await resolveProject(editorRpc, link.path, session?.id)) }
    catch (error) { showError(error.message) }
    finally { pending.delete(key); setOpeningLink(Array.from(pending.values()).at(-1) || '') }
  }
  const runBatchLink = async link => {
    setContextMenu(null)
    try {
      const result = await remote.session.openWorkspacePath({ path: link.path })
      if (!result.ok) throw new Error(result.error?.message || '宿主未能启动文件')
    } catch (error) { showError(`无法运行「${link.name}」：${error.message || error}`) }
  }
  const deleteFileLink = async link => {
    const ok = await worldConfirm({
      title: '从桌面移除',
      message: `移走「${link.name}」的桌面图标？`,
      detail: '只移除桌面记录，磁盘上的文件不会删除。',
      confirmLabel: '移除',
      danger: true,
    })
    if (!ok) return
    commitFileLinks(fileLinksRef.current.filter(item => item.id !== link.id))
    const positions = iconPositionsRef.current
    delete positions.flat[link.id]
    delete positions.depth[link.id]
    saveIconPositions(positions)
    for (const holder of holdersRef.current) {
      if (holder.items.includes(link.id)) applyHolderItems(holder, holder.items.filter(id => id !== link.id))
    }
    setContextMenu(null)
    showNotice('已从桌面移除，文件本身未改动')
  }

  const beginResize = edge => event => {
    phoneDesktopRects.current.delete('dsh')
    if (state !== 'normal') return
    event.stopPropagation()
    event.preventDefault()
    dragRef.current = {
      kind: 'resize', edge, pointerId: event.pointerId,
      startX: event.clientX, startY: event.clientY, position, moved: false,
    }
    document.body.dataset.worldAdjusting = 'true'
    event.currentTarget.setPointerCapture?.(event.pointerId)
  }

  const beginDrag = event => {
    if (isPhoneViewport()) return
    // 最大化也能拖：拖一下先还原（和 Windows 一致），否则窗口铺满时这一整条标题栏是块死区
    if ((state !== 'normal' && state !== 'max') || event.target.closest('button')) return
    phoneDesktopRects.current.delete('dsh')
    setActiveWindow('dsh')
    dragRef.current = {
      kind: 'move', pointerId: event.pointerId, startX: event.clientX, startY: event.clientY,
      position, moved: false, maxed: state === 'max',
    }
    document.body.dataset.worldAdjusting = 'true'
    event.currentTarget.setPointerCapture?.(event.pointerId)
    event.preventDefault()
  }
  const moveDrag = event => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    updateSnapPreview(event, drag, clampRect)
    // 最大化状态下开始拖：先把窗口还原成原来大小、落到光标下面，再跟着走
    if (drag.maxed && dragTraveled(event, drag)) {
      drag.maxed = false
      drag.position = clampRect(restoreUnderPointer(drag.position, event))
      drag.startX = event.clientX
      drag.startY = event.clientY
      drag.moved = true
      setState('normal')
    }
    const width = window.innerWidth || 1, height = window.innerHeight || 1
    const dx = ((event.clientX - drag.startX) / width) * 100
    const dy = ((event.clientY - drag.startY) / height) * 100
    const nextRect = { ...drag.position }
    if (drag.kind === 'move') {
      nextRect.x += dx
      nextRect.y += dy
    } else {
      if (drag.edge.includes('w')) { nextRect.x += dx; nextRect.w -= dx }
      if (drag.edge.includes('e')) nextRect.w += dx
      if (drag.edge.includes('n')) { nextRect.y += dy; nextRect.h -= dy }
      if (drag.edge.includes('s')) nextRect.h += dy
    }
    const next = clampRect(nextRect)
    drag.moved ||= next.x !== drag.position.x || next.y !== drag.position.y || next.w !== drag.position.w || next.h !== drag.position.h
    drag.next = next
    document.body.style.setProperty('--world-win-x', `${next.x}vw`)
    document.body.style.setProperty('--world-win-y', `${next.y}vh`)
    document.body.style.setProperty('--world-win-w', `${next.w}vw`)
    document.body.style.setProperty('--world-win-h', `${next.h}vh`)
  }
  const endDrag = event => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    // 松手（无论落在哪儿）先把预览撤掉，再按落点决定怎么吸
    hideSnapPreview()
    // 甩到桌面顶边就地最大化：位置一个字节都不记，还原时窗口回到拖动前的地方
    const snapped = drag.kind === 'move' && dragTraveled(event, drag) && droppedOnTopEdge(event)
    if (snapped) {
      toggleMaximize()
    } else if (applySideSnap(event, drag, clampRect, next => { setPosition(next); savePosition(next) })) {
      // 左右边缘：占这半边，记进位置里，下次打开还是半屏
    } else if (drag.moved && drag.next) {
      setPosition(drag.next)
      savePosition(drag.next)
    }
    if (snapped || drag.moved) {
      ignoreDoubleClick.current = true
      window.setTimeout(() => { ignoreDoubleClick.current = false }, 350)
    }
    dragRef.current = null
    delete document.body.dataset.worldAdjusting
  }
  const toggleFromTitlebar = event => {
    if (event.target.closest('button') || ignoreDoubleClick.current) return
    toggleMaximize()
  }

  /**
   * 任务栏标签：同名的文件夹按「同名里的第几个」编号。
   * 直接用数组下标编号的话，[src, workspace, src] 里的 workspace 会变成 (2)，看着像开了两只。
   */
  const vscodeLabels = (() => {
    const nameOf = win => win.collectionId ? (holders.find(holder => holder.id === win.collectionId)?.name || '收纳盒') : folderName(win.rootPath)
    const totals = new Map()
    for (const win of vscodeWindows) {
      const name = nameOf(win)
      totals.set(name, (totals.get(name) || 0) + 1)
    }
    const seen = new Map()
    return vscodeWindows.map(win => {
      const name = nameOf(win)
      const nth = (seen.get(name) || 0) + 1
      seen.set(name, nth)
      return (totals.get(name) || 0) > 1 ? `${name} (${nth})` : name
    })
  })()

  let taskbarWindows = [
    ...(state !== 'closed' ? [{
      id: 'dsh', label: 'DeepSeek Harness', minimized: state === 'min', maximized: state === 'max', active: activeWindow === 'dsh',
      glyph: h(DshMark, { size: 20 }),
    }] : []),
    ...(installedApps.has('vscode') ? vscodeWindows.map((win, index) => ({
      id: `vscode:${win.key}`, label: vscodeLabels[index],
      minimized: win.state === 'min', maximized: win.state === 'max', active: activeWindow === `vscode:${win.key}`,
      glyph: h(VscodeGlyph, { size: 20 }),
    })) : []),
    ...(lanChatOpen && installedApps.has('lanchat') ? [{
      id: 'lanchat', label: '局域网聊天', minimized: lanChatState === 'min', maximized: lanChatState === 'max', active: activeWindow === 'lanchat',
      glyph: h(LanChatGlyph, { size: 20 }),
    }] : []),
    // 标签页标题不进任务栏：desktopState.windows[].name 会把它带进模型上下文
    ...(browserOpen && installedApps.has('browser') ? [{
      id: 'browser', label: '浏览器', minimized: browserState === 'min', maximized: browserState === 'max', active: activeWindow === 'browser',
      glyph: h(BrowserGlyph, { size: 20 }),
    }] : []),
    ...(terminalOpen && installedApps.has('terminal') ? [{
      id: 'terminal', label: '终端', minimized: terminalState === 'min', maximized: terminalState === 'max', active: activeWindow === 'terminal',
      glyph: h(TerminalGlyph, { size: 20 }),
    }] : []),
    ...externalWindows.map(win => {
      const app = externalApps.find(item => item.id === win.id)
      return app ? {
        id: `ext:${win.id}`, label: app.name, minimized: win.state === 'min', maximized: win.state === 'max',
        active: activeWindow === `ext:${win.id}`, glyph: h(ExternalAppGlyph, { app, size: 20 }),
      } : null
    }).filter(Boolean),
    ...pluginWindows.map(win => {
      const app = pluginWindowApp(win)
      return {
        id: `plugin:${win.key}`, label: app.label, minimized: win.state === 'min', maximized: win.state === 'max',
        active: activeWindow === `plugin:${win.key}`, glyph: h(PluginGlyph, { icon: app.icon, size: 20 }),
      }
    }),
  ]

  const openTaskbarWindows = taskbarWindows
  function readTaskbarWindow(id, focused) {
    const win = openTaskbarWindows.find(item => item.id === id)
    if (!win) return { id: null, view: null }
    const root = rootsFor(id)[0], name = win.label
    const editor = id.startsWith('vscode:') ? editorHandles.current.get(id.slice(7)) : null
    // 只给文件路径不够：设计器给的是库内相对路径，焦点在侧栏时也拿不到文件。
    // 她的引用里带上这个窗口的工作文件夹，才知道该进哪个目录。
    const state = editor?.getState()
    const folder = state?.rootPath || ''
    const owner = vscodeWindowsRef.current.find(win => `vscode:${win.key}` === id)?.session || sessionRef.current
    const location = { id, owner, root: folder || owner?.cwd || '', files: state?.files.map(file => file.path) }
    const source = editor?.taskbarSource(focused)
    if (source) return { id, name, source, location: { ...location, root: source.root || location.root, painter: source.painter }, view: { ...source.context, ...(folder ? { folder } : {}) } }
    let text = ''
    if (id === 'terminal') {
      const screen = root?.querySelector('.world-term-screen')
      for (let row = screen?.lastElementChild; row && text.length < 4000; row = row.previousElementSibling) {
        if (row.matches('.world-term-line:not(.world-term-input-row)')) text = `${row.textContent.slice(-4000)}\n${text}`
      }
      text = text.slice(-4000)
    } else if (id.startsWith('plugin:') || id === 'lanchat') {
      const selected = document.getSelection()
      if (selected?.rangeCount && !selected.isCollapsed && root?.contains(selected.getRangeAt(0).commonAncestorContainer) && !focused?.closest?.('input,textarea,[contenteditable=true]')) text = selected.toString().slice(0, 4000)
      if (!text && root) text = Array.from(root.querySelectorAll('h1,h2,h3,[role=tab][aria-selected=true]')).filter(node => node.getClientRects().length).slice(0, 16).map(node => node.textContent.trim().slice(0, 160)).join('\n')
    }
    return { id, name, location, view: { label: name, kind: text ? '窗口公开内容' : '仅窗口信息，未读取正文', text, ...(folder ? { folder } : {}) } }
  }
  const replyJump = React.useRef(0), reopenedEditor = React.useRef(null)
  const navigateReply = async (ticket, { path: ref, line, column }) => {
    const request = ++replyJump.current
    try {
      if (!installedApps.has('vscode')) throw Error('先从开始菜单安装 VSCode')
      const origin = ticket.origin || {}, owner = origin.owner || sessionRef.current
      const root = origin.root || owner?.cwd || ''
      const lookup = async (method, payload, signal) => {
        const result = await editorRpc.call('/api', method, payload, signal)
        if (!result?.ok) throw Object.assign(Error(result?.error?.message || '查找文件失败'), { code: result?.error?.code })
        return result.value
      }
      const id = reopenedEditor.current?.ticket === ticket ? reopenedEditor.current.id : origin.id
      const findObjects = pb && (async key => {
        const editor = id?.startsWith('vscode:') && editorHandles.current.get(id.slice(7))
        const indexed = editor && await editor.findReplyObjects(root, key)
        if (indexed) return indexed.matches
        try {
          const index = pb.projectObjects(signal => lookup('world-vscode-roots/objects', { root }, signal))
          return (await index.find(key)).matches
        } catch (error) {
          if (error.code === 'WORLD_ROOTS_PROJECT') return []
          throw error
        }
      })
      const path = await resolveReplyPath(ref, { ...origin, root, path: ticket.view?.path },
        findObjects,
        query => lookup('world-vscode-search/files', { root, sessionId: owner?.id, query }))
      if (request !== replyJump.current) return
      const prefix = vscodeFolderKey(root), target = vscodeFolderKey(path)
      const fileRoot = prefix && target.startsWith(prefix.replace(/\/$/, '') + '/') ? root : dirNameOf(path) || '/'
      const position = { line, column: column - 1, painter: !ref && origin.painter || undefined }
      const win = vscodeWindowsRef.current.find(win => `vscode:${win.key}` === id)
      if (!win) {
        reopenedEditor.current = { ticket, id: openVscodeFile(path, { newWindow: true, root: fileRoot, owner, position }) }
        return
      }
      restoreWindow(id)
      setVscodeWindows(list => list.map(w => w.key === win.key
        ? { ...w, openRequest: { path, root: fileRoot, position, nonce: (w.openRequest?.nonce || 0) + 1 } } : w))
    } catch (error) { if (request === replyJump.current) showError(error.message) }
  }
  const messageBox = phone => h(HerMessageBox, { phone, onInsert: insertMessage, activity: assistantActivity, onNavigate: navigateReply,
    captureObjects: id => captureTaskbarObjects(vscodeWindows, vscodeFileSessions.current, id),
    capture: focused => readTaskbarWindow(openTaskbarWindows.find(win => docking.entry(win.id)?.visible && rootsFor(win.id)[0]?.contains(focused))?.id || activeWindowRef.current, focused),
    onOpenConversation: (sessionId, folder) => openPlugin(`world-conversation:${sessionId}`, sessionId, folder) })
  taskbarWindows = taskbarWindows.filter(item => !docking.entry(item.id))
  const toggleShowDesktop = () => {
    setStartOpen(false); setContextMenu(null); setPowerMenu(null)
    const states = new Map()
    for (const win of taskbarWindows) {
      if (desktopReturn) {
        if (win.minimized && desktopReturn.states.has(win.id)) states.set(win.id, desktopReturn.states.get(win.id))
      } else if (!win.minimized) states.set(win.id, win.maximized ? 'max' : 'normal')
    }
    if (!states.size) { setDesktopReturn(null); return }
    // Update each window list once. Docked apps follow their host; minimized apps keep their own restore state.
    const single = (id, set, lastOpen) => {
      if (!states.has(id)) return
      lastOpen.current = states.get(id)
      set(desktopReturn ? lastOpen.current : 'min')
    }
    single('dsh', setState, lastOpenState)
    single('lanchat', setLanChatState, lastLanChatOpenState)
    single('browser', setBrowserState, lastBrowserOpenState)
    single('terminal', setTerminalState, lastTerminalOpenState)
    const group = (set, idOf) => set(list => list.map(win => {
      const prior = states.get(idOf(win))
      return prior ? { ...win, lastOpen: prior, state: desktopReturn ? prior : 'min' } : win
    }))
    group(setVscodeWindows, win => `vscode:${win.key}`)
    group(setPluginWindows, win => `plugin:${win.key}`)
    group(setExternalWindows, win => `ext:${win.id}`)
    if (desktopReturn) {
      const live = new Set([...windowStack, ...states.keys()])
      const stack = [...desktopReturn.stack.filter(id => live.delete(id)), ...live]
      const active = desktopReturn.active === 'desktop' || states.has(desktopReturn.active) ? desktopReturn.active : topWindow(stack)
      setWindowStack(stack); setActiveWindowState(active); setDesktopReturn(null)
      const node = desktopReturn.focus?.deref()
      if (node) requestAnimationFrame(() => {
        if (activeWindowRef.current === active && node.isConnected && node.getClientRects().length) node.focus({ preventScroll: true })
      })
    } else {
      const node = document.activeElement
      const focus = node && states.has(activeWindow) && rootsFor(activeWindow).some(root => root.contains(node)) ? new WeakRef(node) : null
      setDesktopReturn({ states, stack: windowStack, active: activeWindow, focus })
      setWindowStack(stack => dropWindows(stack, new Set(states.keys())))
      setActiveWindowState('desktop')
    }
  }
  const dockActive = id => {
    const app = docking.entry(id)
    return Boolean(app?.visible && activeWindow === `vscode:${app.owner}`)
  }
  const phoneWindowKey = taskbarWindows.map(item => `${item.id}:${item.minimized}`).join('|')
  React.useEffect(() => {
    if (phone && !taskbarWindows.some(item => item.id === activeWindow && !item.minimized)) setActiveWindow('desktop')
  }, [phone, activeWindow, phoneWindowKey])
  const showPhoneHome = () => {
    setActiveWindow('desktop'); setStartOpen(false); setPhoneRecent(false); setContextMenu(null)
    document.activeElement?.blur?.()
  }

  /**
   * 窗口的 z-index 只由叠放栈决定：未钉住的按激活先后排在 10 起，钉住的永远接在后面；
   * 主窗口的 #root / 标题栏框也读同一个序号（CSS 变量 --world-z-dsh），所以 DSH 也能被
   * 真正压到应用窗口下面，而不是只换了个任务栏高亮。
   */
  const normalOrder = orderByPin(windowStack, pinnedWindows)
  const orderedWindows = playing ? raiseWindow(normalOrder, activeWindow) : normalOrder
  const stackedIndex = id => orderedWindows.indexOf(id)
  const zIndexOf = id => WINDOW_Z_BASE + Math.max(0, stackedIndex(id))
  const dshStackIndex = stackedIndex('dsh')
  React.useEffect(() => {
    if (dshStackIndex < 0) document.body.style.removeProperty('--world-z-dsh')
    else document.body.style.setProperty('--world-z-dsh', String(WINDOW_Z_BASE + dshStackIndex))
  }, [dshStackIndex])
  const isPinned = id => pinnedWindows.has(id)
  // The process collector is expensive on Windows. A normal background window
  // may still be readable: only suppress sampling when we *know* it is hidden.
  const processPanelExposed = id => {
    const dock = docking.entry(id), hostId = dock ? `vscode:${dock.owner}` : id
    if (dock && (taskbarWindows.find(win => win.id === hostId)?.minimized || (activeWindow === hostId && !dock.visible))) return false
    if (phone) return !phoneRecent && activeWindow === hostId // other windows, even pinned ones, are hidden
    const z = zIndexOf(hostId)
    return !taskbarWindows.some(win => win.maximized && zIndexOf(win.id) > z)
  }

  const desktopApps = [
    { id: 'dsh', name: 'DeepSeek Harness', installed: true },
    { id: 'vscode', name: 'Visual Studio Code', installed: installedApps.has('vscode') },
    { id: 'lanchat', name: '局域网聊天', installed: installedApps.has('lanchat') },
    { id: 'browser', name: '浏览器', installed: installedApps.has('browser') },
    { id: 'terminal', name: '终端', installed: installedApps.has('terminal') },
    ...externalApps.map(app => ({ id: `ext:${app.id}`, name: app.name, installed: true })),
    ...windowApps.map(app => ({ id: `plugin:${app.key}`, name: app.label, installed: true })),
  ]
  // Publish installation/settings changes even when no control button was pressed.
  const appConfigKey = JSON.stringify([desktopApps, toolPrefs.bindings])
  const configListeners = React.useRef(new Set())
  React.useEffect(() => {
    for (const notify of configListeners.current) notify()
  }, [appConfigKey])
  const desktopState = () => ({
    title: document.title || 'world',
    version: WORLD_VERSION,
    control: control.getSnapshot(),
    brainSessionId,
    activeWindow: taskbarWindows.some(item => item.id === activeWindow && !item.minimized) ? activeWindow : null,
    apps: desktopApps, toolBindings: toolPrefs.bindings,
    windows: taskbarWindows.map(item => {
      const win = item.id.startsWith('vscode:') ? vscodeWindows.find(win => `vscode:${win.key}` === item.id)
        : item.id.startsWith('ext:') ? externalWindows.find(win => `ext:${win.id}` === item.id)
          : item.id.startsWith('plugin:') ? pluginWindows.find(win => `plugin:${win.key}` === item.id) : null
      return { id: item.id, name: item.label, active: item.active,
        rect: desktopUi.bounds(item.id),
        state: item.id === 'dsh' ? state : item.id === 'lanchat' ? lanChatState
          : item.id === 'browser' ? browserState : item.id === 'terminal' ? terminalState : win?.state || 'normal',
        ...(item.id.startsWith('vscode:') ? { editor: editorHandles.current.get(win.key)?.getState() || null } : {}),
      }
    }),
  })
  desktopApi.current = {
    readTaskbar(command) {
      const grant = taskbarGrants.current.get(command.key)
      if (!grant?.windows.has(command.windowId) || grant.until < Date.now() || !openTaskbarWindows.some(win => win.id === command.windowId)) throw new Error('窗口已关闭或只读引用已过期。')
      return { view: readTaskbarWindow(command.windowId, null).view }
    },
    getState: desktopState, showError,
    async present(row, signal) {
      signal.throwIfAborted()
      // Opening a window is presentation only. Never execute a second search, shell or write on replay.
      const id = row.appId === 'vscode' ? openVscode(row.session.cwd, row.session, true) : row.appId
      if (row.appId !== 'vscode') restoreWindow(id)
      await waitForDesktop(() => activeWindowRef.current === id ||
        (docking.entry(id)?.visible && activeWindowRef.current === `vscode:${docking.entry(id).owner}`), signal)
      return id
    },
    async presentResult(row, signal, id) {
      signal.throwIfAborted()
      if (row.appId === 'vscode' && row.path && !row.failed) {
        const handle = await waitForDesktop(() => editorHandles.current.get(id.slice(7)), signal)
        const path = /^(?:[a-z]:|[/\\])/i.test(row.path) ? row.path : `${row.session.cwd}/${row.path}`
        const state = handle.getState()
        if (state.sessionId !== row.session.id || vscodeFolderKey(state.rootPath) !== vscodeFolderKey(row.session.cwd))
          throw desktopError('编辑器已不属于这次调用的会话或目录。')
        try { await handle.openFile({ path, line: row.line || 1, column: 1, refresh: true }, signal) }
        catch (e) { signal.throwIfAborted(); showError(`已保留工具结果，未刷新编辑器：${e.message}`) }
      }
      // Keep even an instant switch visible for one reading beat, without holding up the actual tool.
      // DSH renders the real session log itself, not a second World history panel.
      if (id !== 'dsh') await waitForDesktop(() => document.querySelector('[data-world-app-receipt="' + CSS.escape(row.id) + '"][open][data-world-tool-done="true"]'), signal)
      // 慢操作结果刚到，多留一拍让人读完；快操作本身只用了两三百毫秒，再固定等 850ms
      // 会把连续几次调用串成好几秒，所以只留够看清切换和结果的短节拍。
      const elapsed = row.doneAt && row.receivedAt ? row.doneAt - row.receivedAt : 0
      const until = performance.now() + (elapsed > 1200 ? 850 : 450)
      await waitForDesktop(() => performance.now() >= until, signal)
    },
    async focusForUi(id, signal) {
      restoreWindow(id)
      await waitForDesktop(() => desktopApi.current.getState().activeWindow === id, signal)
    },
    async execute(command, signal) {
      signal.throwIfAborted()
      if (command.action === 'screenshot') return captureDesktopScreenshot({
        maxWidth: command.maxWidth, format: command.format, quality: command.quality,
      })
      if (command.action === 'layout') return { layout: desktopUi.layout(command) }
      if (UI_ACTIONS.includes(command.action)) return desktopUi.execute(command, signal)
      const known = desktopState()
      let id = command.windowId
      const focusEditor = async () => {
        if (id?.startsWith('vscode:'))
          await waitForDesktop(() => editorHandles.current.get(id.slice(7))?.focus(), signal)
      }
      if (command.action === 'open_app' || command.action === 'open_file') {
        const appId = command.action === 'open_file' ? 'vscode' : command.appId
        debug.add(debug.trace(), '助手', appName(appId), command.action === 'open_file' ? '请求打开文件' : '请求打开应用')
        if (!known.apps.find(app => app.id === appId && app.installed))
          throw desktopError('应用尚未安装或已不可用，请在开始菜单中安装后重试。', 'WORLD_DESKTOP_APP')
        if (appId === 'vscode') {
          if (!command.session?.id || !command.session.cwd) throw desktopError('缺少调用会话的工作目录。', 'WORLD_DESKTOP_SESSION')
          const normalize = value => String(value).replace(/\\/g, '/').replace(/\/+$/, '')
          const root = normalize(command.session.cwd)
          let win = command.windowId ? vscodeWindows.find(win => `vscode:${win.key}` === command.windowId)
            : vscodeWindows.find(win => win.session?.id === command.session.id && normalize(win.rootPath) === root)
          if (command.windowId && (!win || win.session?.id !== command.session.id || normalize(win.rootPath) !== root))
            throw desktopError('目标编辑器不属于调用会话的工作目录。', 'WORLD_DESKTOP_SESSION')
          id = win ? `vscode:${win.key}` : openVscode(command.session.cwd, command.session)
          if (win) restoreWindow(id)
          const handle = await waitForDesktop(() => editorHandles.current.get(id.slice(7)), signal)
          if (command.action === 'open_file') await handle.openFile(command, signal)
        } else if (appId === 'dsh') { id = 'dsh'; openWindow() }
        else if (appId === 'lanchat') { id = 'lanchat'; openLanChat() }
        else if (appId === 'browser') { id = 'browser'; openBrowser() }
        else if (appId === 'terminal') { id = 'terminal'; openTerminal() }
        else if (appId.startsWith('ext:')) { id = appId; openExternalApp(appId.slice(4)) }
        else if (appId.startsWith('plugin:')) { id = appId; openPlugin(appId.slice(7)) }
      } else {
        const win = known.windows.find(win => win.id === id)
        if (!win) throw desktopError('窗口不存在或已经关闭，请重新读取桌面状态。', 'WORLD_DESKTOP_WINDOW')
        if (command.action === 'focus_window') restoreWindow(id)
        else if (['minimize_window', 'maximize_window', 'restore_window'].includes(command.action)) {
          const target = command.action === 'minimize_window' ? 'min' : command.action === 'maximize_window' ? 'max' : 'normal'
          if (target === 'min' && win.state === 'min') return { windowId: id }
          if (id === 'dsh') {
            if (target === 'min') minimize()
            else { lastOpenState.current = target; setState(target) }
          } else if (id === 'lanchat') {
            if (target === 'min') minimizeLanChat()
            else setLanChatState(target)
          } else if (id === 'browser') {
            if (target === 'min') minimizeBrowser()
            else setBrowserState(target)
          } else if (id === 'terminal') {
            if (target === 'min') minimizeTerminal()
            else setTerminalState(target)
          } else if (id.startsWith('vscode:')) {
            if (target === 'min') minimizeVscode(id.slice(7))
            else setVscodeWindows(list => list.map(win => `vscode:${win.key}` === id ? { ...win, state: target } : win))
          } else if (id.startsWith('ext:')) {
            if (target === 'min') minimizeExternalApp(id.slice(4))
            else setExternalWindows(list => list.map(win => `ext:${win.id}` === id ? { ...win, state: target } : win))
          } else if (id.startsWith('plugin:')) {
            if (target === 'min') minimizePlugin(id.slice(7))
            else setPluginWindows(list => list.map(win => `plugin:${win.key}` === id ? { ...win, state: target } : win))
          }
          if (target !== 'min') setActiveWindow(id)
          await waitForDesktop(() => desktopApi.current.getState().windows.find(win => win.id === id && win.state === target), signal)
          if (target !== 'min') await focusEditor()
          return { windowId: id }
        } else throw desktopError('不支持的桌面操作。')
      }
      await waitForDesktop(() => {
        const current = desktopApi.current.getState()
        return current.activeWindow === id && current.windows.find(win => win.id === id && win.state !== 'min')
      }, signal)
      await focusEditor()
      return { windowId: id }
    },
  }
  React.useEffect(() => {
    if (!portal || !rpc?.call) return
    const client = startDesktopClient({ rpc, getState: () => desktopApi.current.getState(),
      execute: (command, signal, invoke) => command.action === 'taskbar_read' ? desktopApi.current.readTaskbar(command) : command.action === 'app_result' ? playback.finish(command, control.getSnapshot().controlId)
        : control.run(command, signal, active => command.action === 'app_invoke' ? playback.invoke(command, invoke) : desktopApi.current.execute(command, active)),
      subscribe: notify => { const off = control.subscribe(notify); configListeners.current.add(notify)
        return () => { off(); configListeners.current.delete(notify) } },
      onActivity: activity => setAssistantActivity(activity),
      onDisconnect: () => {
        const wasControlling = control.getSnapshot().owner === 'assistant'
        setAssistantActivity(null)
        control.takeOver()
        if (wasControlling) showError('助手连接已断开，桌面已交还给你。')
      } })
    desktopClient.current = client
    return () => { desktopClient.current = null; taskbarGrants.current.clear(); client.dispose() }
  }, [portal, rpc, control])

  const historyFor = (appId, win) => {
    const belongs = row => row.appId === appId && (!win || (row.session.id === win.session?.id && vscodeFolderKey(row.session.cwd) === vscodeFolderKey(win.rootPath)))
    const rows = playback.history().filter(belongs)
    const windowId = win ? `vscode:${win.key}` : appId
    const inFront = activeWindow === windowId || dockActive(windowId)
    return rows.length ? h(AppToolHistory, { appId, rows, pending: playback.pending(belongs), onPlayingHeading: setPlayingHeading, playing: inFront && playing && belongs(playing) ? playing : null, animation: toolPrefs.animations[playing?.tool] || toolPrefs.animation }) : null
  }

  // 这一块是助手的"住处"：用第一人称说话，名字和会话只作为落款。
  const assistantName = brainProfile?.name || '助手'
  const pointerActivity = assistantActivity?.sessionId === controlState.sessionId ? assistantActivity : null
  const stream = pointerActivity?.messages?.findLast(row => row.role === 'assistant' && row.streaming)
  const publicText = stream?.text?.trim().replace(/\s+/gu, ' ')
  // 尾标只说这一件事：她正在做什么、做完了没有。应用名由窗口本身说明，不再挤在标签里。
  const playingHeadline = playing ? toolHeadline(playing) : ''
  const pointerStatus = playing ? playing.done ? (playing.failed ? `${playingHeadline}失败` : `已${playingHeadline}`) : `正在${playingHeadline}`
    : pointerActivity?.phase === 'responding' && publicText ? publicText.slice(-80)
    : pointerActivity && pointerActivity.phase !== 'idle' ? [pointerActivity.label, pointerActivity.summary].filter(Boolean).join(' · ')
    : ''
  const transcriptEmpty = !(assistantActivity?.messages?.length || assistantActivity?.toolEvents?.length)
  const quietPhase = !assistantActivity || ['idle', 'paused'].includes(assistantActivity.phase)
  const busyPhase = ['starting', 'thinking', 'executing', 'responding'].includes(assistantActivity?.phase)
  // 空着的会话区不摆一块黑板：没有人说话的时候，屋子里得有一句人话。
  const welcomeLine = !transcriptEmpty ? ''
    : assistantActivity?.phase === 'paused' ? '停在这儿了。桌面还是我看着，你说继续我就接着做。'
    : quietPhase ? '这屋子现在归我看着。想让我做什么，直接说；也可以自己动手——我立刻让开。'
    : busyPhase ? '正在做事。你可以看着，也可以随时插一句。'
    : ''

  // 终端里的 `open <应用>`：只列桌面上真能打开的东西，打开的路径和图标双击走同一条
  const launcherApps = [
    { id: 'dsh', label: 'DeepSeek Harness' },
    ...(installedApps.has('vscode') ? [{ id: 'vscode', label: 'Visual Studio Code' }] : []),
    ...(installedApps.has('lanchat') ? [{ id: 'lanchat', label: '局域网聊天' }] : []),
    ...(installedApps.has('browser') ? [{ id: 'browser', label: '浏览器' }] : []),
    { id: 'settings', label: '设置' },
  ]
  const openLauncherApp = id => {
    debug.add(debug.trace(), '终端', appName(id), '请求打开应用')
    if (id === 'dsh') return openWindow()
    if (id === 'vscode') return openVscode()
    if (id === 'lanchat') return openLanChat()
    if (id === 'browser') return openBrowser()
    if (id === 'terminal') return openTerminal()
    if (id === 'settings') return openSettingsPanel()
    return undefined
  }

  const allEntries = [
    { id: 'dsh', label: 'DeepSeek Harness', icon: DshMark, kind: 'app', open: openWindow },
    { id: 'settings', label: '设置', icon: SettingsGlyph, kind: 'app', open: openSettingsPanel },
    { id: `plugin:${WORLD_SETTINGS.key}`, label: WORLD_SETTINGS.label, icon: WORLD_SETTINGS.icon, note: WORLD_SETTINGS.description, kind: 'app', open: () => openPlugin(WORLD_SETTINGS.key) },
    ...HOST_PANELS.map(page => ({ id: page.id, label: page.label, kind: 'app', note: page.note,
      icon: PluginsGlyph, open: () => openHostPage(page.id) })),
    ...(installedApps.has('vscode') ? [{ id: 'vscode', label: 'Visual Studio Code', icon: VscodeGlyph, kind: 'app', open: () => openVscode() }] : []),
    ...(installedApps.has('lanchat') ? [{ id: 'lanchat', label: '局域网聊天', icon: LanChatGlyph, kind: 'app', open: openLanChat }] : []),
    ...(installedApps.has('browser') ? [{ id: 'browser', label: '浏览器', icon: BrowserGlyph, kind: 'app',
      attrs: { 'data-world-browser-icon': true }, open: openBrowser }] : []),
    ...(installedApps.has('terminal') ? [{ id: 'terminal', label: '终端', icon: TerminalGlyph, kind: 'app',
      attrs: { 'data-world-terminal-icon': true }, open: openTerminal }] : []),
    ...JOURNAL_APPS.map(app => ({ id: `plugin:${app.key}`, label: app.label, icon: app.icon, kind: 'app',
      attrs: { 'data-world-journal-icon': app.key }, open: () => openPlugin(app.key) })),
    ...TASK_APPS.map(app => ({ id: `plugin:${app.key}`, label: app.label, icon: app.icon, kind: 'app',
      attrs: { 'data-world-task-icon': app.key }, open: () => openPlugin(app.key) })),
    ...[...PROCESS_APPS, DEBUG_APP].map(app => ({ id: `plugin:${app.key}`, label: app.label, icon: app.icon, kind: 'app',
      attrs: { 'data-world-processes-icon': app.key }, open: () => openPlugin(app.key) })),
    ...INTERNET_APPS.map(app => ({ id: `plugin:${app.key}`, label: app.label, icon: app.icon, kind: 'app',
      attrs: { 'data-world-internet-icon': app.key }, open: () => openPlugin(app.key) })),
    ...externalApps.map(app => ({ id: app.id, label: app.name, kind: 'external', app,
      attrs: { 'data-world-external-icon': app.id },
      icon: () => h(ExternalAppGlyph, { app }), open: () => openExternalApp(app.id) })),
    ...fileLinks.map(link => ({ id: link.id, label: link.name, kind: link.type === 'directory' ? 'directory' : 'file',
      path: link.path, link, icon: () => h(FileLinkGlyph, { name: link.name, type: link.type }), open: () => openFileLink(link) })),
    ...holders.map(holder => ({ id: holder.id, label: holder.name, kind: 'holder', holder,
      icon: () => h(HolderGlyph), open: () => openHolder(holder) })),
  ]
  const entryById = id => allEntries.find(entry => entry.id === id)
  const contained = new Set(holders.flatMap(holder => holder.items))
  // 设置、日记、待办只在开始菜单里：桌面上留出位置给真正要用的东西。（垃圾箱还留在桌面。）
  const desktopEntries = allEntries.filter(entry => !contained.has(entry.id) && !DESKTOP_HIDDEN.has(entry.id))
  const menuEntry = contextMenu ? entryById(contextMenu.appId) : null
  const holderHasFiles = holder => holder.items.some(id => {
    const entry = entryById(id)
    return entry?.kind === 'file' || entry?.kind === 'directory'
  })
  // 开始菜单的搜索：应用、文件、收纳盒和整页插件都在同一张表里，按名字和用途匹配。
  const noteOf = id => id === 'settings' ? '原生设置面板'
    : ([DEBUG_APP, ...JOURNAL_APPS, ...TASK_APPS, ...PROCESS_APPS, ...INTERNET_APPS].find(app => `plugin:${app.key}` === id)?.description || '')
  // 手机页面上不给关机/重启：那一按会把连着手机的服务一起关掉，而手机又没法把它开回来。
  const powerRows = phone || globalThis.__WORLD_MOBILE_ACCESS__ ? [] : [
    { key: 'power:shutdown', label: '关机', note: '退出 DSH 主程序', hint: '电源',
      icon: () => h(PowerGlyph, { size: 20 }), open: () => { void requestPower('shutdown') } },
    { key: 'power:restart', label: '重启', note: '重新打开 DSH 主程序', hint: '电源',
      icon: () => h(PowerGlyph, { size: 20 }), open: () => { void requestPower('restart') } },
  ]
  const pbnpmInstall = usePbnpmEntry(rpc, startOpen, showNotice, showError)
  const searchCatalog = [{ ...pbnpmInstall, hint: '插件', icon: PluginsGlyph },
    ...globalThis.__WORLD_MOBILE_ACCESS__ ? [] : [{ key: 'mobile', label: '手机连接', note: '扫码打开 world', hint: '应用',
      icon: () => h(MobileGlyph, { size: 22 }), open: () => { setStartOpen(false); setMobileOpen(true) } }],
    ...powerRows,
    ...allEntries.map(entry => ({ key: entry.id, label: entry.label, note: entry.note || entry.path || entry.app?.description || noteOf(entry.id),
      hint: KIND_HINTS[entry.kind] || '应用', icon: entry.icon, open: entry.open })),
    ...pluginApps.map(app => ({ key: `page:${app.key}`, label: app.label, note: '', hint: '整页插件',
      icon: () => h(PluginGlyph, { icon: app.icon, size: 22 }), open: () => openPlugin(app.key) })),
  ]
  const startTerm = startQuery.trim().toLowerCase()
  const startResults = !startTerm ? [] : searchCatalog
    .filter(row => `${row.label} ${row.hint} ${row.note || ''} ${row.key}`.toLowerCase().includes(startTerm))
    .slice(0, 12)
  const startHitIndex = Math.min(startHit, Math.max(0, startResults.length - 1))
  const openStartResult = row => { if (!row) return; row.open(); setStartOpen(false) }
  // 菜单一屏放不下时得让人看得出来：Chromium 在 Windows 上用覆盖式滚动条，
  // 手指不动它就不出现（::-webkit-scrollbar 也管不到），所以改成内容两端渐隐。
  const startBodyRef = React.useRef(null)
  const startBodyKey = [startOpen, startTerm, installedApps.size, externalApps.length, pluginApps.length].join('|')
  React.useEffect(() => {
    const node = startBodyRef.current
    if (!node || !startOpen) return
    const sync = () => {
      node.classList.toggle('is-scrolled', node.scrollTop > 2)
      node.classList.toggle('is-more', node.scrollTop + node.clientHeight < node.scrollHeight - 2)
    }
    sync()
    node.addEventListener('scroll', sync, { passive: true })
    const observer = new ResizeObserver(sync)
    observer.observe(node)
    return () => { node.removeEventListener('scroll', sync); observer.disconnect() }
  }, [startBodyKey])
  // 开始菜单里每一行整块可点：命中行里那颗按钮时交给按钮自己处理，不要触发两次。
  const openCard = (event, open) => { if (event.target.closest('button')) return; open() }
  // 键盘走列表：方向键在应用 / 插件里上下走，Enter 打主操作（未安装是「安装」，否则「打开」）。
  // 行本身不是按钮（里面已经有按钮了），所以给它 tabIndex=-1 只接受程序聚焦，Tab 仍然只落在真按钮上。
  const startRowSelector = '.world-app-card, .world-plugin-card'
  const stepStartRow = (host, delta) => {
    const rows = [...(host || startPanelRef.current)?.querySelectorAll(startRowSelector) || []]
    if (!rows.length) return false
    const current = document.activeElement?.closest?.(startRowSelector)
    const index = current ? rows.indexOf(current) : (delta > 0 ? -1 : rows.length)
    rows[Math.max(0, Math.min(rows.length - 1, index + delta))]?.focus()
    return true
  }
  const startRowKeyDown = event => {
    const row = event.target.closest?.(startRowSelector)
    if (!row) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      stepStartRow(event.currentTarget, event.key === 'ArrowDown' ? 1 : -1)
    } else if (event.key === 'Enter' || event.key === ' ') {
      // 主操作优先：没装的应用按 Enter 是「安装」，装好的就是「打开」。
      const primary = row.querySelector('.world-app-install') || row.querySelector('.world-app-open') || row
      event.preventDefault()
      primary.click()
    }
  }
  React.useEffect(() => {
    startPanelRef.current?.querySelectorAll('.world-app-card').forEach(row => {
      if (!row.hasAttribute('tabindex')) row.setAttribute('tabindex', '-1')
    })
  }, [startBodyKey])

  const desktop = h(React.Fragment, null,
    h(AssistantPointer, { control, pointer: assistantPointer, name: assistantName, status: pointerStatus }),
    h('div', {
      className: 'world-wall', 'aria-hidden': true,
      'data-world-wallpaper': wallpaperConfig.preset,
      style: wallpaperStyle(wallpaperConfig),
      onClick: () => { setSelected(false); setStartOpen(false) },
      // 右键先给菜单：个性化（原来那一步）和刷新（重读桌面数据并重排图标）。
      onContextMenu: event => {
        setSelected(false)
        openContextMenu(event, null, '桌面', 'wall')
      },
    },
      h('div', { className: 'world-wall-scrim', 'aria-hidden': true }),
      h('div', { className: 'world-bloom' },
        h('i', { className: 'world-rib world-r1' }), h('i', { className: 'world-rib world-r2' }),
        h('i', { className: 'world-rib world-r3' }), h('i', { className: 'world-rib world-r4' }),
        h('i', { className: 'world-rib world-r5' }), h('i', { className: 'world-core' })),
      h('div', { className: 'world-floor-wrap' }, h('div', { className: 'world-floor' })),
      h('div', { className: 'world-vignette' })),
    h('div', {
      className: 'world-icons', ref: iconsRef,
      inert: phone && (phoneRecent || (activeWindow !== 'desktop' && taskbarWindows.some(item => item.id === activeWindow && !item.minimized))) ? true : undefined,
      onPointerDown: beginIconDrag,
      onClickCapture: event => { if (suppressIconClickRef.current) { event.preventDefault(); event.stopPropagation() } },
      onDoubleClickCapture: event => { if (suppressIconClickRef.current) { event.preventDefault(); event.stopPropagation() } },
    },
      // A hidden walker would still hit-test every open window on pointer movement.
      depth && !phone && !immersive && h(DeskWalker, { phase: assistantActivity?.phase || 'idle' }),
      ...desktopEntries.map(entry => h('button', {
        key: entry.id, type: 'button',
        className: `world-desktop-icon${entry.id === 'dsh' && selected ? ' selected' : ''}`,
        'data-world-icon-id': entry.id, 'data-world-icon-kind': entry.kind,
        ...entry.attrs,
        'aria-label': entry.label, title: entry.label,
        onClick: phone ? () => { setPhoneRecent(false); entry.open() } : entry.id === 'dsh' ? () => setSelected(true) : undefined,
        onDoubleClick: phone ? undefined : entry.open,
        onKeyDown: event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); entry.open() } },
        onContextMenu: event => openContextMenu(event, entry.id, entry.label, entry.kind),
      }, h('span', { className: 'world-glyph' }, h(entry.icon)),
      h('span', { className: 'world-icon-label' }, entry.label)))),
    h('section', {
      className: `world-window-frame${state === 'closed' ? ' is-closed' : ''}${state === 'min' ? ' is-min' : ''}${state === 'max' ? ' is-max' : ''}`,
      'aria-label': 'DeepSeek Harness 窗口', 'aria-hidden': state === 'closed' || state === 'min',
      style: { zIndex: zIndexOf('dsh') },
    },
    h('header', {
      className: 'world-titlebar', onPointerDown: beginDrag, onPointerMove: moveDrag,
      onPointerUp: endDrag, onPointerCancel: endDrag, onDoubleClick: toggleFromTitlebar,
    },
      sidebarControl && h('button', {
        type: 'button', className: 'world-sidebar-toggle', 'data-world-sidebar-toggle': true,
        'aria-label': hostSidebar.collapsed ? '展开聊天列表' : '收起聊天列表', 'aria-expanded': !hostSidebar.collapsed,
        title: hostSidebar.collapsed ? '展开聊天列表' : '收起聊天列表', disabled: hostSidebar.blocked,
        onPointerDown: event => event.stopPropagation(), onDoubleClick: event => event.stopPropagation(),
        onClick: () => toggleSidebar(),
      }, h('svg', { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, 'aria-hidden': true },
        h('rect', { x: 3, y: 4, width: 18, height: 16, rx: 2 }), h('path', { d: 'M9 4v16' }))),
      h('div', { className: `world-title${sidebarControl ? ' has-sidebar-control' : ''}` }, h(DshMark, { size: 16 }), h('span', null, 'DeepSeek Harness')),
      h(WindowControls, { state, pinned: isPinned('dsh'), onTogglePin: () => toggleWindowPin('dsh'),
        onMinimize: minimize, onToggleMaximize: toggleMaximize, onClose: closeWindow })),
    state === 'normal' ? ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'].map(edge => h('div', {
      key: edge, className: `world-resize-handle world-resize-${edge}`, 'aria-hidden': true,
      onPointerDown: beginResize(edge), onPointerMove: moveDrag, onPointerUp: endDrag, onPointerCancel: endDrag,
    })) : null,
    !rootReady && state !== 'closed' && state !== 'min'
      ? h('div', { className: 'world-root-warning', role: 'status' }, '未检测到宿主界面容器 #root')
      : null),
    h('div', {
      className: `world-start${startOpen ? ' open' : ''}`, 'aria-label': '开始菜单', 'aria-hidden': !startOpen,
      ref: startPanelRef, onKeyDown: startRowKeyDown,
      // 菜单里的右键不弹宿主默认菜单：这里的行没有桌面图标那套右键动作，弹出来只会是干扰。
      onContextMenu: event => event.preventDefault(),
    },
      h('div', { className: 'world-start-search' },
        h('svg', { className: 'world-start-search-glyph', width: 14, height: 14, viewBox: '0 0 16 16', 'aria-hidden': true },
          h('circle', { cx: 7, cy: 7, r: 4.6, fill: 'none', stroke: 'currentColor', strokeWidth: 1.4 }),
          h('path', { d: 'M10.4 10.4 L14 14', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' })),
        h('input', {
          ref: startSearchRef, type: 'text', value: startQuery, spellCheck: false,
          className: 'world-start-search-input', 'data-world-start-search': true,
          placeholder: '搜索应用、文件、插件', 'aria-label': '搜索应用、文件、插件',
          tabIndex: startOpen ? undefined : -1,
          onChange: event => { setStartQuery(event.target.value); setStartHit(0) },
          onKeyDown: event => {
            // 有搜索结果时方向键在结果里走；没有结果（也就是没在搜）时，方向键把焦点送进下面的列表。
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault(); event.stopPropagation()
              const step = event.key === 'ArrowDown' ? 1 : -1
              if (!startResults.length) { stepStartRow(startPanelRef.current, step); return }
              setStartHit(step > 0
                ? Math.min(startHitIndex + 1, Math.max(0, startResults.length - 1))
                : Math.max(0, startHitIndex - 1))
            } else if (event.key === 'Enter') {
              event.preventDefault(); event.stopPropagation()
              openStartResult(startResults[startHitIndex])
            } else if (event.key === 'Escape') {
              // The first Escape clears the query; only the second one closes the menu (the global handler's job).
              event.preventDefault(); event.stopPropagation()
              if (startQuery) { setStartQuery(''); setStartHit(0) } else setStartOpen(false)
            }
          },
        }),
        startQuery
          ? h('button', {
            type: 'button', className: 'world-start-search-clear', 'aria-label': '清空搜索',
            onClick: () => { setStartQuery(''); setStartHit(0); startSearchRef.current?.focus() },
          }, '×')
          : null),
      h('div', { className: 'world-start-body', ref: startBodyRef },
        startTerm
          ? h('section', { className: 'world-start-group' },
            h('div', { className: 'world-start-group-title' }, '搜索结果',
              h('span', null, startResults.length ? `${startResults.length} 项` : '没有匹配')),
            startResults.length === 0
              ? h('div', { className: 'world-start-empty' }, `没有找到「${startQuery.trim()}」。`)
              : startResults.map((row, index) => h('button', {
                key: row.key, type: 'button',
                className: `world-search-result${index === startHitIndex ? ' on' : ''}`,
                'data-world-search-result': row.key,
                onClick: () => openStartResult(row),
                onMouseEnter: () => setStartHit(index),
              },
              h('span', { className: 'world-search-result-icon' }, h(row.icon)),
              h('span', { className: 'world-search-result-text' },
                h('strong', null, row.label),
                h('span', null, row.note || row.hint)))))
          : h(React.Fragment, null,
            h('section', { className: 'world-start-group' },
          h('div', { className: 'world-start-group-title' }, '应用',
            externalApps.length ? h('span', null, `${externalApps.length} 个外部应用`) : null),
          // 顺序按「先干什么、后干什么」排：日记/待办这些天天点的在最上面，「设置 / 插件管理」
          // 这种配置入口沉到最后。以前设置排第一行，每次开菜单第一眼看到的是配置项而不是要用的东西。
          ...JOURNAL_APPS.map(app => h('div', {
            key: app.key, className: 'world-app-card', 'data-world-app-card': app.key,
            onClick: event => openCard(event, () => openPlugin(app.key)),
          },
            h('span', { className: 'world-app-card-icon' }, h(app.icon, { size: 34 })),
            h('div', { className: 'world-app-card-info' }, h('strong', null, app.label), h('span', null, app.description)),
            h('button', { type: 'button', className: 'world-app-open', onClick: () => openPlugin(app.key) }, '打开'))),
          ...[...TASK_APPS, ...PROCESS_APPS, DEBUG_APP, ...INTERNET_APPS].map(app => h('div', {
            key: app.key, className: 'world-app-card', 'data-world-app-card': app.key,
            onClick: event => openCard(event, () => openPlugin(app.key)),
          },
            h('span', { className: 'world-app-card-icon' }, h(app.icon, { size: 34 })),
            h('div', { className: 'world-app-card-info' }, h('strong', null, app.label), h('span', null, app.description)),
            h('button', { type: 'button', className: 'world-app-open', onClick: () => openPlugin(app.key) }, '打开'))),
          h('div', {
            className: 'world-app-card', 'data-world-app-card': 'vscode',
            onClick: event => openCard(event, () => { if (installedApps.has('vscode')) openVscode() }),
          },
            h('span', { className: 'world-app-card-icon' }, h(VscodeGlyph, { size: 34 })),
            h('div', { className: 'world-app-card-info' }, h('strong', null, 'Visual Studio Code'), h('span', null, '轻量代码编辑器')),
            installedApps.has('vscode')
              ? h(React.Fragment, null,
                h('button', { type: 'button', className: 'world-app-open', onClick: () => openVscode() }, '打开'),
                h('button', { type: 'button', className: 'world-app-uninstall', onClick: uninstallVscode }, '卸载'))
              : h('button', { type: 'button', className: 'world-app-install', onClick: installVscode }, '安装')),
          h('div', {
            className: 'world-app-card', 'data-world-app-card': 'lanchat',
            onClick: event => openCard(event, () => { if (installedApps.has('lanchat')) openLanChat() }),
          },
            h('span', { className: 'world-app-card-icon' }, h(LanChatGlyph, { size: 34 })),
            h('div', { className: 'world-app-card-info' }, h('strong', null, '局域网聊天'), h('span', null, '发现局域网里的 dsh · 私聊群聊')),
            installedApps.has('lanchat')
              ? h(React.Fragment, null,
                h('button', { type: 'button', className: 'world-app-open', onClick: openLanChat }, '打开'),
                h('button', { type: 'button', className: 'world-app-uninstall', onClick: uninstallLanChat }, '卸载'))
              : h('button', { type: 'button', className: 'world-app-install', onClick: installLanChat }, '安装')),
          h('div', {
            className: 'world-app-card', 'data-world-app-card': 'browser',
            onClick: event => openCard(event, () => { if (installedApps.has('browser')) openBrowser() }),
          },
            h('span', { className: 'world-app-card-icon' }, h(BrowserGlyph, { size: 34 })),
            h('div', { className: 'world-app-card-info' }, h('strong', null, '浏览器'), h('span', null, '内置网页窗口 · 多标签')),
            installedApps.has('browser')
              ? h(React.Fragment, null,
                h('button', { type: 'button', className: 'world-app-open', 'data-world-browser-open': true, onClick: openBrowser }, '打开'),
                h('button', { type: 'button', className: 'world-app-uninstall', onClick: uninstallBrowser }, '卸载'))
              : h('button', { type: 'button', className: 'world-app-install', onClick: installBrowser }, '安装')),
          h('div', {
            className: 'world-app-card', 'data-world-app-card': 'terminal',
            onClick: event => openCard(event, () => { if (installedApps.has('terminal')) openTerminal() }),
          },
            h('span', { className: 'world-app-card-icon' }, h(TerminalGlyph, { size: 34 })),
            h('div', { className: 'world-app-card-info' }, h('strong', null, '终端'), h('span', null, '命令行窗口 · 在会话目录里跑命令')),
            installedApps.has('terminal')
              ? h(React.Fragment, null,
                h('button', { type: 'button', className: 'world-app-open', 'data-world-terminal-open': true, onClick: openTerminal }, '打开'),
                h('button', { type: 'button', className: 'world-app-uninstall', onClick: uninstallTerminal }, '卸载'))
              : h('button', { type: 'button', className: 'world-app-install', onClick: installTerminal }, '安装')),
          !globalThis.__WORLD_MOBILE_ACCESS__ && h('div', {
            className: 'world-app-card', 'data-world-app-card': 'mobile',
            onClick: event => openCard(event, () => { setStartOpen(false); setMobileOpen(true) }),
          },
            h('span', { className: 'world-app-card-icon' }, h(MobileGlyph)),
            h('div', { className: 'world-app-card-info' }, h('strong', null, '手机连接'), h('span', null, '扫码打开 world')),
            h('button', { type: 'button', className: 'world-app-open', 'data-world-mobile-open': true,
              onClick: () => { setStartOpen(false); setMobileOpen(true) } }, '打开')),
          // World and DSH settings deliberately open in separate windows.
          h('div', { className: 'world-app-card', 'data-world-app-card': WORLD_SETTINGS.key,
            onClick: event => openCard(event, () => openPlugin(WORLD_SETTINGS.key)) },
            h('span', { className: 'world-app-card-icon' }, h(SettingsGlyph, { size: 34 })),
            h('div', { className: 'world-app-card-info' }, h('strong', null, WORLD_SETTINGS.label), h('span', null, WORLD_SETTINGS.description)),
            h('button', { type: 'button', className: 'world-app-open', onClick: () => openPlugin(WORLD_SETTINGS.key) }, '打开')),
          h('div', {
            key: 'settings', className: 'world-app-card', 'data-world-app-card': 'settings',
            onClick: event => openCard(event, openSettingsPanel),
          },
            h('span', { className: 'world-app-card-icon' }, h(SettingsGlyph, { size: 34 })),
            h('div', { className: 'world-app-card-info' }, h('strong', null, '设置'), h('span', null, '原生设置面板 · 打开在 DSH 窗口里')),
            h('button', { type: 'button', className: 'world-app-open', 'data-world-settings-open': true, onClick: openSettingsPanel }, '打开')),
          ...HOST_PANELS.map(page => h('div', {
            key: page.id, className: 'world-app-card', 'data-world-app-card': page.id,
            onClick: event => openCard(event, () => openHostPage(page.id)),
          },
            h('span', { className: 'world-app-card-icon' }, h(PluginsGlyph, { size: 34 })),
            h('div', { className: 'world-app-card-info' }, h('strong', null, page.label), h('span', null, page.note)),
            h('button', { type: 'button', className: 'world-app-open', 'data-world-host-panel': page.id, onClick: () => openHostPage(page.id) }, '打开'))),
          h('div', { className: 'world-external-cards' },
            ...externalApps.map(app => h('div', {
              key: app.id, className: 'world-app-card', 'data-world-app-card': app.id,
              onClick: event => openCard(event, () => openExternalApp(app.id)),
            },
              h('span', { className: 'world-app-card-icon' }, h(ExternalAppGlyph, { app, size: 34 })),
              h('div', { className: 'world-app-card-info' }, h('strong', null, app.name), h('span', null, app.description || '外部应用包')),
              h('button', { type: 'button', className: 'world-app-open', onClick: () => openExternalApp(app.id) }, '打开'),
              h('button', { type: 'button', className: 'world-app-uninstall', onClick: () => uninstallExternalApp(app.id) }, '卸载'))))
          ),
        h('section', { className: 'world-start-group' },
          h('div', { className: 'world-start-group-title' }, '插件',
            pluginApps.length ? h('span', null, `${pluginApps.length} 个整页插件`) : null),
          h('button', { type: 'button', className: 'world-plugin-card', 'data-world-plugin-card': 'pbnpm',
            disabled: pbnpmInstall.busy, onClick: pbnpmInstall.open },
            h('span', { className: 'world-plugin-card-icon' }, h(PluginsGlyph, { size: 22 })),
            h('span', { className: 'world-plugin-card-info' }, h('strong', null, pbnpmInstall.label), h('span', null, pbnpmInstall.note)),
            h('span', { className: 'world-plugin-card-action' }, pbnpmInstall.action)),
          pluginApps.length === 0
            ? h('div', { className: 'world-start-empty' }, '未检测到注册整页的插件')
            : pluginApps.map(app => {
              const win = pluginWindows.find(item => item.key === app.key)
              return h('button', {
                key: app.key, type: 'button', className: 'world-plugin-card',
                'data-world-plugin-card': app.key, 'aria-label': `${app.label} 插件`,
                onClick: () => openPlugin(app.key),
              },
              h('span', { className: 'world-plugin-card-icon' }, h(PluginGlyph, { icon: app.icon, size: 22 })),
              h('span', { className: 'world-plugin-card-info' },
                h('strong', null, app.label),
                h('span', null, win ? (win.state === 'min' ? '已最小化' : '运行中') : '整页插件')),
              h('span', { className: 'world-plugin-card-action' }, win && win.state !== 'min' ? '置顶' : '打开'))
            })))),
      // 底部状态栏：助手个性化原本挂在顶部标题行，跟着那颗 18px 的「应用」大标题一起
      // 和下面的分组标题撞名字；现在标题没了，个性化与键盘提示合成一条安静的页脚。
      h('div', { className: 'world-start-foot' },
        h('button', {
          type: 'button', className: 'world-start-personalize',
          'data-world-personalize': true, onClick: openPersonalization,
        },
        h('svg', { width: 13, height: 13, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', 'aria-hidden': true },
          h('path', { d: 'M4 7h10M18 7h2M4 17h4M12 17h8' }),
          h('circle', { cx: 16, cy: 7, r: 2.2 }), h('circle', { cx: 10, cy: 17, r: 2.2 })),
        '助手个性化'),
        h('div', { className: 'world-start-foot-right' },
          h('span', { className: 'world-start-hint' }, startTerm ? 'Enter 打开 · Esc 清空' : '方向键选择 · Enter 打开'),
          powerRows.length
            ? h('button', {
              type: 'button', className: `world-start-power${powerMenu ? ' on' : ''}`,
              'data-world-power': true, title: '关机 / 重启 DSH 主程序', 'aria-label': '电源',
              'aria-haspopup': 'menu', 'aria-expanded': Boolean(powerMenu),
              onClick: openPowerMenu,
            }, h(PowerGlyph, { size: 16 }))
            : null))),
    h('div', { className: 'world-phone-status', 'aria-hidden': !phone }, h('span', null, 'world'),
      phone && h('div', { className: 'world-clock', ref: clockRef },
        h('div', { 'data-world-time': true }, clock?.time || ''), h('div', { className: 'world-date', 'data-world-date': true }, clock?.date || ''))),
    phone && phoneRecent && h('section', { className: 'world-phone-switcher', 'aria-label': '应用切换', ref: recentRef },
      h('header', null, h('strong', null, '运行中的应用'),
        // 无障碍名字里必须带上可见的「完成」：否则语音输入喊「完成」匹配不上（WCAG 2.5.3）
        h('button', { type: 'button', onClick: () => setPhoneRecent(false), 'aria-label': '完成，收起应用切换' }, '完成')),
      h('div', { className: 'world-phone-running' },
        taskbarWindows.length ? taskbarWindows.map(item => h('button', {
          key: item.id, type: 'button', 'data-world-phone-window': item.id,
          onClick: () => restoreWindow(item.id),
        }, h('span', { className: 'world-phone-running-icon' }, item.glyph),
        h('span', null, h('strong', null, item.label), h('small', null, item.minimized ? '已最小化' : '运行中'))))
          : h('p', null, '还没有打开的应用'))),
    h('div', { className: 'world-taskbar' },
      phone && h('nav', { className: 'world-phone-nav', 'aria-label': '手机导航' },
        h('button', { type: 'button', className: 'world-start-button', 'aria-label': '全部应用', 'aria-expanded': startOpen,
          onClick: () => { setPhoneRecent(false); setStartOpen(open => !open) } }, h(PhoneGlyph, { kind: 'apps' })),
        h('button', { type: 'button', 'aria-label': '返回桌面', onClick: showPhoneHome }, h(PhoneGlyph, { kind: 'home' })),
        h('button', { type: 'button', 'aria-label': '切换应用', 'aria-expanded': phoneRecent,
          onClick: () => { setStartOpen(false); setPhoneRecent(open => !open) } }, h(PhoneGlyph, { kind: 'recent' }))),
      h(WorldVersion, { rpc, version: WORLD_VERSION, portal }),
      h('div', { className: 'world-taskbar-center' },
        messageBox(phone),
        h('button', {
          className: `world-start-button${startOpen ? ' on' : ''}`, type: 'button', title: '开始',
          'aria-label': '开始', 'aria-expanded': startOpen, onClick: () => setStartOpen(open => !open),
        }, h('svg', { width: 20, height: 20, viewBox: '0 0 20 20', 'aria-hidden': true },
          h('rect', { x: 1, y: 1, width: 8, height: 8, rx: 1, fill: 'currentColor' }),
          h('rect', { x: 11, y: 1, width: 8, height: 8, rx: 1, fill: 'currentColor' }),
          h('rect', { x: 1, y: 11, width: 8, height: 8, rx: 1, fill: 'currentColor' }),
          h('rect', { x: 11, y: 11, width: 8, height: 8, rx: 1, fill: 'currentColor' }))),
        taskbarWindows.length > 0
          ? h('div', { className: 'world-taskbar-apps' }, taskbarWindows.map((item, index) =>
            h('button', {
              key: item.id, type: 'button',
              className: `world-taskbar-app${item.active ? ' on' : ''}${item.minimized ? ' is-min' : ''}`,
              'data-world-taskbar': item.id, 'aria-label': `${item.label}（窗口 ${index + 1}）`,
              title: item.minimized ? `${item.label} · 已最小化，点击还原` : `${item.label} · 点击最小化`,
              onClick: () => taskbarToggle(item.id),
            },
            h('span', { className: 'world-taskbar-app-icon' }, item.glyph),
            h('span', { className: 'world-taskbar-app-name' }, item.label))))
          : null),
      h('div', { className: 'world-taskbar-right' },
        h('button', {
          type: 'button', className: `world-control-button${controlState.owner === 'assistant' ? ' on' : ''}`,
          'data-world-control-button': true, 'aria-pressed': controlState.owner === 'assistant',
          'aria-label': controlState.owner === 'assistant' ? '换你来' : controlState.phase === 'granting' ? '取消交接' : '交给助手',
          title: controlState.owner === 'assistant' ? '换你来 · 现在这间屋子看着的是助手'
            : controlState.phase === 'granting' ? '正在交接 · 点击取消' : '交给助手 · 现在这间屋子归你',
          onClick: async () => {
            if (control.getSnapshot().owner === 'assistant' || control.getSnapshot().phase === 'granting') control.takeOver()
            else {
              try {
                const granted = await control.handoff(async () => {
                  const info = await brainCall('get', {})
                  if (info.setupRequired) {
                    if (control.getSnapshot().phase === 'granting') setBrainSetup({ sessionId: info.sessionId, initialSessionId: session?.id || '' })
                    return null
                  }
                  return brainCall('bind', { sessionId: session?.id || '' })
                })
                if (granted) showNotice('交给我了。你随时可以接手。')
              }
              catch (error) { showError(error.message) }
            }
          },
        }, h(ControlGlyph)),
        h('button', {
          type: 'button', className: `world-depth-toggle${depth ? ' on' : ''}`,
          'data-world-depth-toggle': depth ? 'on' : 'off', 'aria-pressed': depth,
          title: depth ? '关闭 3D 景深' : '开启 3D 景深', 'aria-label': '3D 景深',
          onClick: () => setDepth(value => !value),
        }, h(DepthGlyph, { size: 20 })),
        h(InternetTaskbar, { rpc, onOpen: () => openPlugin('world-internet') }),
        !phone && h('div', { className: 'world-clock', ref: clockRef },
          h('div', { 'data-world-time': true }, clock?.time || ''), h('div', { className: 'world-date', 'data-world-date': true }, clock?.date || ''))),
      !phone && h('button', { type: 'button', className: 'world-show-desktop', 'aria-label': '显示桌面',
        'aria-pressed': Boolean(desktopReturn), title: desktopReturn ? '还原窗口' : '显示桌面',
        onMouseDown: event => { if (event.button === 0) event.preventDefault() }, onClick: toggleShowDesktop })),
    ...(installedApps.has('vscode') ? vscodeWindows.map(win => {
      const isActive = activeWindow === `vscode:${win.key}`
      const holder = win.collectionId ? holders.find(item => item.id === win.collectionId) : null
      const collection = win.collectionId ? (holder ? { id: holder.id, name: holder.name,
        entries: holder.items.map(entryById)
          .filter(item => item && (item.kind === 'file' || item.kind === 'directory'))
          .map(item => ({ name: item.label, path: item.path, type: item.kind })) } : null) : null
      if (win.collectionId && !collection) return null
      return h(VscodeWindow, {
        key: win.key, toolHistory: historyFor('vscode', win),
        replaySearch: playing?.tool === 'grep' && playing.appId === 'vscode' && playing.session.id === win.session?.id && vscodeFolderKey(playing.session.cwd) === vscodeFolderKey(win.rootPath),
        windowKey: win.key, fileSession: win.fileSession, onFileSessionChange: setVscodeFileSession,
        session: win.session, remote, rpc: editorRpc, getDirectoryPicker, getShortcuts,
        desktopOpeningProject: isActive ? openingLink : null, onRunViewer: runViews?.start,
        sessions, SessionProvider, renderSlot, renderFactorySlot, conversationSeat, docking,
        dockedApps: dockedApps.filter(app => app.owner === win.key),
        rootPath: win.rootPath, extraRoots: win.extraRoots, collection, openRequest: win.openRequest,
        immersive: immersive?.target === `vscode:${win.key}`,
        rect: win.rect, isActive, state: win.state || 'normal',
        zIndex: zIndexOf(`vscode:${win.key}`),
        pinned: isPinned(`vscode:${win.key}`),
        onTogglePin: () => toggleWindowPin(`vscode:${win.key}`),
        onClose: () => closeVscode(win.key),
        onMinimize: () => minimizeVscode(win.key),
        onToggleMaximize: () => toggleMaximizeVscode(win.key),
        onDirtyChange: dirty => setVscodeWindowDirty(win.key, dirty),
        onRootChange: (path, append) => updateVscodeRoot(win.key, path, append),
        onBindProjectSession: owner => {
          const matches = w => w.key === win.key && w.rootPath === win.rootPath && w.session?.id === win.session?.id
          if (!vscodeWindowsRef.current.some(matches)) return false
          setVscodeWindows(list => list.map(w => matches(w) ? {...w, session:owner, restoreSessionId:undefined} : w))
          return true
        },
        onOpenInNewWindow: (target, options) => options?.file ? openVscodeFile(target, options) : openVscode(target),
        onFocusFolder: rootPath => Boolean(focusVscodeFolder(rootPath)),
        ...(collection ? {} : { onDesktopRegister: registerDesktopEditor }),
        onDragStart: beginVscodeDrag(win.key),
        onDragMove: moveVscode, onDragEnd: endVscodeDrag,
        onResizeStart: beginVscodeResize(win.key),
        onActivate: () => setActiveWindow(`vscode:${win.key}`),
      })
    }).filter(Boolean) : []),
    lanChatOpen && installedApps.has('lanchat') && h(LanChatWindow, {
      toolHistory: historyFor('lanchat'), rect: lanChatRect, state: lanChatState, rpc,
      zIndex: zIndexOf('lanchat'), pinned: isPinned('lanchat'), onTogglePin: () => toggleWindowPin('lanchat'),
      onClose: closeLanChat, onMinimize: minimizeLanChat, onToggleMaximize: toggleMaximizeLanChat,
      onDragStart: beginLanChatDrag, onDragMove: moveLanChat, onDragEnd: endLanChatDrag,
      onResizeStart: beginLanChatResize, onActivate: () => setActiveWindow('lanchat'),
    }),
    browserOpen && installedApps.has('browser') && h(BrowserWindow, {
      toolHistory: historyFor('browser'), rect: browserRect, state: browserState, active: activeWindow === 'browser' || dockActive('browser'),
      key: browserSession.generation, tabStore: browserSession.store, initialUrl: browserLaunch?.url || '', initialNonce: browserLaunch?.nonce || 0,
      zIndex: zIndexOf('browser'), pinned: isPinned('browser'), onTogglePin: () => toggleWindowPin('browser'),
      // 原生 guest 不参与 DOM 合成：开始菜单/其它应用在前台时隐藏它，避免盖住上层窗口。
      // 钉住后浏览器本来就在最上面，只有另一个钉住窗口压过它时才需要让位。
      suspended: startOpen || phoneRecent || (docking.entry('browser') ? !dockActive('browser') : isPinned('browser')
        ? orderedWindows.at(-1) !== 'browser' && activeWindow !== 'browser' && activeWindow !== 'dsh'
        : activeWindow !== 'browser' && (phone || activeWindow !== 'dsh')),
      onCloseRunTab: runViews?.closeTab, onClose: closeBrowser, onMinimize: minimizeBrowser, onToggleMaximize: toggleMaximizeBrowser,
      onDragStart: beginBrowserDrag, onDragMove: moveBrowser, onDragEnd: endBrowserDrag,
      onResizeStart: beginBrowserResize, onActivate: () => setActiveWindow('browser'),
      onTakeOver: () => control.takeOver(),
    }),
    terminalOpen && installedApps.has('terminal') && h(TerminalWindow, {
      toolHistory: historyFor('terminal'), rect: terminalRect, state: terminalState, rpc, session, active: activeWindow === 'terminal' || dockActive('terminal'),
      zIndex: zIndexOf('terminal'), pinned: isPinned('terminal'), onTogglePin: () => toggleWindowPin('terminal'),
      apps: launcherApps, onOpenApp: openLauncherApp,
      onClose: closeTerminal, onMinimize: minimizeTerminal, onToggleMaximize: toggleMaximizeTerminal,
      onDragStart: beginTerminalDrag, onDragMove: moveTerminal, onDragEnd: endTerminalDrag,
      onResizeStart: beginTerminalResize, onActivate: () => setActiveWindow('terminal'),
    }),
    ...pluginWindows.map(win => {
      const holder = win.key.startsWith('holder:') ? holders.find(item => item.id === win.key) : null
      if (win.key.startsWith('holder:') && !holder) return null
      const app = pluginWindowApp(win)
      const id = `plugin:${win.key}`
      return h(PluginWindow, {
        key: win.key, app, win, toolHistory: historyFor(id), active: activeWindow === id || dockActive(id), renderSlot,
        zIndex: zIndexOf(id), pinned: isPinned(id), onTogglePin: () => toggleWindowPin(id),
        ...(win.conversationSessionId ? { children: h(TaskbarConversation, {
          assistantId: win.conversationSessionId, selectedId: win.viewedSessionId || win.conversationSessionId,
          folder: win.conversationFolder, active: win.state !== 'min' && activeWindow === id && controlState.owner !== 'assistant',
          onSelect: viewedSessionId => setPluginWindows(list => list.map(w => w.key === win.key ? { ...w, viewedSessionId } : w)),
          rpc, sessions, SessionProvider, renderSlot, conversationSeat,
        }) } : {}),
        ...(win.key === WORLD_SETTINGS.key ? { children: h(ToolSettings, { rpc, installed: desktopApps.filter(app => app.installed) }) } : {}),
        ...(JOURNAL_APPS.some(item => item.key === win.key) ? { children: h(JournalPage, { client: journalClient,
          trash: win.key === 'world-trash', visible: win.state !== 'min' && processPanelExposed(id) }) } : {}),
        ...(TASK_APPS.some(item => item.key === win.key) ? { children: h(TasksPage, { rpc,
          visible: win.state !== 'min', onDirtyChange: value => { taskDirtyRef.current = value } }) } : {}),
        ...(win.key === DEBUG_APP.key ? { children: h(DebugLogPage, { log: debug, visible: win.state !== 'min' && processPanelExposed(id) }) } : {}),
        ...(PROCESS_APPS.some(item => item.key === win.key) ? { children: h(ProcessesPage, { rpc, visible: win.state !== 'min', autoSample: processPanelExposed(id) }) } : {}),
        ...(INTERNET_APPS.some(item => item.key === win.key) ? { children: h(InternetPage, { rpc, visible: win.state !== 'min' }) } : {}),
        ...(holder ? { children: h(HolderPage, {
          holder,
          items: holder.items.map(entryById).filter(Boolean),
          onOpen: item => item.open(),
          onRemove: item => removeHolderItem(holder, item.id),
          onRename: () => setRename({ id: holder.id, name: holder.name }),
          onOpenInVscode: () => { debug.add(debug.trace(), '收纳盒', 'VSCode', '打开文件集合'); openVscodeCollection(holder) },
          onDissolve: () => dissolveHolder(holder),
        }) } : {}),
        onActivate: () => focusPlugin(win.key),
        onMinimize: () => minimizePlugin(win.key),
        onToggleMaximize: () => toggleMaximizePlugin(win.key),
        onClose: () => closePlugin(win.key),
        onDragStart: beginPluginDrag(win.key),
        onDragMove: movePluginDrag, onDragEnd: endPluginDrag,
        onResizeStart: beginPluginResize(win.key),
      })
    }),
    ...externalWindows.map(win => {
      const app = externalApps.find(item => item.id === win.id)
      if (!app) return null
      const id = `ext:${win.id}`
      return h(ExternalAppWindow, {
        key: win.id, app, toolHistory: historyFor(id), rect: win.rect, state: win.state,
        zIndex: zIndexOf(id), pinned: isPinned(id), onTogglePin: () => toggleWindowPin(id),
        onActivate: () => setActiveWindow(id),
        onClose: () => closeExternalApp(win.id),
        onMinimize: () => minimizeExternalApp(win.id),
        onToggleMaximize: () => toggleMaximizeExternalApp(win.id),
        onDragStart: beginExternalDrag(win.id),
        onDragMove: moveExternalDrag, onDragEnd: endExternalDrag,
        onResizeStart: beginExternalResize(win.id),
      })
    }),
    personalization && h(WorkbenchSetup, {
      key: 'personalization', editing: true, loading: personalization.loading, loadError: personalization.error,
      initialProfile: personalization.info?.profile,
      onCancel: closePersonalization,
      onSave: async profile => {
        await brainCall('update_profile', { profile, expectedRevision: personalization.info.revision,
          expectedSessionId: personalization.info.sessionId })
        closePersonalization()
        showNotice('助手个性化已保存')
      },
    }),
    brainSetup && h(WorkbenchSetup, {
      key: 'onboarding',
      sessionId: brainSetup.sessionId,
      onCancel: () => { control.takeOver(); setBrainSetup(null) },
      onSave: async background => {
        const granted = await control.handoff(() => brainCall('configure', { sessionId: brainSetup.initialSessionId, background }))
        if (granted) setBrainSetup(null)
      },
    }),
    mobileOpen && h(MobileConnect, { rpc, onClose: () => setMobileOpen(false) }),
    wallpaperOpen && h(WallpaperPanel, {
      value: wallpaper, mode: depth ? 'depth' : 'flat',
      onChange: setWallpaper, onClose: () => setWallpaperOpen(false),
    }),
    controlState.owner === 'assistant' && h('aside', {
      className: 'world-control-overlay', 'aria-label': '助手在场', 'data-world-control-overlay': true,
    }, h('div', {
      className: `world-control-card is-${assistantActivity?.phase || 'syncing'}${busyPhase ? ' is-working' : ''}${assistantCollapsed ? ' is-collapsed' : ''}`,
      ref: assistantCardRef, 'data-world-control-ui': true, 'data-world-assistant-phase': assistantActivity?.phase || 'syncing',
      onPointerDownCapture: () => { assistantPanelInteractionRef.current = true },
      onPointerOverCapture: () => { assistantPanelInteractionRef.current = true },
      onPointerLeave: event => {
        if (!event.relatedTarget?.closest?.('[data-world-control-ui]')) assistantPanelInteractionRef.current = false
      },
      onFocusCapture: () => { assistantPanelInteractionRef.current = true } },
      h('header', { className: 'world-control-header' },
        h('span', { className: 'world-control-avatar', 'aria-hidden': true },
          h('i', { className: 'world-presence-orbit', 'data-world-presence-orbit': true }),
          h('i', { className: 'world-presence-ping', 'data-world-presence-ping': true })),
        h('div', { className: 'world-control-copy' },
          h('strong', { title: '我在 · 你随时可以接手' }, '我在'),
          h(AssistantSessionCaption, { sessions, sessionId: controlState.sessionId, assistantName })),
        h('div', { className: 'world-workbench-setup-actions' },
          h('button', {
            type: 'button', 'data-world-assistant-pause': paused ? 'paused' : 'running',
            className: paused ? 'is-paused' : undefined, 'aria-pressed': paused, disabled: pauseBusy,
            title: paused ? '继续 · 我接着照料这间屋子'
              : '先停一下 · 这一轮会跑完，之后我不再自己开新的；桌面还是我的',
            onClick: togglePause,
          }, paused ? '继续' : '暂停'),
          h('button', { type: 'button', 'data-world-assistant-toggle': true,
            'aria-expanded': !assistantCollapsed, 'aria-controls': 'world-assistant-conversation',
            'aria-label': assistantCollapsed ? '展开助手面板' : '收起助手面板',
            onClick: () => setAssistantCollapsed(value => !value) }, assistantCollapsed ? '展开' : '收起'),
          h('button', { type: 'button', onClick: () => control.takeOver(), 'data-world-takeover': true,
            title: '你接手桌面，我停手' }, '换你来'))),
      h('div', { className: 'world-control-copy world-control-activity' }, h(AssistantActivity, { activity: assistantActivity, control: controlState })),
      h('div', { id: 'world-assistant-conversation', className: `world-assistant-conversation${transcriptEmpty ? ' is-empty' : ''}`,
        role: 'region', 'aria-label': '固定助手对话' },
        transcriptEmpty && welcomeLine && h('p', { className: 'world-control-welcome' }, welcomeLine),
        h(AssistantConversation, { sessionId: controlState.sessionId, sessions, SessionProvider, renderSlot, conversationSeat })),
      h('span', { className: 'world-control-hint' }, paused
        ? '停在这儿了 · 你说继续，我就接着做'
        : '你随时动手，我就让开'))),
    rename && h(RenameDialog, { label: '重命名收纳盒', value: rename.name, onCancel: () => setRename(null),
      onSave: name => { const holder = holders.find(item => item.id === rename.id); if (holder) renameHolderTo(holder, name) } }),
    dropActive && h('div', { className: 'world-drop-hint', 'aria-hidden': true },
      h('div', { className: 'world-drop-card' },
        h('strong', null, '松开以处理文件'),
        h('span', null, '.tgz 上传并确认安装 DSH 插件；.worldapp 安装桌面应用；其它文件只登记路径'))),
    snapPreview && h('div', {
      className: `world-snap-preview is-${snapPreview.side}`, 'aria-hidden': true,
      'data-world-snap-preview': snapPreview.side,
      // 左右半屏按这个窗口自己的 clamp 画：和松手后的矩形一模一样
      style: snapPreview.rect ? { left: `${snapPreview.rect.x}vw`, width: `${snapPreview.rect.w}vw` } : undefined,
    }),
    contextMenu && h('div', {
      className: `world-context-menu${contextMenu.kind === 'wall' ? ' is-desktop' : ''}`,
      style: { left: contextMenu.x, top: contextMenu.y },
      onPointerDown: event => event.stopPropagation(), onContextMenu: event => event.preventDefault(),
    },
      contextMenu.kind !== 'wall' && h('div', { className: 'world-context-title' }, contextMenu.label),
      contextMenu.kind === 'wall'
        ? h(React.Fragment, null,
          h('button', { type: 'button', 'data-role': 'personalize',
            onClick: () => { setContextMenu(null); setWallpaperOpen(true) } }, '个性化'),
          h('button', { type: 'button', 'data-role': 'refresh', onClick: refreshDesktop }, '刷新'))
        : h(React.Fragment, null,
      h('button', { type: 'button', 'data-role': 'open', onClick: () => menuOpen(contextMenu.appId) }, '打开'),
      menuEntry?.kind === 'file' && isBatchPath(menuEntry.path) && h('button', { type: 'button', 'data-role': 'run',
        onClick: () => void runBatchLink(menuEntry.link) }, '运行'),
      // 主应用的右键菜单补上开始菜单里的「设置」和「插件」：不用先开窗口再找入口。
      menuEntry?.id === 'dsh' && h(React.Fragment, null,
        h('button', { type: 'button', 'data-role': 'settings', onClick: openSettingsPanel }, '设置'),
        HOST_PANELS.map(page => h('button', {
          key: page.id, type: 'button', 'data-role': page.id,
          onClick: () => openHostPage(page.id),
        }, page.label))),
      menuEntry?.kind === 'holder' && h('button', { type: 'button', 'data-role': 'rename',
        onClick: () => { setContextMenu(null); setRename({ id: menuEntry.id, name: menuEntry.label }) } }, '重命名'),
      menuEntry?.kind === 'holder' && h('button', { type: 'button', 'data-role': 'vscode-folder',
        disabled: !holderHasFiles(menuEntry.holder), title: holderHasFiles(menuEntry.holder) ? '在 VSCode 树中显示收纳盒里的文件' : '收纳盒里还没有文件',
        onClick: () => { setContextMenu(null); openVscodeCollection(menuEntry.holder) } }, '在 VSCode 中作为文件夹打开'),
      (menuEntry?.kind === 'file' || menuEntry?.kind === 'directory') && h('button', { type: 'button', className: 'is-danger', 'data-role': 'delete-link',
        onClick: () => deleteFileLink(menuEntry.link) }, '删除快捷方式'),
      menuEntry?.kind === 'holder' && h('button', { type: 'button', className: 'is-danger', 'data-role': 'dissolve',
        onClick: () => { setContextMenu(null); dissolveHolder(menuEntry.holder) } }, '解散收纳盒'),
      menuEntry && ['app', 'external'].includes(menuEntry.kind) && !['settings', 'plugins'].includes(menuEntry.id)
        ? h('button', { type: 'button', 'data-role': 'launch-shortcut', onClick: () => { void createLaunchShortcut(menuEntry.id) } }, '创建沉浸启动快捷方式')
        : null,
      h('button', { type: 'button', 'data-role': 'reposition', onClick: () => resetIconPosition(contextMenu.appId) }, '还原位置'),
      h('button', { type: 'button', 'data-role': 'rearrange', onClick: resetAllIconPositions }, '重排全部图标'),
      menuEntry && (menuEntry.kind === 'external' || ['vscode', 'lanchat', 'browser', 'terminal'].includes(menuEntry.id))
        ? h('button', { type: 'button', className: 'is-danger', 'data-role': 'uninstall', onClick: () => menuUninstall(contextMenu.appId) }, '卸载')
        : menuEntry?.kind === 'app'
          ? h('div', { className: 'world-context-note', 'data-role': 'protected' }, menuEntry.id === 'dsh' ? 'DSH 主应用不可卸载' : '内置应用不可卸载')
          : null)),
    powerMenu && h('div', {
      className: 'world-context-menu world-power-menu', role: 'menu', 'data-world-power-menu': true,
      style: { left: powerMenu.x, top: powerMenu.y },
      onPointerDown: event => event.stopPropagation(), onContextMenu: event => event.preventDefault(),
    },
      h('div', { className: 'world-context-title' }, powerMenu.info.target === 'linux-web' ? 'DSH Web 服务' : 'DSH 主程序'),
      h('button', { type: 'button', role: 'menuitem', 'data-role': 'shutdown', onClick: () => { void requestPower('shutdown', powerMenu.info) } }, '关机'),
      h('button', { type: 'button', role: 'menuitem', 'data-role': 'restart', onClick: () => { void requestPower('restart', powerMenu.info) } }, '重启')),
    noticeErrors.length ? h('div', { className: 'world-toast is-error' },
      h('div', { role: 'alert' }, noticeErrors[0]),
      h('button', { type: 'button', 'aria-label': '关闭错误提示',
        onClick: () => setNoticeErrors(errors => errors.slice(1)) }, '关闭'))
      : openingLink && !activeWindow.startsWith('vscode:') ? h('div', { className: 'world-toast', role: 'status' }, projectOpeningText(openingLink))
      : notice && h('div', { className: 'world-toast', role: 'status' }, notice),
    h(ConfirmHost))
  const dockWindows = []
  React.Children.forEach(desktop.props.children, (child, index) => {
    if (!React.isValidElement(child)) { dockWindows.push(child); return }
    const props = child.props
    const id = child.type === PluginWindow ? (props.win.conversationSessionId ? '' : `plugin:${props.win.key}`)
      : child.type === ExternalAppWindow ? `ext:${props.app.id}`
      : child.type === TerminalWindow ? 'terminal' : child.type === BrowserWindow ? 'browser'
      : child.type === LanChatWindow ? 'lanchat' : props.className?.startsWith('world-window-frame') ? 'dsh' : ''
    if (!id) {
      dockWindows.push(React.cloneElement(child, { key: child.key ?? props.className?.split(' ')[0] ?? child.type?.name ?? `world-static:${index}` }))
      return
    }
    const label = child.type === PluginWindow ? props.app.label : child.type === ExternalAppWindow ? props.app.name
      : id === 'terminal' ? '终端' : id === 'browser' ? '浏览器' : id === 'lanchat' ? '局域网聊天' : 'DeepSeek Harness'
    dockWindows.push(h(DockableWindow, { key: id, id, label, manager: docking }, child))
  })
  const restoredDocks = React.useRef(false)
  React.useLayoutEffect(() => {
    if (!portal || restoredDocks.current) return
    // DockableWindow registers child hosts before this parent layout effect runs.
    restoredDocks.current = true
    for (const {id,owner,visible} of restored.docks) {
      const editor = restored.editors.find(win => win.key === owner)
      docking.dock(id, owner, { restoreBackground: !visible || !!editor?.fileSession?.active })
    }
  }, [portal, restored, docking])
  const finishWindowGestures = () => {
    if (dragRef.current?.next) { setPosition(dragRef.current.next); savePosition(dragRef.current.next) }
    for (const ref of [dragRef, appDragRef, lanChatDragRef, browserDragRef, terminalDragRef, externalDragRef, pluginDragRef]) {
      finishWindowDrag(ref.current)
      ref.current = null
    }
    delete document.body.dataset.worldAdjusting
    hideSnapPreview()
  }
  React.useEffect(() => installWindowDocking(docking, (_id, owner) => {
    finishWindowGestures(); setActiveWindow(`vscode:${owner}`)
  }, finishWindowGestures), [docking])
  React.useEffect(() => () => {
    for (const ref of [appDragRef, lanChatDragRef, browserDragRef, terminalDragRef, externalDragRef, pluginDragRef])
      finishWindowDrag(ref.current, false)
  }, [])
  React.useEffect(() => {
    const entry = docking.entry(activeWindow)
    if (entry) { docking.focus(entry.id); setActiveWindow(`vscode:${entry.owner}`) }
  }, [activeWindow, docking])
  return portal ? createPortal(h(React.Fragment, null, dockWindows), portal) : null
}

export function apply(ctx) {
  ctx.effect(() => ctx.provide('worldVscode', { registry: vscodeExtensions, worldConfirm, errorMessage }), 'world: editor extensions')
  ctx.effect(() => {
    const style = document.createElement('style')
    style.dataset.plugin = 'dsh-world'
    style.textContent = stylesheet + '\n' + buttons
    document.head.append(style)
    return () => style.remove()
  }, 'dsh-world: styles')

  const catalog = createPluginCatalog(ctx)
  const conversationSeat = createConversationSeat({ suspend: ready => suspendMainConversation(ctx.slots, ready) })
  ctx.effect(() => () => conversationSeat.dispose(), 'dsh-world: conversation seat')

  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay', id: 'world', order: 100,
    children: {
      [PLUGIN_SLOT]: { kind: 'keyed', scope: 'root' },
      [ASSISTANT_CONVERSATION_SLOT]: { kind: 'single', scope: 'session' },
      [WORLD_DIRECTORY_FLOW]: { kind: 'single', scope: 'root' },
      [DOCUMENT_SLOT]: { kind: 'keyed', scope: 'session', inject: { hooks: { tabInfo: (_standard, reader) => reader } } },
    },
    // directoryPicker 只在桌面宿主里存在；延迟取值，网页端打开文件夹对话框时再如实报错。
    inject: () => ({ sessions: ctx.sessions, remote: ctx.remote, rpc: ctx.connection.rpc, catalog, conversationSeat,
      // 原生设置面板只能由 `sidebar.settings` 席位的 store 驱动；拿不到就返回 false 让桌面降级提示。
      openSettings: () => openNativeSettings(ctx.slots),
      // 只能在 DSH 窗口里打开的宿主页面（插件管理），按「设置」的模式处理。
      openPanel: id => openHostPanel(ctx.layout, id),
      toggleSidebar: typeof ctx.layout?.toggleSidebar === 'function' ? () => ctx.layout.toggleSidebar() : undefined,
      getShortcuts: () => typeof ctx.get === 'function' ? ctx.get('shortcuts') : undefined,
      getDirectoryPicker: () => typeof ctx.get === 'function' ? ctx.get('remote.directoryPicker') : undefined }),
  }, DesktopLayer))
  ctx.slots.inject(ASSISTANT_CONVERSATION_SLOT, () => ctx.slots.register({
    name: ASSISTANT_CONVERSATION_SLOT,
  }, AssistantConversationContent))
  ctx.slots.inject(PLUGIN_SLOT, () => catalog.start())
  ctx.slots.inject(WORLD_DIRECTORY_FLOW, () => mirrorWorkspaceDirectoryFlow(ctx.slots))
  ctx.slots.inject(DOCUMENT_SLOT, () => mirrorNativeDocuments(ctx.slots))
}
