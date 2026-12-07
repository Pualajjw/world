/** No shell interpolation. Only already-resolved absolute local paths reach these adapters. */
import { spawn } from 'node:child_process'
import { dirname, join } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
const windowsScript = fileURLToPath(new URL('./vscode-windows-file.ps1', import.meta.url))
function command(program, args, {signal, input, owner = false, env} = {}) {
  return new Promise((resolve,reject) => {
    const child = spawn(program,args,{windowsHide:true,shell:false,signal:AbortSignal.any([signal,AbortSignal.timeout(12000)]),env,
      stdio:[input == null ? 'ignore':'pipe',owner?'ignore':'pipe',owner?'ignore':'pipe']})
    let stdout='',stderr=''; child.stdout?.on('data',b=>{stdout=(stdout+b).slice(-16384)}); child.stderr?.on('data',b=>{stderr=(stderr+b).slice(-2048)})
    child.on('error',reject); child.on('close',code=>code===0?resolve(stdout):reject(Error(`${program}: ${stderr.trim() || `exit ${code}`}`)))
    if (child.stdin) { child.stdin.on('error',()=>{}); child.stdin.end(input) }
  })
}
// Finder expects a public.file-url, not the printable POSIX pathname.
const macCopy = `ObjC.import('AppKit'); function run(argv) {
  const url = $.NSURL.fileURLWithPath($(argv[0])), board = $.NSPasteboard.generalPasteboard;
  board.clearContents;
  if (!board.writeObjects($.NSArray.arrayWithObject(url)) || ObjC.unwrap(board.stringForType($.NSPasteboardTypeFileURL)) !== ObjC.unwrap(url.absoluteString)) throw Error('Clipboard did not retain file URL');
}`
export async function nativeFileAction(action,path,signal,{platform=process.platform,env=process.env,run=command}={}) {
  if (!['copy','reveal'].includes(action)) throw Error('未知文件操作。')
  const copy = action === 'copy', copied = '已复制文件，可在系统文件管理器中粘贴。'
  if (platform === 'win32') {
    const ps = join(env.SystemRoot || 'C:\\Windows','System32/WindowsPowerShell/v1.0/powershell.exe')
    try { await run(ps,['-NoProfile','-NonInteractive','-STA','-ExecutionPolicy','Bypass','-File',windowsScript,action],{signal,env:{...env,WORLD_FILE_TARGET:path}}) }
    catch (e) { throw Error(copy ? `Windows 未确认文件已复制：${e.message}` : `未能确认 Windows 资源管理器已显示目标：${path}。${e.message}`) }
    return copy ? copied : '已在 Windows 资源管理器中显示。'
  }
  if (platform === 'darwin') {
    if (copy) await run('/usr/bin/osascript',['-l','JavaScript','-e',macCopy,path],{signal})
    else await run('/usr/bin/open',['-R',path],{signal})
    return copy ? copied : '已请求 Finder 显示该项目。'
  }
  if (platform !== 'linux') throw Error('当前桌面系统不支持此操作。')
  const uri = pathToFileURL(path).href
  if (!copy) {
    try { await run('gdbus',['call','--session','--dest','org.freedesktop.FileManager1','--object-path','/org/freedesktop/FileManager1','--method','org.freedesktop.FileManager1.ShowItems',JSON.stringify([uri]),''],{signal}); return '已请求文件管理器定位该项目。' }
    catch { signal.throwIfAborted(); await run('xdg-open',[dirname(path)],{signal}); return '已请求打开所在目录（未确认选中项目）。' }
  }
  const mime='x-special/gnome-copied-files', text='copy\n'+uri, wayland=Boolean(env.WAYLAND_DISPLAY)
  if (!wayland && !env.DISPLAY) throw Error('当前 Linux 会话没有图形剪贴板。')
  const args=['-selection','clipboard','-target',mime]
  try {
    await run(wayland?'wl-copy':'xclip',wayland?['--type',mime]:[...args,'-in'],{signal,input:text,owner:true})
    const actual=await run(wayland?'wl-paste':'xclip',wayland?['--no-newline','--type',mime]:[...args,'-out'],{signal})
    if (actual!==text) throw Error('剪贴板回读不一致')
  } catch (e) { throw Error(`Linux 文件复制失败（需要 ${wayland?'wl-clipboard':'xclip'}）：${e.message}`) }
  return copied
}
