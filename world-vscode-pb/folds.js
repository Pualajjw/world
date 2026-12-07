import { powerScriptLineTokens } from './powerscript.js'

const candidate = /^\s*(?:@|(?:end|next|loop|forward|type|if|choose|global|shared|public|private|protected|local|function|subroutine|event|on|try|do|for)\b)/i
const emptyLine = { descs: [], blockComment: false }
export function scriptFoldLines(rows, cache, lang) {
  const stack = [], lex = {}
  const source = cache.lang === lang ? cache.token : null
  const tokens = [new Map(), new Map()]
  let cachedChars = 0, cachedLines = 0
  cache.lang = lang; cache.token = tokens
  let native = '', prototypes = false
  const close = (kind, n) => {
    const at = stack.findLastIndex(s => s.kind === kind)
    if (at >= 0) {
      if (stack[at].n < n) rows.set(stack[at].n, n)
      stack.length = at
    }
  }
  /** Masked code plus the block structure it opens/closes. Both depend only on the line
   *  text and its incoming block-comment state, so a keystroke reclassifies one line. */
  const masked = raw => {
    const mode = lex.blockComment ? 1 : 0, map = tokens[mode]
    let entry = map.get(raw) || source?.[mode].get(raw)
    if (!entry) {
      const code = powerScriptLineTokens(raw, lex).map(t => t.type === 'cmt' ? ' ' : t.type === 'str' ? '""' : t.text).join('')
      const descs = []
      for (const part of code.trim().toLowerCase().split(';')) { const d = describe(part.trim()); if (d) descs.push(d) }
      entry = descs.length || lex.blockComment ? { blockComment: Boolean(lex.blockComment), descs } : emptyLine
    } else lex.blockComment = entry.blockComment
    // Cache only a bounded working set, independent of the maximum file size.
    if (cachedLines < 2048 && cachedChars + raw.length <= 131072 && !map.has(raw)) {
      map.set(raw, entry); cachedChars += raw.length; cachedLines++
    }
    return entry.descs
  }
  const statement = (d, n) => {
    if (prototypes) { if (d.endPrototypes) { close('prototypes', n); prototypes = false } return }
    if (d.close) { close(d.close, n); return }
    if (d.open) {
      if (d.open === 'prototypes') prototypes = true
      if (d.native) native = d.native
      stack.push({ kind: d.open, n })
    }
  }
  return { reset() { stack.length = 0; lex.blockComment = false; lex.quote = ''; native = ''; prototypes = false },
    line(raw, n) {
    if (native) {
      if (raw.trim().toLowerCase() === `@end ${native}`) { close(native, n); native = '' }
      return
    }
    if (!lex.blockComment && !lex.quote && raw.trimStart().startsWith('//')) return
    // Ordinary statements cannot affect subsequent lines unless they contain a comment
    // opener or another statement. Do not tokenize or retain unique assignments.
    if (!lex.blockComment && !raw.includes('/*') && !raw.includes(';') && !candidate.test(raw)) return
    for (const d of masked(raw)) statement(d, n)
  } }
}
/** Classify one `;`-separated statement. Pure and cached by the scanner: neither the
 *  open kind nor the close kind depends on surrounding lines. */
function describe(code) {
  if (!code) return null
  if (/^end\s+prototypes\b/.test(code)) return { endPrototypes: true }
  const end = /^(?:@(?:[\w.]+\.)?)?end\s+(if|choose|try|function|subroutine|event|on|type|variables)\b/.exec(code)
  if (end) return { close: end[1] }
  if (/^next\b/.test(code)) return { close: 'for' }
  if (/^loop\b/.test(code)) return { close: 'do' }
  if (/^(?:forward|type)\s+prototypes\b/.test(code)) return { open: 'prototypes' }
  const mark = /^@(c|cpb|cs|cspb|rust|rustpb|go|gopb|pypb)(?:\s|$)/.exec(code)
  if (mark) return { open: mark[1], native: mark[1] }
  if (/^if\b.*\bthen\s*;?$/.test(code)) return { open: 'if' }
  if (/^choose\s+case\b/.test(code)) return { open: 'choose' }
  if (/^(?:global|shared|type)\s+variables\b/.test(code)) return { open: 'variables' }
  if (/^(?:global\s+)?type\s+\w+\s+from\b/.test(code)) return { open: 'type' }
  if (/\blibrary\s+"/.test(code)) return null
  const routine = /^(?:@[\w.]+\.)?(?:(?:public|private|protected|global|local)\s+)?(function|subroutine|event|on|try|do|for)\b/.exec(code)
  return routine ? { open: routine[1] } : null
}
