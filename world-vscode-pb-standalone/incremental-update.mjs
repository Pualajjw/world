import {createHash} from 'node:crypto'
import {createReadStream, createWriteStream} from 'node:fs'
import {copyFile, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile} from 'node:fs/promises'
import {dirname, join} from 'node:path'
import {Readable, Transform} from 'node:stream'
import {pipeline} from 'node:stream/promises'
import {createInflateRaw} from 'node:zlib'
import {WORLD_REPOSITORY, compareVersions} from '../updates.js'

export const indexName = 'world-vscode-update.json', patchName = 'world-vscode-patch.bin'
const repo = new URL(WORLD_REPOSITORY).pathname.slice(1,-4)
const exe = 'world vscode.exe'
const stable = /^v?(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/
export async function fileHash(file) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}

export function validateIndex(index, version, zipSize, patchSize) {
  if (index.format !== 1 || index.version !== version || !stable.test(`v${version}`) || !Array.isArray(index.files)) throw Error('更新清单版本无效')
  const names = new Set(), natural = n => Number.isSafeInteger(n) && n >= 0
  for (const f of index.files) {
    const key = f.path.toLowerCase()
    if (names.has(key) || f.path.split('/').some(s => !s || /[<>:"\\|?*\x00-\x1f]|[. ]$|^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(s))) throw Error(`更新清单路径无效：${f.path}`)
    if (!natural(f.size) || !natural(f.length) || !natural(f.offset) || f.offset + f.length > zipSize ||
        (f.patch !== undefined && (!natural(f.patch) || f.patch + f.length > patchSize)) ||
        ![0,8].includes(f.method) || (f.method === 0 && f.length !== f.size) || !/^[a-f0-9]{64}$/.test(f.sha256)) throw Error(`更新清单条目无效：${f.path}`)
    names.add(key)
  }
  if (!names.has(exe) || !names.has('resources/app/package.json')) throw Error('更新包缺少程序入口')
}

// Only complete versions are renamed into this directory. stage-* never participates in startup.
const readApp = async dir => JSON.parse(await readFile(join(dir,'resources/app/package.json'),'utf8'))

export async function newestInstalled(cache, current) {
  let dirs
  try { dirs = await readdir(cache,{withFileTypes:true}) } catch (err) { if (err.code === 'ENOENT') return; throw err }
  const versions = dirs.filter(d => d.isDirectory() && stable.test(`v${d.name}`) && compareVersions(d.name,current)>0).map(d => d.name).sort(compareVersions)
  for (const version of versions.reverse()) {
    try {
      const dir = join(cache,version)
      if ((await stat(join(dir,exe))).isFile() && (await readApp(dir)).version === version) return version
    } catch (err) { if (err.code !== 'ENOENT') throw err }
  }
}

export async function checkRelease(current, request) {
  const response = await request(`https://api.github.com/repos/${repo}/releases/latest`)
  if (!response.ok) throw Error(`读取 GitHub Release 失败（HTTP ${response.status}）`)
  const release = await response.json(), tag = release.tag_name
  if (typeof tag !== 'string' || !tag.startsWith('v') || !stable.test(tag) || release.draft || release.prerelease) throw Error('GitHub 未返回正式的 World 版本')
  const version = tag.slice(1)
  if (compareVersions(version,current) <= 0) return null
  const asset = name => release.assets.find(a => a.name === name || a.label === name)
  const manifest = asset(indexName), zip = asset('world vscode.zip') || asset('world.vscode.zip'), patch = asset(patchName)
  if (!manifest || !zip || !/^sha256:[a-f0-9]{64}$/.test(manifest.digest)) throw Error(`v${version} 缺少可校验的增量更新清单`)
  const download = a => `https://github.com/${repo}/releases/download/${tag}/${encodeURIComponent(a.name)}`
  const res = await request(download(manifest))
  if (!res.ok) throw Error(`下载更新清单失败（HTTP ${res.status}）`)
  const bytes = Buffer.from(await res.arrayBuffer())
  if (`sha256:${createHash('sha256').update(bytes).digest('hex')}` !== manifest.digest) throw Error('更新清单 SHA-256 校验失败')
  const index = JSON.parse(bytes)
  validateIndex(index, version, zip.size, patch?.size ?? 0)
  if (`sha256:${index.zipHash}` !== zip.digest) throw Error('更新清单与发行 ZIP 不匹配')
  return {version, files:index.files, zip:{url:download(zip),size:zip.size}, patch:patch && {url:download(patch),size:patch.size}}
}

async function matches(file, entry) {
  try { return (await stat(file)).size === entry.size && await fileHash(file) === entry.sha256 }
  catch (err) { if (['ENOENT','ENOTDIR','EISDIR'].includes(err.code)) return false; throw err }
}

export async function planUpdate(image, release) {
  const reuse = [], changed = []
  for (const entry of release.files) {
    if (await matches(join(image,entry.path),entry)) reuse.push(entry)
    else changed.push(entry)
  }
  // Adjacent changed entries in the patch share one HTTP request. Skipped versions use ZIP ranges too.
  const groups = []
  for (const source of ['patch','zip']) {
    const part = changed.filter(f => f.length && (f.patch !== undefined ? 'patch' : 'zip') === source)
    let group
    for (const f of part.sort((a,b) => (a.patch ?? a.offset) - (b.patch ?? b.offset))) {
      const start = f.patch ?? f.offset
      if (!group || group.end !== start) { group = {source,start,end:start,files:[]}; groups.push(group) }
      group.files.push(f); group.end += f.length
    }
  }
  return {reuse,changed,groups, bytes:groups.reduce((n,g) => n + g.end-g.start,0)}
}

function limit(size) {
  let count = 0
  return new Transform({transform(chunk,_,done) {
    count += chunk.length
    if (count > size) return done(Error('更新数据超出预期长度'))
    done(null,chunk)
  },flush(done) { done(count === size ? null : Error('更新数据不完整')) }})
}

export async function installUpdate({cache,image,release,plan,request}) {
  await mkdir(cache,{recursive:true})
  const work = await mkdtemp(join(cache,'stage-')), stage = join(work,'image'), part = join(work,'part')
  try {
    for (const f of release.files) await mkdir(dirname(join(stage,f.path)),{recursive:true})
    for (const f of plan.reuse) await copyFile(join(image,f.path),join(stage,f.path))
    for (const f of plan.changed.filter(f => !f.length)) await writeFile(join(stage,f.path),'')
    for (const group of plan.groups) {
      const {url,size} = release[group.source], {start,end} = group
      const full = start === 0 && end === size
      const response = await request(url, full ? {} : {headers:{Range:`bytes=${start}-${end-1}`}})
      if (!(full && response.status === 200) && !(response.status === 206 && response.headers.get('content-range') === `bytes ${start}-${end-1}/${size}`)) {
        await response.body?.cancel(); throw Error(`服务器未返回所需增量数据（HTTP ${response.status}）`)
      }
      await pipeline(Readable.fromWeb(response.body),limit(end-start),createWriteStream(part))
      let offset = 0
      for (const f of group.files) {
        const input = createReadStream(part,{start:offset,end:offset+f.length-1}); offset += f.length
        await pipeline(input,...(f.method === 8 ? [createInflateRaw()] : []),limit(f.size),createWriteStream(join(stage,f.path)))
      }
    }
    for (const f of release.files) if (!await matches(join(stage,f.path),f)) throw Error(`SHA-256 校验失败：${f.path}`)
    const app = await readApp(stage)
    if (app.name !== 'world-powerbuilder' || app.version !== release.version) throw Error('更新后的应用版本与 Release 不符')
    try { await rename(stage,join(cache,release.version)) } catch (err) {
      // Another instance can atomically finish the same immutable Release first.
      if (!['EEXIST','ENOTEMPTY','EPERM'].includes(err.code) || (await readApp(join(cache,release.version))).version !== release.version) throw err
    }
  } finally { await rm(work,{recursive:true,force:true}) }
}
