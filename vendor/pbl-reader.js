/** Random-access PBL source reader, using pbnpm/src/pbl_{scanner,extractor}.cpp's format. */

/**
 * Recognize one source-entry basename without path separators.
 * @param name PBL entry name.
 * @returns Whether the entry is an exported PowerBuilder source object.
 */
export const sourceName = (name) => /^[^\\/:\x00]+\.sr[adfmqsuwpjx]$/iu.test(name);

/**
 * Read index metadata without loading object payloads. Every range uses the composed backend.
 * @param io Original filesystem methods, or stat and an immutable version-checked snapshot Buffer.
 * @param target Resolved binary library.
 * @param config Index and source limits, and the FsError constructor.
 * @param signal Caller cancellation.
 * @returns Library version, entries, and a bounded source reader that joins DAT payloads in link order before decoding complete object bytes.
 */
export async function openLibrary(io, target, config, signal) {
  const snapshot = io.snapshot;
  const fail = (message, code = 'FS_IO_ERROR') => {
    throw new config.FsError(`${target.displayPath}: ${message}`, code);
  };
  const info = await io.stat(target, signal);
  if (!info) fail('PBL not found', 'FS_NOT_FOUND');
  if (info.type !== 'file' || info.size === undefined) fail('PBL must be a regular file with a known byte size');
  if (snapshot && (!Buffer.isBuffer(snapshot) || snapshot.length !== info.size)) fail('invalid PBL snapshot');
  const read = async (offset, length) => {
    if (signal?.aborted) fail('PBL operation aborted', 'FS_ABORTED');
    if (offset < 0 || length < 0 || offset + length > info.size) fail(`invalid PBL byte range ${offset}+${length}`);
    if (snapshot) return snapshot.subarray(offset, offset + length);
    const data = Buffer.from(await io.readByteRange(target, { offset, length }, signal));
    if (data.length !== length) fail('PBL changed or was truncated during reading', 'FS_STALE_VERSION');
    return data;
  };
  if (info.size < 1028 || (await read(0, 4)).toString('ascii') !== 'HDR*') fail('missing PBL HDR* header');
  const unicode = (await read(512, 4)).toString('ascii') !== 'FRE*';
  const isDat = 0x2a544144; // DAT* as little-endian uint32
  const decoder = new TextDecoder(unicode ? 'utf-16le' : 'gbk', { fatal: true });
  const pending = [unicode ? 1536 : 1024];
  const visited = new Set();
  const entries = new Map();
  let indexed = 0;
  while (pending.length) {
    const position = pending.pop();
    if (visited.has(position)) continue;
    if (visited.size >= config.maxIndexNodes) fail('PBL index exceeds maxIndexNodes', 'FS_TOO_LARGE');
    visited.add(position);
    const node = await read(position, Math.min(3072, info.size - position));
    if (node.length < 32) fail('truncated NOD* index');
    if (node.toString('ascii', 0, 4) !== 'NOD*') fail(`missing NOD* at ${position}`);
    for (const offset of [4, 12]) {
      const child = node.readUInt32LE(offset);
      if (child !== 0) pending.push(child);
    }
    const count = node.readUInt16LE(20);
    const header = unicode ? 28 : 24;
    let offset = 32;
    for (let i = 0; i < count; i++) {
      if (++indexed > config.maxEntries) fail('PBL index exceeds maxEntries', 'FS_TOO_LARGE');
      if (offset + header > node.length || node.toString('ascii', offset, offset + 4) !== 'ENT*') fail('invalid ENT* index');
      const length = node.readUInt16LE(offset + header - 2);
      if (offset + header + length > node.length) fail('truncated entry name');
      const name = decoder.decode(node.subarray(offset + header, offset + header + length)).split('\0')[0];
      if (sourceName(name)) {
        const key = name.toLowerCase();
        if (entries.has(key)) fail(`duplicate source entry ${name}`);
        entries.set(key, {
          name,
          modifiedAt: node.readUInt32LE(offset + (unicode ? 20 : 16)) * 1000,
          block: node.readUInt32LE(offset + (unicode ? 12 : 8)),
          size: node.readUInt32LE(offset + (unicode ? 16 : 12)),
          comment: node.readUInt16LE(offset + (unicode ? 24 : 20)),
        });
      }
      offset += header + length;
    }
  }
  if ((await io.stat(target, signal))?.version !== info.version) fail('PBL changed during indexing', 'FS_STALE_VERSION');
  return {
    version: info.version,
    entries,
    encoding: unicode ? 'utf-16le' : 'gbk',
    async source(entry, format) {
      if (signal?.aborted) fail('PBL operation aborted', 'FS_ABORTED');
      if (entry.size > config.maxSourceBytes) fail(`${entry.name} exceeds maxSourceBytes`, 'FS_TOO_LARGE');
      if (entry.comment > entry.size) fail(`invalid comment length for ${entry.name}`);
      const blocks = new Set();
      const chunks = snapshot ? null : [];
      const body = snapshot ? Buffer.allocUnsafe(entry.size) : null;
      let position = entry.block;
      let total = 0;
      while (position !== 0) {
        if (blocks.has(position)) fail(`cyclic DAT* chain for ${entry.name}`);
        blocks.add(position);
        if (snapshot && position + 10 > snapshot.length) fail(`truncated DAT* for ${entry.name}`);
        const header = snapshot ?? await read(position, 10);
        const offset = snapshot ? position : 0;
        if (header.readUInt32LE(offset) !== isDat) fail(`invalid DAT* for ${entry.name}`);
        const length = header.readUInt16LE(offset + 8);
        if (length > 502 || total + length > entry.size) fail(`invalid DAT* size for ${entry.name}`);
        if (snapshot) {
          if (position + 10 + length > snapshot.length) fail(`truncated DAT* for ${entry.name}`);
          snapshot.copy(body, total, position + 10, position + 10 + length);
        } else chunks.push(await read(position + 10, length));
        total += length;
        position = header.readUInt32LE(offset + 4);
      }
      if (total !== entry.size) fail(`truncated source ${entry.name}`);
      const raw = (body ?? Buffer.concat(chunks, total)).subarray(entry.comment);
      if (format === 'raw' && snapshot) return raw;
      let text = decoder.decode(raw);
      if (text.endsWith('\0')) text = text.replace(/\0+$/u, '');
      if (text.includes('\0')) fail(`${entry.name} contains NUL bytes`, 'FS_NOT_TEXT');
      const utf8Bytes = Buffer.byteLength(text, 'utf8');
      if (utf8Bytes > config.maxSourceBytes) fail(`${entry.name} exceeds UTF-8 maxSourceBytes`, 'FS_TOO_LARGE');
      if (!snapshot && (await io.stat(target, signal))?.version !== info.version) fail('PBL changed during reading', 'FS_STALE_VERSION');
      return text;
    },
  };
}
