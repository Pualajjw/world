import { CallableIndex, rankCalls } from './srw-callables.js'
import { findMemberDefinition, findPainterMember } from './srw-model.js'
import { PB_TYPES } from './powerscript.js'

export async function memberLinks(script, parent, signal, objectIndex, relativeToRoot) {
  const binding = await script.resolve(signal)
  signal.throwIfAborted()
  if (binding?.type) {
    const {matches, objectNote} = await objectIndex.find(binding.type)
    const targets = matches.filter(path => /\.sr[uwams]$/i.test(path))
    if (targets.length || !binding.local) return {matches:targets, scope:binding.type,
      objectNote:objectNote || (!targets.length && `工程中未找到对象 ${binding.type}。`)}
  }
  return binding?.local ? {matches:[relativeToRoot(parent.srw.path)], scope:binding.local, objectNote:''}
    : {matches:[], objectNote:'未能从当前脚本的声明确定对象类型。'}
}

// Completion and hover share a receiver-scoped index. Narrowing a prefix or changing
// overload pages does not re-export/reparse a target. Key open drafts by immutable identity.
export async function previewCall(from, binding, member, signal, { pbProject, collectionMode, rootPath, withinFolder, normalizePath, tabs, sameFolder, largeHandles, versions, callables, tabText, readApplication, objectIndex, joinPath, dirName }) {
  const inProject = pbProject && !collectionMode && withinFolder(normalizePath(from.path),rootPath)
  const api = from.runtimeApi || await from.readRuntimeApi?.()
  signal.throwIfAborted()
  const lists = []
  const read = async (path, scope, painter, globalOnly = false) => {
    signal.throwIfAborted()
    const tab = !painter && tabs.find(t => (!t.kind || t.designKey) && sameFolder(t.path,path))
    painter ||= tab?.srw
    const patches = painter?.edits.patches, live = tab && largeHandles.get(tab.id)?.doc()
    const key = JSON.stringify([path,scope,globalOnly,versions.get(path),callables.id(painter || live || tab),
      callables.id(patches?.get('declare:localExternal')?.doc),callables.id(patches?.get('declare:globalExternal')?.doc)])
    const index = await callables.get(key, async sharedSignal => {
      sharedSignal.throwIfAborted()
      const index = new CallableIndex(globalOnly)
      if (painter?.model) await findPainterMember(painter,scope,'',sharedSignal,index)
      else {
        const source = painter ? painter.text : tab?.document ? live ?? tabText(tab) : (await readApplication(path,sharedSignal)).source
        await findMemberDefinition(source,scope,'',sharedSignal,index)
      }
      return index
    },signal)
    signal.throwIfAborted()
    if (!member) { lists.push(index.options()); return null }
    const entries = index.lookup(member)
    return entries && rankCalls(entries,binding.actual)
  }
  const local = binding.local || (binding.type && from.model.objects.has(binding.type) ? binding.type : null)
  if (local) {
    const hit = await read(from.path,local,from)
    if (hit) return hit
    if (binding.bare && from.model.root?.id !== local) {
      const rootHit = await read(from.path,from.model.root.id,from)
      if (rootHit) return rootHit
    }
  }
  if (inProject && binding.type && !api?.has(binding.type) && !PB_TYPES.has(binding.type) && local !== binding.type) {
    const {matches} = await objectIndex.find(binding.type)
    const targets = matches.filter(p => /\.sr[uwam]$/i.test(p)).map(p => joinPath(rootPath,p))
    const candidates = targets.length > 1 ? targets.filter(p => sameFolder(dirName(p),dirName(from.path))) : targets
    if (candidates.length === 1) { const hit = await read(candidates[0],binding.type); if (hit) return hit }
  }
  if (member && api) {
    const owner = from.model.objects.get(local)
    const methods = api.forType(owner?.nativeBase || owner?.base || binding.type)?.calls.lookup(member)
    if (methods) return rankCalls(methods,binding.actual)
  }
  if (member && inProject && binding.bare && !from.model.isApplication && pbProject.application) {
    const app=pbProject.application
    const hit=await read(joinPath(joinPath(rootPath,app.library),app.name),app.name.replace(/\.sra$/i,''),null,true)
    if (hit) return hit
  }
  if (member && binding.bare && api) {
    const functions=api.forType('systemfunctions').calls.lookup(member)
    if (functions) return rankCalls(functions,binding.actual)
  }
  return member ? null : lists
}
