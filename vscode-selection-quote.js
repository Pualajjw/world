// Chat quotes are capped; the editor selection and the OS clipboard are not.
const QUOTE_LIMIT = 20000

export function snapshotSelection(doc, from, to) {
  if (from === to) return null
  const first = doc.lineAt(from), last = doc.lineAt(to)
  let end = to, lastNumber = last.number
  if (to === last.from) {
    // The selection ends in LF. Find the earliest line followed only by LFs up
    // to `to`, without slicing/scanning even a million trailing empty lines.
    let lo = first.number, hi = last.number - 1
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (to - doc.line(mid).to === last.number - mid) hi = mid
      else lo = mid + 1
    }
    lastNumber = lo; end = Math.max(from, doc.line(lo).to)
  }
  const text = doc.sliceString(from, Math.min(end, from + QUOTE_LIMIT))
  // This snapshot can outlive the tab. Detach substrings of very long lines
  // rather than pinning the source buffer for the sake of a short chat quote.
  return { from: first.number, to: lastNumber, text: structuredClone(text), truncated: end - from > QUOTE_LIMIT }
}

export function selectionQuoteBody(selection) {
  // A capped prefix may end halfway through a run of newlines within the
  // selection. Only trim the actual end (native textarea snapshots are raw).
  const raw = selection.truncated ? selection.text : selection.text.replace(/\n+$/, '')
  return selection.truncated || raw.length > QUOTE_LIMIT
    ? `${raw.slice(0, QUOTE_LIMIT)}\n…（已截断，完整内容见文件）` : raw
}
