import React from 'react'
import { worldConfirm } from './world-confirm.js'

const label = 'pbnpm + world-vscode-pb'
const actionFor = packages => packages?.length && packages.every(p => p.installedVersion) ? '重装' : '安装'
function describe(p) {
  const version = p.installedVersion && p.installedVersion !== p.version ? `v${p.installedVersion} → v${p.version}` : `v${p.version}`
  return `${p.installedVersion ? '重装' : '安装'} ${p.id} ${version}（${p.source}${p.enabled === false ? '，重装后仍保持禁用' : ''}）`
}

// The catalog row and the keyboard-search result run the same confirmed action.
export function usePbnpmEntry(rpc, menuOpen, showNotice, showError) {
  const [info, setInfo] = React.useState(null), [busy, setBusy] = React.useState(false)
  const lock = React.useRef(false)
  const call = React.useCallback(async (op, payload = {}, signal) => {
    const result = await rpc.call('/api', `world-pbnpm/${op}`, payload, signal)
    if (!result?.ok) throw new Error(result?.error?.message || 'pbnpm 安装服务不可用')
    return result.value
  }, [rpc])
  React.useEffect(() => {
    if (!menuOpen || busy) return
    const controller = new AbortController()
    call('info', {}, controller.signal).then(value => { if (!controller.signal.aborted) setInfo(value) },
      e => { if (!controller.signal.aborted) setInfo({ error: e.message }) })
    return () => controller.abort()
  }, [call, menuOpen, busy])
  const open = async () => {
    if (lock.current) return
    lock.current = true; setBusy(true)
    try {
      const plan = await call('prepare'); setInfo(plan)
      const action = actionFor(plan.packages)
      if (!await worldConfirm({ title: `${action} ${label}`, confirmLabel: `确认${action}`,
        message: plan.packages.map(describe).join('；') })) return
      const result = await call('install', { token: plan.token, confirmed: true }); setInfo(result)
      showNotice(`${result.packages.map(p => `${p.id} v${p.installedVersion}`).join(' + ')} 已${action}${result.restartRequired ? '，请重启 DSH' : ''}`)
    } catch (e) { showError(e.message) } finally { lock.current = false; setBusy(false) }
  }
  const packages = info?.packages || []
  const action = busy || info?.installing ? '处理中…' : actionFor(packages)
  const versions = packages.map(p => `v${p.installedVersion || p.version}${p.installedVersion ? (p.enabled === false ? ' 已禁用' : ' 已安装') : ''}`)
  const sources = [...new Set(packages.map(p => p.source))]
  const note = info?.error || [versions.join(' / '), ...sources].filter(Boolean).join(' · ') || '开发 pbpkg 优先 · Gitee 直连'
  return { key: 'install:pbnpm', label, note, action, busy, open }
}
