import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { gunzip } from 'node:zlib'
import { promisify } from 'node:util'
import versions from './runtime-api/versions.json' with {type:'json'}

const unpack = promisify(gunzip)
export function runtimeApiService() {
  const catalogs = new Map()
  return {async call(_, {version, revision}) {
    if (!Number.isInteger(version) || !Object.hasOwn(versions, version)) throw Error('此 PBVM 版本未随插件提供系统声明。')
    if (revision !== versions[version]) throw Error('系统声明已更新，请重新加载 World。')
    if (!catalogs.has(version)) {
      const task = readFile(new URL(`./runtime-api/${version}.json.gz`, import.meta.url)).then(unpack).then(raw => {
        if (createHash('sha256').update(raw).digest('hex') !== revision) throw Error('PBVM 系统声明校验失败。')
        return JSON.parse(raw)
      }).catch(error => { catalogs.delete(version); throw error })
      catalogs.set(version, task)
    }
    return catalogs.get(version)
  }}
}
