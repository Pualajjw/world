// The same image snapshot drives ZIP reuse and the final release index.
import {createHash} from 'node:crypto'
import {createReadStream} from 'node:fs'
import {open, readdir} from 'node:fs/promises'
import {join} from 'node:path'
import {promisify} from 'node:util'
import {crc32} from 'node:zlib'
import yauzl from 'yauzl'

// Keys are relative to "world vscode/". A trailing slash identifies an explicit directory.
export async function scanImage(image) {
  const entries = new Map()
  async function walk(prefix) {
    for (const item of await readdir(join(image,prefix),{withFileTypes:true})) {
      const path = prefix + item.name
      if (item.isDirectory()) {
        entries.set(path+'/', null)
        await walk(path+'/')
      } else {
        const hash = createHash('sha256'); let size = 0, crc = 0
        for await (const chunk of createReadStream(join(image,path))) {
          hash.update(chunk); crc = crc32(chunk,crc); size += chunk.length
        }
        entries.set(path,{size,crc,sha256:hash.digest('hex')})
      }
    }
  }
  await walk('')
  return entries
}

export async function readZipEntries(zip) {
  const archive = await promisify(yauzl.open)(zip, {lazyEntries:true, autoClose:false})
  const entries = new Map(), prefix = 'world vscode/'
  try {
    const input = await open(zip, 'r')
    try {
      await new Promise((resolve, reject) => {
        archive.on('error', reject).on('end', resolve).on('entry', entry => {
          async function index() {
            if (entry.fileName === prefix) return
            const path = entry.fileName.slice(prefix.length)
            if (!entry.fileName.startsWith(prefix) || entries.has(path) ||
                path.replace(/\/$/,'').split('/').some(s => !s || /[<>:"\\|?*\x00-\x1f]|[. ]$/.test(s))) throw Error(`无效的 ZIP 路径 ${entry.fileName}`)
            if (path.endsWith('/')) { entries.set(path,null); return }
            if (![0,8].includes(entry.compressionMethod)) throw Error(`不支持的 ZIP 压缩方式：${path}`)
            const header = Buffer.alloc(30), at = entry.relativeOffsetOfLocalHeader
            const {bytesRead} = await input.read(header,0,30,at)
            if (bytesRead !== 30 || header.readUInt32LE() !== 0x04034b50) throw Error('ZIP 本地文件头无效')
            const offset = at + 30 + header.readUInt16LE(26) + header.readUInt16LE(28)
            entries.set(path,{offset,length:entry.compressedSize,size:entry.uncompressedSize,method:entry.compressionMethod,crc:entry.crc32})
          }
          index().then(() => archive.readEntry(),reject)
        })
        archive.readEntry()
      })
    } finally { await input.close() }
  } finally { archive.close() }
  return entries
}

export function releaseFiles(entries, image) {
  if (entries.size !== image.size) throw Error('ZIP 条目数量与当前镜像不符')
  const files = []
  for (const [path,entry] of entries) {
    if (!image.has(path)) throw Error(`ZIP 多出条目：${path}`)
    if (!entry) continue
    const {size,crc,sha256} = image.get(path)
    if (entry.size !== size || entry.crc !== crc) throw Error(`ZIP 内容与当前镜像不符：${path}`)
    files.push({path,offset:entry.offset,length:entry.length,size,method:entry.method,sha256})
  }
  return files.sort((a,b) => a.offset - b.offset)
}
