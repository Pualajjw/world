let gbkCodes
export function encodeGbk(text) {
  if (!gbkCodes) {
    gbkCodes = new Map([['€', 0x80]])
    const pair = Buffer.alloc(2), table = new TextDecoder('gbk')
    for (let hi = 0x81; hi <= 0xfe; hi++) for (let lo = 0x40; lo <= 0xfe; lo++) {
      if (lo === 0x7f) continue
      pair[0] = hi; pair[1] = lo
      const char = table.decode(pair)
      if (char.length === 1 && char !== '�' && !gbkCodes.has(char)) gbkCodes.set(char, hi << 8 | lo)
    }
  }
  const bytes = Buffer.allocUnsafe(text.length * 2)
  let n = 0
  for (const char of text) {
    const code = char.charCodeAt(0) <= 0x7f ? char.charCodeAt(0) : gbkCodes.get(char)
    if (code === undefined) throw new Error(`源码包含 GBK 无法表示的字符 ${char} (U+${char.codePointAt(0).toString(16).toUpperCase()})。`)
    if (code > 255) bytes[n++] = code >>> 8
    bytes[n++] = code & 255
  }
  return bytes.subarray(0, n)
}

