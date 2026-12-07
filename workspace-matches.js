const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')

const MAX_LINE_CHARS = 400

/** Build the matcher for one query; thrown SyntaxErrors become a readable failure. */
export function buildMatcher({ query, regex = false, caseSensitive = false }) {
  const flags = caseSensitive ? 'gu' : 'giu'
  if (regex) {
    try { return new RegExp(query, flags) }
    catch (error) { throw Object.assign(new Error(`正则表达式无效：${String(error?.message || error)}`), { code: 'SEARCH_INVALID_PATTERN' }) }
  }
  return new RegExp(escapeRegExp(query), flags)
}

/** Keep a very long line readable around its first hit. */
export function clipLine(line, ranges) {
  if (line.length <= MAX_LINE_CHARS) return { text: line, ranges, prefix: false, suffix: false }
  const first = ranges[0]?.[0] ?? 0
  const left = Math.max(0, Math.min(first - 60, line.length - MAX_LINE_CHARS))
  const right = Math.min(line.length, left + MAX_LINE_CHARS)
  return {
    text: line.slice(left, right),
    ranges: ranges
      .map(([start, end]) => [Math.max(0, start - left), Math.min(right - left, end - left)])
      .filter(([start, end]) => end > start && start < right - left),
    prefix: left > 0,
    suffix: right < line.length,
  }
}

// One iterator defines both the displayed columns and what a replacement may change.
// Do not split a large export into an array of lines or materialize its full match list.
function* occurrences(text, matcher, rejectEmpty = false) {
  for (let from = 0, line = 1; from <= text.length; line++) {
    let end = text.indexOf('\n', from)
    if (end === -1) end = text.length
    const body = text.slice(from, end > from && text.charCodeAt(end - 1) === 13 ? end - 1 : end)
    matcher.lastIndex = 0
    let m
    while ((m = matcher.exec(body))) {
      if (m[0].length) yield { from, line, body, m }
      else {
        if (rejectEmpty) throw Object.assign(new Error('这个正则能匹配空字符串，不能用于替换。'), {code:'SEARCH_INVALID_PATTERN'})
        matcher.lastIndex += matcher.unicode && body.codePointAt(matcher.lastIndex) > 0xffff ? 2 : 1
      }
    }
    if (end === text.length) break
    from = end + 1
  }
}

export function searchMatches(text, matcher, limit = 50, offset = 0) {
  const matches = []; let count = 0
  for (const {line, body, m} of occurrences(text, matcher)) {
    if (++count > offset && count-offset <= limit) matches.push({line, column:m.index, ...clipLine(body, [[m.index, m.index + m[0].length]])})
  }
  return {matches,count}
}
export const matchText = (text, matcher) => searchMatches(text, matcher).matches

// Bound expansion while assembling it: a small template containing repeated $` / $'
// can otherwise allocate gigabytes from a single valid, long input line.
function expand(template, m, budget) {
  const tokens = /\$(\$|&|`|'|\d{1,2}|<[^>]*>)/g
  let at = 0, out = '', hit
  while ((hit = tokens.exec(template))) {
    const [token,op] = hit
    let value = token
    if (op === '$') value = '$'
    else if (op === '&') value = m[0]
    else if (op === '`') value = m.input.slice(0,m.index)
    else if (op === "'") value = m.input.slice(m.index+m[0].length)
    else if (op[0] === '<') value = m.groups ? m.groups[op.slice(1,-1)] ?? '' : token
    else if (+op > 0 && +op < m.length) value = m[+op] ?? ''
    else if (op.length === 2 && +op[0] > 0 && +op[0] < m.length) value = (m[+op[0]] ?? '') + op[1]
    if (out.length + hit.index-at + value.length > budget) throw new Error('替换后文件过大')
    out += template.slice(at,hit.index) + value; at = tokens.lastIndex
  }
  return out + template.slice(at)
}
export function replaceText(text, matcher, replacement, regex = false, maxChars = Infinity) {
  let at = 0, count = 0, size = 0
  const parts = [], chunks = [], captures = regex && replacement.includes('$')
  for (const {from, m} of occurrences(text, matcher, true)) {
    const start = from+m.index, value = captures ? expand(replacement,m,maxChars-size-(start-at)) : replacement
    size += start-at+value.length
    if (size > maxChars) throw new Error('替换后文件过大')
    parts.push(text.slice(at,start),value); at=start+m[0].length; count++
    if (parts.length >= 2048) { chunks.push(parts.join('')); parts.length = 0 }
  }
  if (!count) return {text,count}
  if (size + text.length-at > maxChars) throw new Error('替换后文件过大')
  parts.push(text.slice(at)); chunks.push(parts.join('')); return {text:chunks.join(''),count}
}
