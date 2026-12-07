/** Linux host only: translate paths and supervise a PB run in the configured Wine prefix. */
import { dirname, isAbsolute, join, win32 } from 'node:path'
import { noVncSocketUrl } from '../../../browser-frame.js'

// Let the configured Wine prefix translate paths (its drive mappings need not include Z:).
// Both winepath and the foreground GUI process go through the managed subprocess service.
async function winePaths(subprocess, options, env, paths) {
  const converter = subprocess.spawn({ ...options, argv: [env.WORLD_PB_WINEPATH || 'winepath', '-w', ...paths] })
  const outcome = await converter.done
  const { text, lossy } = converter.collected.stdout.readFrom(0)
  const mapped = text.replace(/\r?\n$/, '').split(/\r?\n/)
  if (outcome.exitCode !== 0 || outcome.signal || lossy || mapped.length !== paths.length || mapped.some(p => !win32.isAbsolute(p)))
    throw new Error('winepath 无法映射 PB 工程或运行目录，请检查 WINEPREFIX 及其驱动器映射。')
  return mapped
}

export function viewerUrlFor(env) {
  const url = env.WORLD_PB_NOVNC_URL
  if (!noVncSocketUrl(url)) throw new Error('请在 Linux DSH 服务环境中配置 WORLD_PB_NOVNC_URL（带 token 的 noVNC 地址）。')
  if (!env.DISPLAY) throw new Error('请将 Linux DSH 服务的 DISPLAY 指向 noVNC 正在共享的桌面。')
  return url
}

export async function spawnWineRun({ subprocess, options, env, interpreter, native, project, args, roots, workerPath, pbtArgs, job }) {
  // The token is for the browser, never for Wine or the project.
  const wineOptions = { ...options, env: { DISPLAY: env.DISPLAY, WINEPREFIX: env.WINEPREFIX,
    XAUTHORITY: env.XAUTHORITY, WORLD_PB_NOVNC_URL: undefined } }
  const map = paths => winePaths(subprocess, wineOptions, env, paths)
  const argv = [env.WORLD_PB_WINE || 'wine', join(dirname(workerPath), 'liunx/world/vendor/pb-run-job.exe')]
  if (project.kind === 'exe' || native) {
    const [exe, target] = await map(native ? [native, project.pbtPath] : [project.pbtPath])
    argv.push(exe, ...(native ? pbtArgs(target, project.pbVersion) : []))
  } else {
    const [python, worker, target, ...dirs] = await map([interpreter, workerPath, project.pbtPath, ...roots.filter(p => p && isAbsolute(p))])
    argv.push(python, '-I', '-B', '-u', worker, ...dirs.flatMap(p => ['--temp-root', p]), args[0], target, ...args.slice(2))
  }
  options.signal.throwIfAborted()
  const handle = subprocess.spawn({ ...wineOptions, argv, stdio: { ...options.stdio, stdin: 'pipe' } })
  // The Windows supervisor owns the actual PB worker tree, independent of Wine's Unix groups.
  handle.stdin.on('error', () => {}) // EPIPE if the app already exited
  job.stop = () => { job.stopRequested = true; if (!handle.stdin.writableEnded) handle.stdin.end() }
  return handle
}
