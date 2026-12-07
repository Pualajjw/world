import { CODE_SPECS, scanCode, markdownRegion } from '../highlight.js'

export const PB_CONTROL = new Set(('if then else elseif end for to step next do loop while until choose case return exit continue try catch finally throw halt goto on event call trigger select from where into using connect disconnect commit rollback fetch declare cursor open close execute prepare describe').split(' '))
export const PB_KEYWORD = new Set(('global local shared public private protected type within forward prototypes variables function subroutine library alias system rpc ref readonly autoinstantiate and or not mod create destroy this super parent ancestor throws dynamic sqlsa sqlca true false null').split(' '))
export const PB_TYPES = new Set(('any blob boolean byte char character date datetime decimal dec double integer int long longlong longptr real string time uint unsignedinteger ulong unsignedlong window userobject application transaction datawindow datastore commandbutton statictext singlelineedit multilineedit').split(' '))

const spec = { line: ['//'], block: [['/*', '*/']], quotes: '\'"', control: PB_CONTROL, keyword: PB_KEYWORD,
    types: PB_TYPES, insensitive: true, escape: '~', enums: true, functions: true,
    metadata: /(?:@[^\n]*|\$PBExport(?:Header|Comments)\$[^\n]*)/iy }
/** One physical line for the live SRW stream parser. Only block comments cross lines
 * in this tokenizer. Both editor surfaces share token rules and theme class names. */
export function powerScriptLineTokens(line, state) {
  return scanCode(line, spec, undefined, state)[0]
}

/** A PB line is determined by its text and its incoming block-comment state.
 * Reuse rows across newline insertions/deletions without keeping old document revisions.
 * Store only .rows after the pass; retaining the scanner would chain previous passes.
 * One entry per unique line means roughly 9× the text size (a 200 KiB draft ≈ 2 MiB,
 * the ceiling of the native editor), and the map is rebuilt per pass. */
export function powerScriptPass(previous) {
  const rows = [new Map(), new Map()]
  function scan(line, state) {
    const mode = state.blockComment ? 1 : 0, map = rows[mode]
    let entry = map.get(line) || previous?.[mode].get(line)
    if (!entry) {
      // A substring can pin an entire textarea snapshot through a single surviving token.
      // Make one independent UTF-16 string on a miss, not one copy per token or keystroke.
      // 前缀拼接再切片会生成一个不共享父 buffer 的扁平字符串，比 JSON 往返便宜得多。
      const own = (' ' + line).slice(1)
      const tokens = powerScriptLineTokens(own, state)
      entry = { text: own, tokens, blockComment: Boolean(state.blockComment) }
    }
    map.set(entry.text, entry); state.blockComment = entry.blockComment
    return entry.tokens
  }
  return { rows, scan }
}

const embeddedCpp = { ...CODE_SPECS.clike,
  keyword: new Set('alignas auto const constexpr extern inline namespace new nullptr operator private public sizeof static struct template typedef typename union using virtual volatile'.split(' ')),
  types: new Set('bool char double float int int32_t int64_t long short signed uint32_t uint64_t unsigned void'.split(' ')) }

function embeddedLine(line, state) {
  if (!state.blockComment && !state.quote) {
    if (!state.native) {
      const begin = /^\s*@(c|cpb|cs|cspb|rust|rustpb|go|gopb|pypb)(?:\s|$)/iu.exec(line)
      if (begin) { state.native = begin[1].toLowerCase(); return [{ type: 'meta', text: line }] }
    } else if (/^\s*@end\s+(\w+)\s*$/iu.exec(line)?.[1].toLowerCase() === state.native) {
      state.native = ''; return [{ type: 'meta', text: line }]
    }
  }
  const activeSpec = !state.native ? spec : state.native === 'pypb' ? CODE_SPECS.python : embeddedCpp
  return scanCode(line, activeSpec, undefined, state)[0]
}

/** Local fence ordinals match pbnpm --markdown-block (including shared-only PB fences).
 * Leave includes, metadata, and test compilation to the CLI, using the original file. */
// The lexical part is independent of line numbers and previously discovered tests.
// A CM leaf can replay its sparse events whenever its incoming fence/comment state matches.
const testLead = /^(?:@|(?:end|forward|type|public|private|protected|global|local|subroutine|function)\b)/i
export function markdownTestEvent(line, state) {
  const region = markdownRegion(line, state, fences)
  if (region === 'open' && state.pbFence) return true
  if (region !== 'pb') return null
  // In ordinary PB strings close at EOL. A non-declaration only needs the lexer
  // when it might change the state carried into the next line.
  if (!state.native && !state.quote && !state.blockComment && !line.includes('/*') && !testLead.test(line.trimStart())) return null
  const tokens = embeddedLine(line, state)
  if (state.native) return null
  const code = tokens.map(t => t.type === 'cmt' ? ' ' : t.text).join('').trim()
  return testLead.test(code) ? code : null
}
export function markdownTestCollector() {
  const blocks = []
  let block, routine, section = ''
  function accept(code, n) {
    if (code === true) {
      block = { index: blocks.length + 1, line: n, cases: [] }; blocks.push(block)
      routine = null; section = ''; return
    }
    if (section) { if (section.test(code)) section = ''; return }
    if (/^(?:forward|type)\s+prototypes$/i.test(code)) { section = /^end\s+prototypes$/i; return }
    if (/^@[\w]+\.sr\w\..*;$/i.test(code)) { section = /^@(?:[\w]+\.sr\w\.)?end\s/i; return }
    const signature = /^(?:(?:public|private|protected|global|local)\s+)?(subroutine|function)\s+(?:\w+\s+)?(\w+)\s*\([^)]*\)\s*;?$/i.exec(code)
    if (signature) routine = { kind: signature[1].toLowerCase(), name: signature[2], line: n }
    else if (routine && /^end\s+(subroutine|function)\s*;?$/i.exec(code)?.[1].toLowerCase() === routine.kind) {
      if (/^test_/i.test(routine.name)) block.cases.push({ name: routine.name, line: routine.line })
      routine = null
    }
  }
  function finish() {
    // The native --filter is a substring match. Never label a prefix collision a single-case run.
    for (const { cases } of blocks) {
      const names = cases.map(c => c.name.toLowerCase()).sort()
      const ambiguous = new Set(names.filter((name, i) => names[i + 1]?.startsWith(name)))
      for (const c of cases) if (ambiguous.has(c.name.toLowerCase())) c.ambiguous = true
    }
    return blocks
  }
  return { accept, finish }
}
export function markdownTestBlocks(source) {
  const state = {}, collector = markdownTestCollector()
  let n = 0
  for (const line of source.split('\n')) {
    n++; const event = markdownTestEvent(line, state)
    if (event !== null) collector.accept(event, n)
  }
  return collector.finish()
}

const fences = new Set(['pbtest', 'powerscript', 'powerbuilder'])
export const language = { spec, fences, embeddedLine, powerScriptPass, powerScriptLineTokens,
  extensions: new Set('sra sru srw srd srm srf srs srq srp pb pbtest powerscript'.split(' ')) }
