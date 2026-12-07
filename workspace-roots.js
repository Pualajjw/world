import { existsSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

/** 安装后插件在同一个 `@local/` 下；开发目录是相邻的插件目录。两种布局都认。 */
const TOOL_LAYOUTS = [
  ['..', 'dsh-pbnpm', 'bin'],
  ['..', 'pbnpm', 'bin'],
  ['..', 'dsh-pbnpm-pbd', 'bin'],
  ['..', 'pbnpm-pbd', 'bin'],
]
/**
 * pbnpm 带一个 CLI（`bin/pbnpm.exe`），终端会把所在目录放到 PATH 前面。
 * 按安装布局找出真实存在的目录；找不到就返回空数组，PATH 保持原样。
 */
export function discoverToolDirs(baseDir) {
  const found = []
  for (const parts of TOOL_LAYOUTS) {
    const dir = resolve(baseDir, ...parts)
    let usable = false
    try {
      usable = statSync(dir).isDirectory()
        && (existsSync(join(dir, 'pbnpm.exe')) || existsSync(join(dir, 'pbnpm')))
    } catch { usable = false }
    if (usable && !found.includes(dir)) found.push(dir)
  }
  return found
}

function dshHome() {
  return process.env.DSH_HOME || join(homedir(), '.dsh')
}

/** IMA 的挂载点：优先问 project-tree 登记的虚拟根，它才是带用户配置的那一份。 */
function imaLocation(ctx) {
  let registered = []
  try { registered = ctx.get?.('projectTreeRoots')?.list?.() ?? [] } catch { registered = [] }
  const hit = registered.find(root => root?.id === 'ima' && typeof root.path === 'string' && root.path)
  if (hit) return { path: hit.path, label: hit.label || 'IMA', registered: true }
  return { path: join(dshHome(), 'ima', 'knowledge.workspace'), label: 'IMA', registered: false }
}

async function stat(ctx, path, signal) {
  try { return await ctx.fs.stat(await ctx.fs.resolve(path, { signal }), signal) }
  catch { return undefined }
}

export function createWorkspaceRoots(ctx, { FsError, toolDirs, projects = () => null }) {
  return {
    async call(operation, payload, signal) {
      if (operation !== 'scan') throw new FsError('不支持的目录探测操作。', 'WORLD_ROOTS_OP')
      const active = signal ?? AbortSignal.timeout(5000)
      const location = imaLocation(ctx)
      // 交出去的路径用宿主规范化过的形态：客户端拿它和窗口根比对，斜杠不一致就认不出来
      let imaPath = location.path
      try { imaPath = ctx.fs.processPath(await ctx.fs.resolve(location.path, { signal: active })) } catch { imaPath = location.path }
      let ima = { available: false, path: imaPath, label: location.label, error: '' }
      const info = await stat(ctx, location.path, active)
      if (info?.type === 'directory') {
        ima = { available: true, path: imaPath, label: location.label, error: '' }
      } else {
        // 挂载点没有内容最常见的原因是没授权，把「去设置里填」写在错误里，别只说不可用。
        ima.error = location.registered
          ? 'IMA 已挂载但读不出目录，检查 IMA 授权后刷新。'
          : '没有找到 IMA 工作区。启用 ima 插件并完成授权后刷新。'
      }

      const extra = await projects()?.call('scan', payload, active)
      return { ima, projects: [], currentProject: null, truncated: false, ...extra,
        tools: toolDirs().map(dir => ({ name: 'pbnpm', dir, exe: join(dir, 'pbnpm.exe') })) }
    }
  }
}
