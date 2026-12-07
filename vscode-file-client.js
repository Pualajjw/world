export function fileActionPlatform(win = window) {
  if (win.location.protocol !== 'dsh-app:' || win.location.hostname !== 'app' || win.__WORLD_MOBILE_ACCESS__ || typeof win.dshDesktop?.deviceInfo !== 'function') return ''
  const platform = win.document.documentElement.dataset.platform
  return ['win32','darwin','linux'].includes(platform) ? platform : ''
}
export async function redeemFileAction(ticket) {
  if (!fileActionPlatform() || !/^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f-]{36}$/.test(ticket?.url)) throw Error('当前设备不能执行本机文件操作。')
  let res
  try { res=await fetch(ticket.url,{method:'POST',headers:{'X-World-File-Action':'1'},credentials:'omit',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(20000)}) }
  catch { throw Error('无法连接当前设备的文件服务，未确认操作成功。') }
  const value=await res.json().catch(()=>null)
  if (!res.ok || typeof value?.message !== 'string' || !value.message) throw Error(value?.error || '文件操作未获确认，请重试。')
  return value.message
}
export function downloadFile({name,data}) {
  const bytes=Uint8Array.from(atob(data), c=>c.charCodeAt(0)), url=URL.createObjectURL(new Blob([bytes],{type:'application/octet-stream'}))
  const a=document.createElement('a'); a.href=url; a.download=name; document.body.append(a)
  try { a.click() } finally { a.remove(); setTimeout(()=>URL.revokeObjectURL(url),30000) }
}
