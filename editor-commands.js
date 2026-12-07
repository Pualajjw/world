import { indentMore, indentLess } from '@codemirror/commands'
import { indentUnit } from '@codemirror/language'

/**
 * 移动行和复制行使用文本偏移，缩进和注释通过编辑器事务更新选区与撤销记录。
 * 「行块」= 选区触及的整行（VSCode 也是这样：光标停在一行里就动整行）。
 */

function pickLines(value, start, end) {
  const lines = value.split('\n')
  const first = value.slice(0, start).split('\n').length - 1
  const last = value.slice(0, end).split('\n').length - 1
  return { lines, first, last }
}

const join = lines => lines.join('\n')

/**
 * 第 `index` 行的起始偏移。
 * 只为了算替换区间，不必给全文做前缀和：调用方永远只问相邻的一两个行首。
 */
const lineOffset = (lines, index) => {
  let offset = 0
  for (let at = 0; at < index; at++) offset += lines[at].length + 1
  return offset
}

/** `value` 是整份结果（便于单测比对），`from` / `to` / `text` 只覆盖真正变了的区间。 */
const edit = (lines, start, end, from, to, text) => ({ value: join(lines), start, end, from, to, text })

/** Alt+↑ / Alt+↓：整块与相邻行交换。到顶或到底返回 null，调用方不做任何事。 */
export function moveLineBlock(value, start, end, direction) {
  const { lines, first, last } = pickLines(value, start, end)
  if (direction < 0) {
    if (first === 0) return null
    const above = lines[first - 1]
    const block = lines.slice(first, last + 1)
    // 区间必须在改 lines 之前算：交换后前几行的长度变了，行首偏移跟着变
    const from = lineOffset(lines, first - 1)
    const to = from + above.length + 1 + block.join('\n').length
    lines.splice(first - 1, 1)
    lines.splice(last, 0, above)
    const shift = above.length + 1
    return edit(lines, start - shift, end - shift, from, to, [...block, above].join('\n'))
  }
  if (last >= lines.length - 1) return null
  const below = lines[last + 1]
  const block = lines.slice(first, last + 1)
  const from = lineOffset(lines, first)
  const to = lineOffset(lines, last + 1) + below.length
  lines.splice(last + 1, 1)
  lines.splice(first, 0, below)
  const shift = below.length + 1
  return edit(lines, start + shift, end + shift, from, to, [below, ...block].join('\n'))
}

/** Shift+Alt+↓：整块复制到下方，选区落在新复制出来的那一块（和 VSCode 一致）。 */
export function duplicateLineBlock(value, start, end) {
  const { lines, first, last } = pickLines(value, start, end)
  const block = lines.slice(first, last + 1)
  const at = lineOffset(lines, last) + lines[last].length
  lines.splice(last + 1, 0, ...block)
  const shift = block.join('\n').length + 1
  return edit(lines, start + shift, end + shift, at, at, `\n${block.join('\n')}`)
}

export const sourceTabKey = {
  key: 'Tab',
  run(target) {
    const { state, dispatch } = target
    if (state.readOnly) return false
    if (state.selection.ranges.some(range => !range.empty)) return indentMore(target)
    dispatch(state.update(state.replaceSelection(state.facet(indentUnit)), { scrollIntoView: true, userEvent: 'input' }))
    return true
  },
  shift: indentLess,
}

/** Only visit selected lines. Each edit changes one prefix so selection, folds and undo map through it. */
export function commentLines({ state, dispatch }, prefix, mode) {
  if (!prefix || state.readOnly) return false
  const targets = []
  let lastLine = 0
  for (const range of state.selection.ranges) {
    const first = state.doc.lineAt(range.from).number
    const last = state.doc.lineAt(range.empty ? range.to : range.to - 1).number
    for (let number = Math.max(first, lastLine + 1); number <= last; number++) {
      const line = state.doc.line(number)
      const indent = /^[ \t]*/u.exec(line.text)[0].length
      if (!line.text.trim()) continue
      const hasPrefix = line.text.startsWith(prefix, indent)
      const length = hasPrefix ? prefix.length + Number(line.text[indent + prefix.length] === ' ') : 0
      targets.push({ from: line.from + indent, length })
    }
    lastLine = last
  }
  const remove = mode === 'remove' || (mode === 'toggle' && targets.every(row => row.length))
  const edits = []
  for (const { from, length } of targets) {
    if (remove) {
      if (length) edits.push({ from, to: from + length })
    } else if (mode === 'toggle' || !length) edits.push({ from, insert: prefix + ' ' })
  }
  if (!edits.length) return false
  const changes = state.changes(edits)
  dispatch(state.update({ changes, selection: state.selection.map(changes, 1), userEvent: 'input.comment' }))
  return true
}

/** 行注释符：只列能整行注释的语言，其余（json / css / html / markdown / batch）返回空串，命令直接不生效。 */
const COMMENT_PREFIX = {
  javascript: '//', typescript: '//', clike: '//', powerbuilder: '//',
  python: '#', ruby: '#', shell: '#', yaml: '#', toml: '#', ini: '#',
  powershell: '#',
  lua: '--', sql: '--',
}

export function commentPrefixOf(language) {
  return COMMENT_PREFIX[String(language || '')] ?? ''
}
