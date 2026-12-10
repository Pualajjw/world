import {execFile} from 'node:child_process'
import {copyFile, readFile, rm, stat, writeFile} from 'node:fs/promises'
import {basename,dirname,join} from 'node:path'
import {promisify} from 'node:util'
import seven from '7zip-bin'
import {fileHash,validateIndex} from './incremental-update.mjs'
import {readZipEntries,releaseFiles,scanImage} from './update-package.mjs'

const run = promisify(execFile)
// ZIP/Deflate (not ZIP/LZMA): even Explorer on Windows 10 can extract it.
const compression = ['-tzip','-mm=Deflate','-mx=9','-mfb=258','-mpass=15','-mmt=4']

export function planZip(old, index, image) {
  const hashes = new Map(index.files.map(f => [f.path,f]))
  const remove = [], add = []
  let reused = 0, compressed = 0
  for (const [path,entry] of old) {
    if (entry) {
      const f = hashes.get(path)
      if (!f || ['offset','length','size','method'].some(k => f[k] !== entry[k])) throw Error(`旧 ZIP 条目与清单不符：${path}`)
      hashes.delete(path)
      const next = image.get(path)
      if (next && next.sha256 === f.sha256 && next.size === entry.size && next.crc === entry.crc) { reused++; continue }
      remove.push(path)
      if (next) { add.push(path); compressed++ }
    } else if (!image.has(path)) remove.push(path)
  }
  if (hashes.size) throw Error('旧 ZIP 缺少清单条目')
  for (const [path,file] of image) if (!old.has(path)) {
    add.push(path)
    if (file) compressed++
  }
  return {remove,add,reused,compressed}
}

// Selecting a directory already selects all its descendants. Pass literal UTF-8 names,
// not shell arguments or wildcards. The common root is required by the release index.
function listContents(paths, root) {
  const selected = new Set(paths)
  return paths.filter(path => {
    for (let at=path.indexOf('/'); at>=0 && at<path.length-1; at=path.indexOf('/',at+1)) {
      if (selected.has(path.slice(0,at+1))) return false
    }
    return true
  }).map(path => join(root,path.replace(/\/$/,''))).join('\n')+'\n'
}

export async function buildZip(image, release) {
  const stage = dirname(image), root = basename(image), zip = join(stage,'world vscode.zip')
  const imageEntries = await scanImage(image)
  const sevenZip = (...args) => run(seven.path7za,args,{cwd:stage,windowsHide:true})
  async function verify() {
    await sevenZip('t','-bso0',zip)
    return {zip,files:releaseFiles(await readZipEntries(zip),imageEntries)}
  }
  if (release) {
    // Never update the published ZIP in place. A failed attempt only affects staging.
    try {
      const index = JSON.parse(await readFile(join(release,'update-build.json'),'utf8'))
      await copyFile(join(release,basename(zip)),zip)
      validateIndex(index,index.version,(await stat(zip)).size,0)
      if (await fileHash(zip) !== index.zipHash) throw Error('旧 ZIP 的 SHA-256 与清单不符')
      const plan = planZip(await readZipEntries(zip),index,imageEntries)
      console.log(`ZIP 增量：复用 ${plan.reused} 个文件，仅压缩 ${plan.compressed} 个新增或修改的文件`)
      // Delete before adding: 7-Zip must not skip a same-size/same-time edit or a case-only rename.
      for (const [cmd,paths] of [['d',plan.remove],['a',plan.add]]) if (paths.length) {
        const list = join(stage,`zip-${cmd}.lst`)
        await writeFile(list,listContents(paths,root))
        await sevenZip(cmd,...(cmd==='a'?compression:[]),'-bso0','-scsUTF-8','-spd',zip,'@'+list)
      }
      return await verify()
    } catch (error) {
      console.log(`ZIP 改用全量压缩：${error.message}`)
      await rm(zip,{force:true})
    }
  }
  await sevenZip('a',...compression,'-bso0',zip,root)
  return verify()
}
