import {createReadStream} from 'node:fs'
import {open, readFile, stat, writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {indexName, patchName, fileHash, validateIndex} from './incremental-update.mjs'
import {compareVersions} from '../updates.js'

export async function readBuild(dir,version) {
  const zip = join(dir,'world vscode.zip'), exe = join(dir,'world vscode.exe')
  const build = JSON.parse(await readFile(join(dir,'update-build.json'),'utf8'))
  validateIndex(build,version,(await stat(zip)).size,0)
  if (await fileHash(zip) !== build.zipHash || await fileHash(exe) !== build.exeHash) throw Error('本地 EXE/ZIP 与打包清单不符，请重新打包')
  return build
}

export function previousIndex(gh, existing, version) {
  const fetchIndex = tag => JSON.parse(gh(['download',tag,'--pattern',indexName,'--output','-']))
  let tag
  if (existing?.assets.some(a => a.name === indexName)) {
    // A retry reproduces the already published manifest even if another Release appeared since.
    const base = fetchIndex(`v${version}`).base
    if (!base) return null
    tag = `v${base}`
  } else {
    const releases = JSON.parse(gh(['list','--exclude-drafts','--exclude-pre-releases','--limit','100','--json','tagName']))
    tag = releases.map(r => r.tagName).filter(t => /^v\d+\.\d+\.\d+$/.test(t) && compareVersions(t.slice(1),version)<0)
      .sort((a,b) => compareVersions(a.slice(1),b.slice(1))).at(-1)
    if (!tag || !JSON.parse(gh(['view',tag,'--json','assets'])).assets.some(a => a.name === indexName)) return null
  }
  const previous = fetchIndex(tag)
  if (previous.version !== tag.slice(1) || previous.format !== 1) throw Error(`${tag} 的更新清单版本不一致`)
  return previous
}

export async function buildReleaseAssets(build, previous, zip, out) {
  const old = new Map(previous?.files.map(f => [f.path,f.sha256]))
  const files = [], assets = [], patchPath = join(out,patchName)
  let writer, offset = 0
  try {
    for (const f of build.files) {
      if (!previous || old.get(f.path) === f.sha256 || !f.length) { files.push(f); continue }
      writer ??= await open(patchPath,'wx')
      files.push({...f,patch:offset})
      const body = createReadStream(zip,{start:f.offset,end:f.offset+f.length-1})
      for await (const chunk of body) await writer.writeFile(chunk)
      offset += f.length
    }
  } finally { await writer?.close() }
  if (writer) assets.push(patchPath)
  const indexPath = join(out,indexName)
  await writeFile(indexPath,JSON.stringify({...build,base:previous?.version ?? null,files}))
  assets.push(indexPath)
  return assets
}
