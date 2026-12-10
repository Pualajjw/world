import {cp, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile, copyFile} from 'node:fs/promises'
import {existsSync, createReadStream} from 'node:fs'
import {createHash, randomUUID} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {rcedit} from 'rcedit'
import {validateIndex} from './incremental-update.mjs'
import {buildZip} from './portable-zip.mjs'
import {buildPortable} from './portable-exe.mjs'
import {basename,dirname,join,relative,resolve} from 'node:path'
import {createRequire} from 'node:module'
import seven from '7zip-bin'
import './build.mjs'

const base = import.meta.dirname, require = createRequire(import.meta.url)
// Base inputs (Electron, MinGit, NSIS, LZMA) are hundreds of MB and unchanged between
// releases. %TEMP% is cleaned daily and the system drive is nearly full, so keep them
// on D: instead; WORLD_PB_BUILD_CACHE still overrides. Downloads resume, so an
// interrupted run does not start over.
const cache = resolve(process.env.WORLD_PB_BUILD_CACHE || 'D:/DevCaches/world-pb-build')
await mkdir(cache, {recursive:true})
// A failed run used to leave its stage-* behind forever; clear the previous ones first.
for (const name of await readdir(cache)) if (name.startsWith('stage-')) await rm(join(cache,name),{recursive:true,force:true}).catch(()=>{})
const stage = await mkdtemp(join(cache,'stage-')), image = join(stage,'world vscode')
const resources = join(image,'resources'), app = join(resources,'app'), world = join(app,'world'), entry = join(world,'standalone')
const modules = join(app,'node_modules'), release = join(base,'release')
const {version} = JSON.parse(await readFile(join(base,'../package.json'),'utf8'))
const run = (file,args,opts) => execFileSync(file,args,{stdio:'inherit',windowsHide:true,...opts})
const copy = (from,to,filter) => cp(from,to,{recursive:true,filter})
async function hash(file) {const h = createHash('sha256'); for await (const data of createReadStream(file)) h.update(data); return h.digest('hex')}
async function input(name, url, digest) {
  const dest = join(cache,name)
  if (existsSync(dest) && await hash(dest) === digest) return dest
  // Download into the cache with a .part suffix and resume: a dropped connection
  // continues instead of restarting a 120 MB file.
  const part = dest + '.part'
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      run('curl.exe',['-fLsS','--retry','3','--retry-delay','2','-C','-','-o',part,url])
      if (await hash(part) !== digest) throw Error(`校验失败 ${name}`)
      await rename(part,dest)
      return dest
    } catch (error) {
      if (attempt === 3) throw error
      console.log(`下载 ${name} 中断，续传（第 ${attempt + 1} 次）…`)
    }
  }
  return dest
}
const electronZip = 'electron-v42.3.0-win32-ia32.zip'
const binaries = await Promise.all([
  input(electronZip, `https://npmmirror.com/mirrors/electron/v42.3.0/${electronZip}`,require('electron/checksums.json')[electronZip]),
  // npmmirror 的 CDN 比 GitHub Release 快一个数量级（实测 5.8 MB/s 对 170 KB/s）。
  input('MinGit-2.48.1-32-bit.zip','https://cdn.npmmirror.com/binaries/git-for-windows/v2.48.1.windows.1/MinGit-2.48.1-32-bit.zip','6a8c7acd63e2f0e7c901082c287ac3f0f94ebd1598cc02440979f411cb7de81a'),
  input('koffi-win32-ia32-3.1.1.tgz','https://registry.npmjs.org/@koromix/koffi-win32-ia32/-/koffi-win32-ia32-3.1.1.tgz','afa6bea77e11922b44aa59b51e3604199e6711ac0f538a01e3d6eb287ddacfa2'),
  input('nsis-3.0.4.1.7z','https://npmmirror.com/mirrors/electron-builder-binaries/nsis-3.0.4.1/nsis-3.0.4.1.7z','9877df902530f96357d13a7a31ae2b9df67f48b11ffc9a1700a7c961574ec5fa'),
  input('lzma2501.7z','https://github.com/ip7z/7zip/releases/download/25.01/lzma2501.7z','cbc3babd589d971e45971d787ff100be8aaa5eab15b2694497ec3e447009e1f2'),
])
const extract = (file,dir,filters=[]) => run(seven.path7za,['x','-y','-bso0',`-o${dir}`,file,...filters])
// PATH 上的 tar 常是 Git for Windows 的 GNU tar：它把 `D:\...` 当成远程主机名
// （Cannot connect to D），也不认 --strip-components 之外的 bsdtar 选项。
// 系统自带的 C:\Windows\System32\tar.exe 是 bsdtar，Windows 10 1803 起都有。
const systemTar = join(process.env.SystemRoot || 'C:/Windows', 'System32', 'tar.exe')
const tar = (...args) => run(systemTar, args)
extract(binaries[0],image,['-x!resources/default_app.asar','-x!locales/*','-x!version'])
extract(binaries[0],image,['locales/en-US.pak','locales/zh-CN.pak'])
await rename(join(image,'electron.exe'),join(image,'world vscode.exe'))
await rcedit(join(image,'world vscode.exe'),{icon:join(base,'dist/app.ico')})
extract(binaries[1],join(resources,'git'))
extract(binaries[3],join(stage,'nsis'))
extract(binaries[4],join(stage,'lzma'),['bin/7zr.exe']) // public-domain, streaming x86 decoder
const native = join(modules,'@koromix/koffi-win32-ia32'); await mkdir(native,{recursive:true})
tar('-xf',binaries[2],'-C',native,'--strip-components','1')
await mkdir(entry,{recursive:true})
await writeFile(join(app,'package.json'), JSON.stringify({name:'world-powerbuilder',productName:'World Vscode',version,type:'module',main:'world/standalone/main.mjs'}))
for (const f of ['index.html','main.mjs','preload.cjs','worker.mjs','host.mjs','imports.mjs','terminal-session.mjs','last-project.mjs','incremental-update.mjs','dist']) await copy(join(base,f),join(entry,f))
// Shared host modules stay at their original relative paths, including their runtime assets.
for (const f of ['updates.js','source-editor.js','vscode-search.js','git.js','git-diff.js','workspace-roots.js','zip-workspace.js','terminal.js','job-runner.js','vscode-file-transfer.js','vscode-gbk.js','workspace-matches.js','workspace-search-filters.js','pbl-search-snapshot.js','pbnpm-run.mjs','vendor/pbl-reader.js','vendor/zip-native.min.js','vendor/ZIP-LICENSE.txt','LICENSE','THIRD-PARTY-NOTICES.txt']) await copy(join(base,'..',f),join(world,f))
const pb = join(base,'../world-vscode-pb')
for (const f of await readdir(pb)) if (f === 'index.js' || f === 'runtime-api' || (f.endsWith('.py') && !f.startsWith('generate-')) || /LICENSE|NOTICES/.test(f)) await copy(join(pb,f),join(world,'world-vscode-pb',f))
// Keep the native pbnpm CLI; PB runtimes, Python and the PB8 IDE are external.
const core=join(app,'pbnpm')
for (const f of ['index.js','native-runner.mjs','bin','THIRD_PARTY_LICENSES.txt']) await copy(join(base,'../../pbnpm',f),join(core,f),p=>!['.setup.lock','debug.log'].includes(basename(p)))
const buildHelp = execFileSync(join(core,'bin/pbnpm.exe'),['build','--help'],{encoding:'utf8',windowsHide:true})
if (!buildHelp.includes('pbnpm build pbd')) throw Error('请先在 pbnpm 目录运行 xrun-310.bat 更新原生构建命令。')
// Copy the runtime dependency closure. CodeMirror, React and Markdown are already in editor.js.
const done = new Set()
async function dependency(name) {
  if (done.has(name)) return
  done.add(name)
  const src = join(base,'node_modules',name), pkg = JSON.parse(await readFile(join(src,'package.json')))
  const allowed = p => {
    const rel = relative(src,p).replaceAll('\\','/')
    if (name === 'koffi') return !rel || /^(?:src(?:\/koffi)?|src\/koffi\/src)$/.test(rel) || /\.(?:c?js|json)$|LICENSE/i.test(rel) && !/^(?:vendor|doc|lib)\//.test(rel)
    if (name.startsWith('@deepseek-ai/')) return !rel || /^(?:lib(?:\/|$)|locale(?:\/|$)|package\.json|LICENSE)/.test(rel) && !/^lib\/types(?:\/|$)|\.map$/.test(rel)
    return !/(?:^|\/)(?:test|tests|docs|benchmark|node_modules)(?:\/|$)|\.d\.ts$|\.map$/.test(rel)
  }
  await copy(src,join(modules,name),allowed)
  for (const dep of Object.keys({...pkg.dependencies,...pkg.peerDependencies})) {
    // The editor uses ordinary pipes. It never opens a PTY or registers DSH agent search tools.
    if (dep === 'node-pty' || dep === '@vscode/ripgrep' || pkg.peerDependenciesMeta?.[dep]?.optional) continue
    await dependency(dep)
  }
}
// The terminals use node-pty directly, so its native module ships as-is. The package is
// 32-bit Windows only: stage just the win32-ia32 prebuild and the JS that loads it.
const pty = join(base,'node_modules','node-pty'), ptyOut = join(modules,'node-pty')
for (const f of ['package.json','LICENSE','lib']) await copy(join(pty,f),join(ptyOut,f))
await copy(join(pty,'prebuilds','win32-ia32'),join(ptyOut,'prebuilds','win32-ia32'))
for (const f of ['conpty.node','conpty_console_list.node']) {
  if (!existsSync(join(ptyOut,'prebuilds','win32-ia32',f))) throw Error(`node-pty 缺少 32 位原生模块：${f}。请先按 README 的说明为 win32-ia32 构建。`)
}
for (const name of Object.keys(require('./package.json').dependencies).filter(n=>n.startsWith('@deepseek-ai/') || n==='diff')) await dependency(name)
// Keep licenses for browser dependencies bundled into renderer JS.
for (const name of Object.keys(require('./package-lock.json').packages)) {
  if (!name.startsWith('node_modules/')) continue
  const dir = join(base,name)
  if (!existsSync(dir)) continue
  for (const f of await readdir(dir)) if (/^(?:licen[cs]e|copying)(?:\..*)?$/i.test(f) && (await stat(join(dir,f))).isFile()) await copy(join(dir,f),join(app,'licenses',name.slice(13),f))
}
// Stage once for both archives. Keep Electron's top-level LICENSE intact.
await copyFile(join(base,'NOTICE.txt'),join(image,'NOTICE.txt'))
for (const file of ['NOTICE','LICENSE','pypower/LICENSE']) {
  await copy(join(base,'../../../..',file),join(image,'licenses/pbhelp',file))
}
await mkdir(release,{recursive:true})
// Both formats consume the same unmodified image; publish only after both finish.
const output = join(stage,'world vscode.exe')
const [,{zip,files}] = await Promise.all([
  buildPortable({image,output,compiler:join(stage,'nsis/Bin/makensis.exe'),decoder:join(stage,'lzma/bin/7zr.exe'),buildId:randomUUID()}),
  buildZip(image,release),
])
const index = {format:1,version,files,zipHash:await hash(zip),exeHash:await hash(output)}
validateIndex(index, version, (await stat(zip)).size, 0)
const lines=[]
for(const file of [output,zip]) {
  const target=join(release,basename(file)); await copyFile(file,target)
  const digest=await hash(target); lines.push(`${digest}  ${basename(target)}`)
  console.log(JSON.stringify({target,bytes:(await stat(target)).size,sha256:digest,image}))
}
await writeFile(join(release,'update-build.json'),JSON.stringify(index))
await writeFile(join(release,'SHA256SUMS.txt'),lines.join('\n')+'\n')
