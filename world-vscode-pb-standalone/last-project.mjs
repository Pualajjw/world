import {readFile, stat} from 'node:fs/promises'
import {isAbsolute, join} from 'node:path'
import {writeFileAtomic} from '@deepseek-ai/dsh-atomic-write'

export function lastProject(userData) {
  const file = join(userData, 'last-pbt.json')
  let pending = Promise.resolve()
  return {
    remember(path) {
      if (!isAbsolute(path) || !/\.pbt$/i.test(path)) return
      pending = pending.catch(() => {}).then(() => writeFileAtomic(file, JSON.stringify(path), {mode:0o600}))
      return pending
    },
    async restore() {
      try {
        await pending
        const path = JSON.parse(await readFile(file, 'utf8'))
        if (typeof path === 'string' && isAbsolute(path) && /\.pbt$/i.test(path) && (await stat(path)).isFile()) return path
      } catch (error) { if (error.code !== 'ENOENT') console.warn('无法恢复上次打开的 PBT', error.message) }
    },
    flush: () => pending,
  }
}
