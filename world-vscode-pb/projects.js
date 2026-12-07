export const isPbProject = path => /\.(?:pbt|exe)$/i.test(path)
// In an embedded EXE mount, PB objects have exported source names; the other leaf files are resources.
export const isEmbeddedResourcePath = path => /(?:^|[\\/])[^\\/]+\.exe\.pbd[\\/][^\\/]+$/iu.test(path) && !/\.sr[adfgjmpqsuwx]$/iu.test(path)
export const painterPath = path => /\.sr[wudam]$/i.test(path)
export const searchResultMode = path => /\.sr[wudm]$/i.test(path) ? 'design' : 'source'
export const libraryPath = path => /\.pb[ld]$/i.test(path)
export const PBVM_VERSIONS = [50, 60, 70, 80, 90, 100, 105, 110, 115, 120, 125, 126, 150, 170, 180, 190, 210, 220, 250]
// Probe read-only services, not registry files: an enabled plugin may have no projects, or a disabled one may leave old records.
export async function registrationProviders(rpc, signal) {
  const results = await Promise.all(['pbnpm', 'pbnpm-pbd'].map(async name => {
    try {
      const reply = await rpc.call('/api', `${name}-project/list`, {}, signal)
      const projects = reply?.ok === false ? null : reply?.value ?? reply
      if (Array.isArray(projects)) return [name, projects]
    } catch { /* The provider may not be installed/enabled on this host. */ }
    return null
  }))
  return Object.fromEntries(results.filter(Boolean))
}
export function providerForRegistration(path, providers) {
  if (!isPbProject(path)) return null
  if (/\.pbt$/i.test(path) && providers?.pbnpm) return 'pbnpm'
  return providers?.['pbnpm-pbd'] ? 'pbnpm-pbd' : null
}

export async function openProject(rpc, path, registration) {
  const endpoints = registration ? [`${registration.provider}-project/open`] : /\.pbt$/i.test(path)
    ? ['pbnpm-pbd-project/open', 'pbnpm-project/open'] : ['pbnpm-pbd-project/open']
  const payload = registration?.pbVersion ? { path, pbVersion: registration.pbVersion } : { path }
  let reason = '请检查 PowerBuilder 插件'
  for (const endpoint of endpoints) {
    try {
      const reply = await rpc.call('/api', endpoint, payload)
      if (reply?.ok === false) throw new Error(reply.error?.message)
      const value = reply?.value ?? reply
      if (value?.path) return value.path
    } catch (error) { reason = error.message || String(error) }
  }
  throw new Error(`无法打开 PowerBuilder 工程 ${path}：${reason}`)
}

export function projectPicker({providers, entries: items, path}, draftPath, sameFolder) {
  const canRegister = Boolean(providers?.pbnpm || providers?.['pbnpm-pbd'])
  const provider = providerForRegistration(draftPath, providers)
  const savedVersion = provider && providers[provider].find(project => sameFolder(project?.pbtPath, draftPath))?.pbVersion
  const formats = providers?.['pbnpm-pbd'] ? '.pbt / .exe' : '.pbt'
  const entries = (!providers || canRegister) ? items.filter(item =>
    item.type === 'directory' || providerForRegistration(item.name, providers)) : items
  const registrationHint = !providers ? '正在检测 PB 插件…' : !canRegister ? '可浏览文件；登记工程需启用 pbnpm 或 pbnpm-pbd。'
    : /\.exe$/i.test(draftPath) && !provider ? '当前只有 pbnpm；登记 .exe 需要 pbnpm-pbd。'
    : provider ? `由 ${provider} 登记，不切换当前工作区。` : `请选择 ${formats} 工程文件。`
  const projectSelected = provider && /^(?:[A-Za-z]:\/|\/)/u.test(draftPath) && !sameFolder(draftPath, path)
  return { canRegister, provider, savedVersion, formats, entries, registrationHint, projectSelected }
}
// Only the automatically discovered PBT source repository owns a mounted PBL
// object's export. An unrelated manually bound repo must never match by basename.
export function gitSourcePath(project, file, root) {
  if (!project?.sourceGitRoot || !project.pbtPath) return file
  const norm = s => s.replaceAll('\\', '/').replace(/\/$/, '')
  const key = s => /^[a-z]:\/|^\/\//i.test(s) ? s.toLowerCase() : s
  if (key(norm(project.sourceGitRoot)) !== key(norm(root))) return file
  const parent = norm(project.root) + '/', path = norm(file)
  if (!key(path).startsWith(key(parent))) return file
  const match = /^([^/]+\.pbl)\/([^/]+\.sr[adfmqsuwpjx])$/iu.exec(path.slice(parent.length))
  const library = match && project.libraryNames?.find(name => name.toLowerCase() === match[1].toLowerCase())
  return library ? norm(project.pbtPath).replace(/[^/]+$/, () => `src/${library}/${match[2]}`) : file
}
