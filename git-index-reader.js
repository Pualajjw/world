// One cache per editor window, session and Git root. Retain only a bounded
// working set. A hit still has to be confirmed against the *current* index:
// an external git add/reset can change a blob without changing porcelain status.
export function createIndexReader(fetchBase, { maxEntries = 16, maxChars = 4 * 1024 * 1024 } = {}) {
  const recent = new Map()
  let chars = 0
  function forget(path) {
    const old = recent.get(path)
    if (old) { chars -= old.source.length; recent.delete(path) }
  }
  return async (path, signal) => {
    signal?.throwIfAborted()
    const prior = recent.get(path)
    const result = await fetchBase(path, prior?.blob || '', signal)
    signal?.throwIfAborted()
    const source = result?.unchanged === true && prior && result.blob === prior.blob
      ? prior.source : typeof result?.source === 'string' ? result.source : null
    forget(path)
    if (source !== null && result?.blob && source.length <= maxChars) {
      recent.set(path, { blob: result.blob, source }); chars += source.length
      while (recent.size > maxEntries || chars > maxChars) forget(recent.keys().next().value)
    }
    return source
  }
}
