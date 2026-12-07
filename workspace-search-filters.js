export const MAX_FILE_BYTES = 1_200_000, MAX_MATCHES = 1000, MAX_MATCH_FILES = 200, MAX_MATCHES_PER_FILE = 50
/** Directories that never carry hand-written source worth searching. */
export const SKIPPED_DIRS = new Set([
  'node_modules', '.git', '.hg', '.svn', '.sl', 'dist', 'build', 'out', 'coverage',
  '.next', '.nuxt', '.cache', '.turbo', '.parcel-cache', '__pycache__', '.venv', 'venv',
  '.idea', '.vs', 'target', 'obj', 'bin', '.gradle', '.mypy_cache', '.pytest_cache',
])

export const BINARY_EXT = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'ico', 'icns', 'pdf', 'zip', 'gz', 'tgz',
  'bz2', 'xz', '7z', 'rar', 'tar', 'exe', 'dll', 'so', 'dylib', 'node', 'wasm', 'woff',
  'woff2', 'ttf', 'otf', 'eot', 'mp3', 'mp4', 'mov', 'avi', 'mkv', 'wav', 'flac', 'ogg',
  'webm', 'class', 'jar', 'pyc', 'pyd', 'db', 'sqlite', 'sqlite3', 'pdb', 'ilk', 'o', 'a', 'lib',
])

const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')

/** `*.js`, `src/**`, `*.{ts,tsx}` → a matcher over '/'-separated relative paths. */
export function compileGlob(pattern) {
  const raw = String(pattern || '').trim().replace(/\\/gu, '/').replace(/^\.\//u, '')
  if (!raw) return null
  let source = ''
  for (let index = 0; index < raw.length; index++) {
    const char = raw[index]
    if (char === '*') {
      if (raw[index + 1] === '*') {
        index++
        if (raw[index + 1] === '/') { index++; source += '(?:[^/]+/)*' } else source += '.*'
      } else source += '[^/]*'
    } else if (char === '?') source += '[^/]'
    else if (char === '{') {
      const end = raw.indexOf('}', index)
      if (end < 0) { source += '\\{'; continue }
      source += `(?:${raw.slice(index + 1, end).split(',').map(escapeRegExp).join('|')})`
      index = end
    } else source += escapeRegExp(char)
  }
  return { re: new RegExp(`^${source}$`, 'iu'), basenameOnly: !raw.includes('/'), subtree: raw.endsWith('/**') }
}

/** Split a comma-separated include/exclude field into matchers. */
export function parseGlobList(value) {
  if (value === undefined || value === null || value === '') return []
  if (typeof value !== 'string' || value.length > 1000) throw new Error('搜索过滤规则不能超过 1000 个字符。')
  return (value.match(/(?:\{[^{}]*\}|[^,])+/gu) || []).map(compileGlob).filter(Boolean)
}

export function passes(filters, path, basename, directory = false) {
  return filters.some(filter => filter.re.test(filter.basenameOnly ? basename : path) ||
    (directory && filter.subtree && filter.re.test(path + '/')))
}

// Reject a draft if the directory walker would never visit it. Paths are relative to their owning root.
export function searchablePath(path,excludes) {
  const parts=path.split('/'); let prefix=''
  return parts.every((name,i) => {
    const dir=i<parts.length-1; prefix=prefix ? prefix+'/'+name : name
    return !(dir && SKIPPED_DIRS.has(name) || !dir && BINARY_EXT.has(name.split('.').at(-1).toLowerCase()) || passes(excludes,prefix,name,dir))
  })
}
