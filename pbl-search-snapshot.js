/** Bounded, versioned source index for registered PBLs; never resolve paths supplied by the client. */
import { join, isAbsolute } from 'node:path'
import { open } from 'node:fs/promises'
import { openLibrary } from './vendor/pbl-reader.js'

const MAX_BYTES = 96 * 1024 * 1024, MAX_LIBRARIES = 32
// The local provider normally streams 64 KiB chunks then concatenates them. For an
// identity-mapped regular file, fill one size-capped buffer from one read-only handle.
// All other backends retain their composed I/O path.
async function readSnapshot(record, io, target, size, signal) {
  const path = io.processPath(target)
  if (!isAbsolute(path) || path !== target.targetKey || record.view.processPathFromHostPath?.(path) !== path)
    return io.readBytes(target, signal, size)
  const file = await open(path, 'r')
  try {
    const stat = await file.stat()
    if (!stat.isFile() || stat.size !== size) throw new Error('PBL changed before snapshot')
    const bytes = Buffer.allocUnsafe(size)
    for (let offset = 0; offset < size;) {
      signal.throwIfAborted()
      const { bytesRead } = await file.read(bytes, offset, Math.min(size - offset, 4 * 1024 * 1024), offset)
      if (!bytesRead) throw new Error('PBL changed during snapshot')
      offset += bytesRead
    }
    return bytes
  } finally { await file.close() }
}
function waitFor(job, signal) {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    job.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}

export function createMappedPblIndex() {
  const cache = new Map(), pending = new Map(), lifetime = new AbortController()
  let weight = 0
  async function sources(shared, record, base, directory, signal) {
    const config = record.config, io = shared.io
    signal.throwIfAborted()
    lifetime.signal.throwIfAborted()
    if (config?.pluginName !== 'pbnpm' || config.openLibrary || !io || !record.view?.resolve) return
    const mapped = config.projects?.library?.(base)
    if (!mapped || directory.targetKey == null || (await record.view.resolve(base, { signal })).targetKey !== directory.targetKey) return
    const target = await io.resolve(mapped.path, { signal }), info = await io.stat(target, signal)
    if (info?.type !== 'file' || info.version == null || !Number.isSafeInteger(info.size) || info.size > Math.min(MAX_BYTES, config.searchMaxBytes)) return
    const key = base, version = info.version
    const current = item => item?.record === record && item.targetKey === target.targetKey && item.version === version
    let item = cache.get(key)
    if (item) {
      cache.delete(key)
      if (current(item)) { cache.set(key, item); return item.rows }
      weight -= item.weight
    }
    let job = pending.get(key)
    if (!current(job)) {
      if (pending.size >= 2) { // Join a free slot rather than starting an expensive duplicate provider read.
        await waitFor(Promise.race([...pending.values()].map(other => other.promise.catch(() => {}))), signal)
        return sources(shared, record, base, directory, signal)
      }
      job = { record, targetKey: target.targetKey, version }
      pending.set(key, job)
      const active = lifetime.signal
      job.promise = (async () => {
        const data = await readSnapshot(record, io, target, info.size, active)
        if (data.length !== info.size || (await io.stat(target, active))?.version !== version) return
        const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength)
        const reader = await openLibrary({ stat: () => info, snapshot: bytes }, target, config, active)
        let size = 0, n = 0
        const rows = [], encoding = reader.encoding, decoder = new TextDecoder(encoding, { fatal: true })
        for (const entry of reader.entries.values()) {
          if (++n % 64 === 0) await new Promise(resolve => setImmediate(resolve))
          const raw = await reader.source(entry, 'raw'), path = join(base, entry.name)
          size += 160 + 2 * path.length + raw.byteLength
          if (size > MAX_BYTES) return
          rows.push({ path, raw, encoding, decoder, maxSourceBytes: config.maxSourceBytes })
        }
        active.throwIfAborted()
        if ((await io.stat(target, active))?.version !== version || pending.get(key) !== job) return
        while (cache.size >= MAX_LIBRARIES || weight + size > MAX_BYTES) {
          const first = cache.keys().next().value
          weight -= cache.get(first).weight; cache.delete(first)
        }
        cache.set(key, { record, targetKey: target.targetKey, version, rows, weight: size }); weight += size
        return rows
      })().finally(() => { if (pending.get(key) === job) pending.delete(key) })
    }
    return waitFor(job.promise, signal)
  }
  return { sources, dispose() { lifetime.abort(); cache.clear(); pending.clear(); weight = 0 } }
}
