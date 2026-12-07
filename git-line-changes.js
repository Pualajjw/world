import { diffArrays } from 'diff'

// Inclusive, one-based logical lines. A deletion belongs to the boundary after
// the last survivor (before line one when there is no preceding line).
export const NO_CHANGES = Object.freeze([])
export const DIFF_TEXT_LIMIT = 2 * 1024 * 1024
export function lineChanges(base, draft) {
  if (typeof base !== 'string' || draft === base || draft.length > DIFF_TEXT_LIMIT) return NO_CHANGES
  const maxLines = 100_000
  const a = base ? base.split('\n', maxLines + 1) : [], b = draft ? draft.split('\n', maxLines + 1) : []
  if (a.length > maxLines || b.length > maxLines) return NO_CHANGES
  let start = 0, endA = a.length, endB = b.length
  while (start < endA && start < endB && a[start] === b[start]) start++
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB-- }
  const parts = diffArrays(a.slice(start, endA), b.slice(start, endB), { timeout: 32 })
  if (!parts) return NO_CHANGES // A pathological rewrite must not freeze typing or invent markers.
  const ranges = []; let line = start + 1, oldLine = start + 1, before = [], after = []
  function flush() {
    if (!before.length && !after.length) return
    const from = after.length ? line : Math.max(1, line - 1)
    ranges.push({ from, to: after.length ? line + after.length - 1 : from,
      kind: after.length ? (before.length ? 'modified' : 'added') : (line === 1 ? 'deleted-top' : 'deleted'),
      oldLine, newLine: line, before, after })
    oldLine += before.length; line += after.length; before = []; after = []
  }
  for (const part of parts) {
    if (part.removed) before = part.value
    else if (part.added) after = part.value
    else { flush(); oldLine += part.count; line += part.count }
  }
  flush(); return ranges
}
export function rangeAt(ranges, line) {
  let lo = 0, hi = ranges.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1, r = ranges[mid]
    if (line < r.from) hi = mid
    else if (line > r.to) lo = mid + 1
    else return r
  }
}
