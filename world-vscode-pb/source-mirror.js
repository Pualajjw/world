import { encodeGbk as encode } from '../vscode-gbk.js'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { copyFile, lstat, mkdir, open, readFile, realpath, rename, unlink } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'
import { promisify } from 'node:util'

const exec = promisify(execFile)
const same = (a, b) => relative(a, b) === ''
const inside = (root, path) => {
  const rel = relative(root, path)
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`)
}
const git = (cwd, args, signal) => exec('git', args, { cwd, signal, windowsHide: true, timeout: 4000,
  env: { ...process.env, LC_ALL: 'C', GIT_OPTIONAL_LOCKS: '0' } })
async function info(path) {
  try { return await lstat(path, { bigint: true }) }
  catch (error) { if (error.code !== 'ENOENT') throw error; return null }
}

// Only the trusted registry selects the sibling src. A picker binding is SCM-only.
async function sourceDirectory(project, fs) {
  if (project?.kind !== 'pbt') return null
  const projectDir = dirname(project.pbtPath), registeredSrc = join(projectDir, 'src')
  if (fs.processPathFromHostPath?.(registeredSrc) !== registeredSrc) return null
  try {
    // Follow aliases of the registered project, but never a link at src itself.
    const src = join(await realpath(projectDir), 'src')
    return (await lstat(src)).isDirectory() ? src : null
  } catch (error) { if (error.code !== 'ENOENT') throw error; return null }
}

async function gitRepository(src, signal) {
  let root
  try { root = await realpath((await git(src, ['rev-parse', '--show-toplevel'], signal)).stdout.trimEnd()) }
  catch (error) {
    signal?.throwIfAborted()
    if (error.code === 'ENOENT' || /not a git repository|must be run in a work tree/i.test(error.stderr)) return null
    throw error
  }
  if (!inside(root, src)) return null
  if (!same(root, src)) {
    let ignored = true
    try { await git(src, ['check-ignore', '--quiet', '--', '.'], signal) }
    catch (error) { if (error.code !== 1) throw error; ignored = false }
    // An ignored directory can still have explicitly tracked source files.
    if (ignored && !(await git(src, ['ls-files', '--cached', '--', '.'], signal)).stdout) return null
  }
  return { root, src }
}

export async function sourceRepository(project, fs, signal) {
  const src = await sourceDirectory(project, fs)
  return src && gitRepository(src, signal)
}

// Node provides the CP936 decoder but not an encoder. Invert its two-byte table
// once rather than substitute '?' for a character that cannot round-trip.
const decoder = new TextDecoder('gbk', { fatal: true })
const leaf = /^[^<>:"/\\|?*\x00-\x1f]+\.sr[adfmqsuwpjx]$/iu
const library = /^[^<>:"/\\|?*\x00-\x1f]+\.pbl$/iu
const stamp = st => st && `${st.dev}:${st.ino}:${st.size}:${st.mtimeNs}:${st.ctimeNs}`

export async function saveProjectSource({ path, beforeSource, content, policy, signal, write }, { fs, project, writableRoots }) {
  const object = basename(path), parent = dirname(path), lib = basename(parent)
  if (!leaf.test(object) || !library.test(lib)) return write()
  const registered = await project(dirname(parent), signal)
  const name = registered?.libraryNames.find(n => n.toLowerCase() === lib.toLowerCase())
  if (!name || registered.kind !== 'pbt') return write()
  const src = await sourceDirectory(registered, fs)
  if (!src) return write()
  const dir = join(src, name), target = join(dir, object)
  const parentInfo = await info(dir)
  // Only the owning provider passes null, after looking up the object inside its write queue.
  const creating = beforeSource === null
  if (!parentInfo && !creating) return write()
  if (parentInfo && !parentInfo.isDirectory()) throw new Error(`源码库不是普通目录：${dir}`)
  const before = parentInfo && await info(target)
  // Editing an existing object must not recreate a missing or locally deleted export.
  if ((!before && !creating) || !await gitRepository(src, signal)) return write()
  const checkDirectory = async () => {
    if (!same(await realpath(dir), dir)) throw new Error(`源码库目录不能经由链接重定向：${dir}`)
  }
  if (parentInfo) await checkDirectory()
  else if (!same(await realpath(src), src)) throw new Error(`源码目录不能经由链接重定向：${src}`)
  if (before && (!before.isFile() || before.size > 16n * 1024n * 1024n)) throw new Error(`不能覆盖此源码文件：${target}`)
  const raw = before ? await readFile(target, { signal }) : Buffer.alloc(0)
  if (raw.subarray(0,3).equals(Buffer.from([0xef,0xbb,0xbf])) || raw.includes(0) ||
      (raw[0] === 0xff && raw[1] === 0xfe) || (raw[0] === 0xfe && raw[1] === 0xff)) return write()
  let previous
  try { previous = decoder.decode(raw) } catch { return write() } // not a GBK export
  const eol = previous.match(/\r\n|\n|\r/u)?.[0] || '\r\n'
  const headers = /^(?:\$PBExport(?:Header|Comments)\$[^\r\n]*(?:\r\n|\r|\n))+/iu
  const header = previous.match(headers)?.[0] || ''
  const exported = source => encode((header && !headers.test(source) ? header : '') + source.replace(/\r\n?|\n/gu, eol))
  // A dirty export can contain independent edits from a Git checkout/editor.
  // Do not clobber them just because the mounted PBL has a valid version token.
  const body = text => text.replace(headers, '').replace(/\r\n?/g, '\n')
  const matchesPbl = !before || (!creating && body(previous) === body(beforeSource)) || body(previous) === body(content)
  // Some UTF-8 without BOM also decodes as GBK. Do not transcode an ambiguous export
  // unless the GBK interpretation matches the PBL. ASCII is compatible with both.
  if (!matchesPbl && raw.some(byte => byte >= 0x80)) {
    try { new TextDecoder('utf-8', { fatal: true }).decode(raw); return write() } catch { /* GBK only */ }
  }
  if (policy?.mode !== 'danger-full-access' &&
      !(policy?.mode === 'workspace-write' && writableRoots(policy).some(root => inside(root, target)))) {
    throw new Error(`Git 源码不在会话可写目录内：${target}`)
  }
  if (!matchesPbl) {
    if (creating) throw new Error(`新 PBL 对象与已有的 Git 源文件不一致，请先核对：${target}`)
    const { stdout } = await git(dir, ['--literal-pathspecs', 'status', '--porcelain', '--untracked-files=all', '--', object], signal)
    if (stdout) throw new Error(`Git 源文件含有与 PBL 不一致的本地修改，请先核对：${target}`)
  }
  const bytes = exported(content) // Reject lossy input before calling the PBL compiler.
  const temp = join(dir, `.world-pb-${randomUUID()}.tmp`)
  let file, saved, renamed = false
  try {
    if (parentInfo) file = await open(temp, 'wx', before ? Number(before.mode & 0o777n) : 0o666)
    saved = await write()
    if (!file) {
      // A rejected compile must not leave a newly generated library directory behind.
      if (!same(await realpath(src), src)) throw new Error(`源码目录已被重定向：${src}`)
      try { await mkdir(dir) } catch (error) { if (error.code !== 'EEXIST') throw error }
      await checkDirectory()
      file = await open(temp, 'wx')
    }
    const after = saved.after ?? content
    await file.writeFile(after === content ? bytes : exported(after))
    await file.close()
    await checkDirectory()
    if (stamp(await info(target)) !== stamp(before)) throw new Error('编译期间目标文件已被其他程序修改。')
    if (before) { await rename(temp, target); renamed = true }
    else await copyFile(temp, target, constants.COPYFILE_EXCL) // never replace a concurrently created export
    return saved
  } catch (error) {
    if (saved) throw new Error(`PBL 已保存，但 GBK 源码未回写：${target}。${error.message}`, { cause: error })
    throw error
  } finally {
    // Cleanup must not mask a compiler or partial-publication diagnostic.
    await file?.close().catch(() => {})
    if (file && !renamed && await realpath(dir).then(p => same(p, dir), () => false)) await unlink(temp).catch(() => {})
  }
}
