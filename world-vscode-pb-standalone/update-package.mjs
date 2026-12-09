// Index the compressed file bodies already present in the distributable ZIP.
import {open} from 'node:fs/promises'
import {promisify} from 'node:util'
import yauzl from 'yauzl'
import {fileHash} from './incremental-update.mjs'
import {join} from 'node:path'

export async function indexZip(zip, image) {
  const archive = await promisify(yauzl.open)(zip, {lazyEntries:true, autoClose:false})
  const input = await open(zip, 'r'), files = []
  try {
    await new Promise((resolve, reject) => {
      archive.on('error', reject).on('end', resolve).on('entry', entry => {
        async function index() {
          if (entry.fileName.endsWith('/')) return
          const prefix = 'world vscode/'
          if (!entry.fileName.startsWith(prefix) || ![0,8].includes(entry.compressionMethod)) throw Error(`不支持的 ZIP 条目 ${entry.fileName}`)
          const path = entry.fileName.slice(prefix.length), header = Buffer.alloc(30)
          const at = entry.relativeOffsetOfLocalHeader
          const {bytesRead} = await input.read(header, 0, 30, at)
          if (bytesRead !== 30 || header.readUInt32LE() !== 0x04034b50) throw Error('ZIP 本地文件头无效')
          const offset = at + 30 + header.readUInt16LE(26) + header.readUInt16LE(28)
          files.push({path, offset, length:entry.compressedSize, size:entry.uncompressedSize,
            method:entry.compressionMethod, sha256:await fileHash(join(image,path))})
        }
        index().then(() => archive.readEntry(),reject)
      })
      archive.readEntry()
    })
    return files.sort((a,b) => a.offset - b.offset)
  } finally { archive.close(); await input.close() }
}
