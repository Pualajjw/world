// No draft bytes leave the browser. Only create a worker for a query with editable drafts;
// hand over one snapshot at a time, and terminate even a pathological user regex on cancel.
import matcherModule from './workspace-matches.js' with {type:'text'}
import {MAX_MATCHES,MAX_MATCH_FILES,MAX_MATCHES_PER_FILE} from './workspace-search-filters.js'
const MAX_DRAFT_BYTES=8*1024*1024 // Matches the editable CodeMirror limit, not the smaller disk-walk limit.
const workerCode = matcherModule + `
self.onmessage = ({data:{text,options,limit,offset,maxBytes,replacement}}) => {
  try {
    if (text.length > maxBytes || text.includes('\\0'))
      return postMessage({skipped:true})
    const m=buildMatcher(options)
    postMessage(replacement === undefined ? searchMatches(text,m,limit,offset) : replaceText(text,m,replacement,options.regex,maxBytes))
  } catch (error) { postMessage({error:error.message}) }
}`
export async function withDraftWorker(signal,task) {
  signal.throwIfAborted()
  const url=URL.createObjectURL(new Blob([workerCode],{type:'text/javascript'})); let worker, timer
  try {
    worker=new Worker(url,{type:'module'})
    const request=data=>new Promise((resolve,reject)=>{
      signal.throwIfAborted()
      const abort=()=>reject(signal.reason)
      const finish=callback=>value=>{clearTimeout(timer);signal.removeEventListener('abort',abort);callback(value)}
      const fail=finish(reject), done=finish(resolve)
      signal.addEventListener('abort',abort,{once:true}); timer=setTimeout(()=>fail(Error('草稿搜索超时，请缩小范围。')),12000)
      worker.onmessage=e=>e.data.error ? fail(Error(e.data.error)) : done(e.data)
      worker.onerror=e=>fail(Error(e.message || '无法启动草稿搜索'))
      worker.postMessage({...data,maxBytes:MAX_DRAFT_BYTES})
    })
    return await task(request)
  } finally {clearTimeout(timer);worker?.terminate();URL.revokeObjectURL(url)}
}
export async function searchDrafts(drafts,options,signal) {
  if (!drafts.length) return {files:[],limited:false,skipped:0}
  return withDraftWorker(signal,async request=>{
    const result=[]; let displayed=0, limited=false, skipped=0
    for (const file of drafts) {
      signal.throwIfAborted()
      if (displayed>=MAX_MATCHES || result.length>=MAX_MATCH_FILES) {limited=true; break}
      const text=file.read(); if (text.length>MAX_DRAFT_BYTES) {skipped++; continue}
      const hit=await request({options,text,limit:Math.min(MAX_MATCHES_PER_FILE,MAX_MATCHES-displayed)})
      if (hit.skipped) skipped++
      if (hit.count) {result.push({root:file.root,path:file.path,target:file.target,draft:true,tabId:file.tabId,stamp:file.stamp,revision:file.revision,...hit}); displayed+=hit.matches.length}
    }
    return {files:result,limited,skipped}
  })
}
export function mergeSearchResults(result,drafts,hidden,root,pathJoin) {
  const files=[]; let total=0, displayed=0, truncated=result.truncated || drafts.limited
  const add=f=>{
    if (files.length>=MAX_MATCH_FILES || displayed>=MAX_MATCHES) {truncated=true;return false}
    const count=f.count ?? f.matches.length, n=Math.min(f.matches.length,MAX_MATCHES-displayed)
    total+=count;displayed+=n;if (n<count) truncated=true
    files.push(n===f.matches.length ? f : {...f,matches:f.matches.slice(0,n)}); return true
  }
  for (const f of drafts.files) if (!add(f)) break
  for (const f of result.files) {
    const base=(f.root || root).replaceAll('\\','/'), target=pathJoin(base,f.path)
    if (!hidden(target) && !add({...f,root:base,target})) break
  }
  return {...result,files,total,truncated,skipped:(result.skipped || 0)+drafts.skipped,fileCount:files.length}
}
