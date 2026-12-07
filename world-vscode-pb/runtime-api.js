import versions from './runtime-api/versions.json' with {type:'json'}
import { CallableIndex } from './srw-callables.js'

const commonNames = 'MessageBox IsNull SetNull IsValid Len Left Right Mid Pos Trim Upper Lower Replace Space String Int Long Dec Real Double Date DateTime Time Today Now Abs Round Mod Min Max UpperBound LowerBound ClassName TypeOf Open Close OpenWithParm CloseWithReturn IsNumber IsDate IsTime RelativeDate DaysAfter FileOpen FileClose FileRead FileWrite FileExists GetProfileString SetProfileString'.split(' ')
export const globalSpelling = new Map(commonNames.map(s => [s.toLowerCase(),s]))
const sorted = options => options.sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0)
// Property inspection needs neither signature parsing nor CodeMirror completion items. Keep
// the compact declarations as the backing store; build each consumer's index on first use.
class RuntimeMembers {
  constructor(objects, lineage) {
    this.objects = objects
    this.lineage = lineage
    this.properties = new Map()
    this.defaults = new Map()
    this.propertyOwners = new Map()
    for (const base of lineage) {
      const row = objects[base]
      if (row[3]) for (const name of Object.keys(row[3])) {
        if (!this.defaults.has(name)) this.defaults.set(name,row[3][name])
      }
      for (const name of Object.keys(row[1])) {
        let owners = this.propertyOwners.get(name)
        if (!owners) {
          this.properties.set(name,row[1][name]); this.propertyOwners.set(name,owners=[])
          if (!this.defaults.has(name)) this.defaults.set(name,null) // a getter can shadow a literal
        }
        owners.push(base)
      }
    }
  }
  get calls() {
    if (!this._calls) {
      const calls = new CallableIndex(), global = this.lineage[0] === 'systemfunctions'
      for (const [depth,base] of this.lineage.entries()) {
        const methods = this.objects[base][2]
        for (const [name,signatures] of Object.entries(methods)) for (const signature of signatures) {
          calls.add(global ? globalSpelling.get(name) || name : name,signature,-1-depth,
            signature.startsWith('event ') ? 'event' : 'function',base)
        }
      }
      this._calls = calls
    }
    return this._calls
  }
  get options() {
    return this._options ||= sorted([...this.calls.options(), ...Array.from(this.properties, ([name,decl]) =>
      [name.toLowerCase(),{label:name,type:'property',detail:`${decl} · ${this.propertyOwners.get(name)[0]}`}])])
  }
}

export class RuntimeApi {
  constructor(version, data) {
    this.version = version
    this.objects = data.objects
    this.members = new Map()
    this.typeNames = data.types
    this.longptr = data.longptr
    this.enumNames = data.enums
    this.enumLabels = new Map()
  }
  enumValues(type) {
    const cached = this.enumLabels.get(type)
    if (cached || !this.enumNames || !Object.hasOwn(this.enumNames,type)) return cached
    const labels = [...new Set(this.enumNames[type].map(name=>name+'!'))]
    this.enumLabels.set(type,labels)
    return labels
  }
  get enums() {
    if (this.enumNames) {
      // Preserve catalog order even if an individual enum was inspected before completion.
      const complete = new Map()
      for (const type of Object.keys(this.enumNames)) complete.set(type,this.enumValues(type))
      this.enumLabels = complete
      this.enumNames = null
    }
    return this.enumLabels
  }
  get types() {
    if (!this._types) {
      const options = this.typeNames.map(label=>[label.toLowerCase(),{label,type:'type',detail:'PB 系统类型'}])
      if (this.longptr) options.push(['longptr',{label:'longptr',type:'type',detail:'PB 类型'}])
      for (const [type,labels] of this.enums) {
        for (const label of labels) options.push([label.toLowerCase(),{label,type:'enum',detail:type}])
      }
      this._types = sorted(options)
      this.typeNames = null
    }
    return this._types
  }
  has(type) { return !!type && Object.hasOwn(this.objects,type.toLowerCase()) }
  // Resolve a short implementation such as `event resize` without indexing a control's entire API.
  eventSignature(type, name) {
    const key=name.toLowerCase(), seen=new Set()
    for (let base=type?.toLowerCase(); this.has(base) && !seen.has(base);) {
      seen.add(base)
      const [parent,,methods]=this.objects[base]
      const events=Object.hasOwn(methods,key) && methods[key].filter(signature=>signature.startsWith('event '))
      if (events?.length) return events.length===1 ? events[0] : undefined
      base=parent.toLowerCase()
    }
  }
  forType(type) {
    if (!this.has(type)) return null
    type = type.toLowerCase()
    if (!this.members.has(type)) {
      const lineage = new Set()
      for (let base=type; this.has(base) && !lineage.has(base); base=this.objects[base][0].toLowerCase()) lineage.add(base)
      this.members.set(type,new RuntimeMembers(this.objects,[...lineage]))
    }
    return this.members.get(type)
  }
}

// Keep one entry per PB version across app restarts. A plugin update replaces that entry only
// when its declarations change. A browser without writable IndexedDB still shares in-flight reads.
let database
function openCache() {
  return database ||= new Promise(resolve => {
    if (!globalThis.indexedDB) return resolve(null)
    const req = indexedDB.open('world-vscode-pb-runtime-api',1)
    req.onupgradeneeded = () => req.result.createObjectStore('catalogs')
    req.onsuccess = () => resolve(req.result)
    req.onerror = req.onblocked = () => resolve(null)
  }).catch(() => null)
}
async function cacheRecord(version, record) {
  try {
    const db=await openCache(); if (!db) return
    return await new Promise((resolve,reject) => {
      const tx=db.transaction('catalogs',record ? 'readwrite' : 'readonly'), store=tx.objectStore('catalogs')
      const req=record ? store.put(record,version) : store.get(version)
      tx.oncomplete=()=>resolve(req.result); tx.onerror=tx.onabort=()=>reject(tx.error)
    })
  } catch { /* cache storage is optional */ }
}
export function runtimeLoader(storage = cacheRecord) {
  const loaded = new Map()
  return (version,rpc) => {
    if (!Object.hasOwn(versions,version) || !rpc) return Promise.resolve(null)
    const revision = versions[version]
    if (!loaded.has(version)) {
      const task = (async () => {
        const cached = await storage(version)
        if (cached?.revision === revision && cached.data?.objects?.systemfunctions) {
          try { return new RuntimeApi(version,cached.data) } catch { /* replace an unreadable cached record */ }
        }
        const reply = await rpc.call('/api','world-vscode-pb-api/catalog',{version,revision})
        if (!reply?.ok || !reply.value?.objects?.systemfunctions) throw Error(reply?.error?.message || '系统声明暂不可用')
        const api = new RuntimeApi(version,reply.value)
        await storage(version,{revision,data:reply.value}); return api
      })().catch(error => { loaded.delete(version); throw error })
      loaded.set(version,task)
    }
    return loaded.get(version)
  }
}
export const loadRuntimeApi = runtimeLoader()
export const supportedRuntime = version => Object.hasOwn(versions,version)
