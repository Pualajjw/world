import MarkdownIt from 'markdown-it'
import { sourceName } from './vendor/pbl-reader.js'

const http = /^https?:\/\//i
const pbIdentifier = /^(?:w|u|uo|n|nvo|d|ds|dw|m|s|f|gf|p|a)_[\p{L}\p{N}_$#-]+$/iu
const validPosition = value => Number.isSafeInteger(value) && value > 0
const normalized = value => value.replaceAll('\\', '/')
const basename = path => normalized(path).split('/').pop()
const absolute = path => /^(?:[a-z]:\/|\/)/i.test(path)

function coordinates(path, line = 1, column = 1) {
  line = Number(line)
  column = Number(column)
  return validPosition(line) && validPosition(column) ? { path, line, column } : null
}
function reference(text, env) {
  const here = /^第\s*(\d+)\s*行(?:[，,]?\s*第\s*(\d+)\s*列)?$/u.exec(text)
  if (here) return env.path ? coordinates('', here[1], here[2]) : null
  if (/^(?:(?:https?|file|javascript|data|vbscript|mailto|command):|\/\/|#)/i.test(text)) return null
  const suffix = /:(\d+)(?::(\d+))?$/u.exec(text)
  const path = normalized(suffix ? text.slice(0, suffix.index) : text)
  const tail = path.replace(/^[a-z]:\//i, '/').replace(/^\/\/(?=[^/]+\/[^/]+\/)/, '/')
  if (!/^[\p{L}\p{N}_.$#@ ()[\]/-]+$/u.test(tail) || tail.includes('//') ||
      /[./]$/u.test(path) || /^\d+$/u.test(path)) return null
  if (!suffix && !sourceName(basename(path)) && !pbIdentifier.test(path) && !env.names?.has(path.toLowerCase())) return null
  return coordinates(path, suffix?.[1], suffix?.[2])
}

const markdown = new MarkdownIt({ html: false }).disable('image')
const escape = markdown.utils.escapeHtml
function destination(url) {
  try { return reference(decodeURIComponent(url), {}) } catch { return null }
}
markdown.validateLink = url => http.test(url) || Boolean(destination(url))
function attributes({ path, line, column }) {
  return `href="#world-code" data-world-code="${escape(path)}" data-line="${line}" data-column="${column}"`
}
markdown.renderer.rules.link_open = (tokens, i, options, env, renderer) => {
  const token = tokens[i], url = token.attrGet('href')
  const local = !http.test(url) && destination(url)
  if (local) return `<a ${attributes(local)}>`
  token.attrSet('target', '_blank')
  token.attrSet('rel', 'noopener noreferrer')
  return renderer.renderToken(tokens, i, options)
}
// Consume URLs as one token so filenames inside them never become editor actions.
// Quoted code can also name a single path containing spaces.
const candidates = /[a-z][a-z\d+.-]*:\/\/[^\s<>]+|第\s*\d+\s*行(?:[，,]?\s*第\s*\d+\s*列)?|(?:[a-z]:[\\/]|[\w.$#@-]*[\\/])[\p{L}\p{N}_.$#@/\\-]+(?::\d+(?::\d+)?)?|[\w.$#@-]+(?::\d+(?::\d+)?)?/giu
function linked(content, env, code) {
  const wrap = (label, ref) => ref ? `<a ${attributes(ref)}>${escape(label)}</a>` : escape(label)
  const exact = code && reference(content, env)
  if (exact) return wrap(content, exact)
  let html = '', end = 0
  for (const m of content.matchAll(candidates)) {
    const label = m[0].replace(/[.]+$/u, ''), ref = reference(label, env)
    if (!ref) continue
    html += escape(content.slice(end, m.index)) + wrap(label, ref)
    end = m.index + label.length
  }
  return html + escape(content.slice(end))
}
markdown.core.ruler.after('text_join', 'world_code', state => {
  for (const block of state.tokens) {
    let inLink = false
    for (const token of block.children || []) {
      if (token.type === 'link_open') inLink = true
      else if (token.type === 'link_close') inLink = false
      else if (!inLink && ['code_inline', 'text'].includes(token.type)) {
        const code = token.type === 'code_inline'
        const body = linked(token.content, state.env, code)
        token.type = 'html_inline'
        token.content = code ? `<code>${body}</code>` : body
      }
    }
  }
})
export function renderReply(text, path, openObjects) {
  return markdown.render(text, { path, names: new Set((openObjects || []).map(name => name.toLowerCase())) })
}

function join(root, relative) {
  const parts = normalized(root).replace(/\/+$/, '').split('/')
  const floor = parts[0] === '' && parts[1] === '' ? 4 : 1
  for (const part of relative.split('/')) {
    if (part === '..') { if (parts.length > floor) parts.pop() }
    else if (part && part !== '.') parts.push(part)
  }
  return parts.join('/')
}

// Search by exact filename/object name. A reference to the quoted object or a sibling
// wins over another library's homonym. Otherwise require a unique match.
export async function resolveReplyPath(ref, origin, findObjects, findFiles) {
  const root = normalized(origin.root || ''), quoted = normalized(origin.path || '')
  const current = quoted && (absolute(quoted) ? quoted : join(root, quoted))
  if (!ref) return current
  if (absolute(ref)) return ref
  if (!root) throw Error('缺少留言来源目录，无法定位 ' + ref)
  const directory = current ? current.slice(0, current.lastIndexOf('/') + 1) : root.replace(/\/?$/, '/')
  if (ref.includes('/')) return join(/^\.{1,2}\//.test(ref) ? directory : root, ref)
  const key = ref.toLowerCase()
  const matches = path => {
    const file = basename(path).toLowerCase()
    return file === key || (sourceName(file) && file.slice(0, -4) === key)
  }
  if (current && matches(current)) return current
  const choose = paths => {
    const files = [...new Set(paths.map(normalized).filter(matches).map(path => absolute(path) ? path : join(root, path)))]
    const comparable = path => /^(?:[a-z]:\/|\/\/)/i.test(path) ? path.toLowerCase() : path
    const siblings = files.filter(path => comparable(path.slice(0, path.lastIndexOf('/') + 1)) === comparable(directory))
    const choices = siblings.length ? siblings : files
    if (choices.length > 1) throw Error(`找到多个 ${ref}，请使用带目录的路径：${choices.slice(0, 4).join('、')}`)
    return choices[0]
  }
  const pb = sourceName(ref) || !ref.includes('.')
  const project = pb && findObjects && choose(await findObjects(key))
  if (project) return project
  const result = await findFiles(ref)
  const path = choose([...(origin.files || []), ...result.files.map(file => file.target || file.path)])
  if (!path) throw Error('未找到 ' + ref)
  return path
}
