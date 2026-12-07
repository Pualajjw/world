// The desktop owns the registry. Extensions can load before or after the first editor.
let current = null
const listeners = new Set()
export const vscodeExtensions = {
  getSnapshot: () => current,
  subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
  register(extension) {
    if (current) throw new Error('World VSCode 已注册 PowerBuilder 支持。')
    current = extension
    for (const notify of listeners) notify()
    return () => {
      if (current !== extension) return
      current = null
      for (const notify of listeners) notify()
    }
  },
}
