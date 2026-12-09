import React from 'react'
const viewers=new Map(), remembered=new Map(), headChanges=new EventTarget()
const norm=p=>/^(?:[a-z]:|\/\/)/i.test(p) ? p.replaceAll('\\','/').toLowerCase() : p
function rememberedRoots(session) {
  if(!remembered.has(session)) {
    let roots=[];try {roots=JSON.parse(localStorage.getItem('dsh.world.pb-baselines:'+session)) || []}catch{}
    remembered.set(session,new Map((Array.isArray(roots)?roots:[]).filter(p=>typeof p==='string').map(p=>[norm(p),p])))
  }
  return remembered.get(session)
}
function remember(session,root,add) {
  const roots=rememberedRoots(session)
  if(add)roots.set(norm(root),root);else roots.delete(norm(root))
  try{localStorage.setItem('dsh.world.pb-baselines:'+session,JSON.stringify([...roots.values()]))}catch{}
}
// Earlier standalone builds remembered which project each numbered window owned.
function previousWindows(root) {
  const prefix='dsh.world.pb-baselines:', sessions=[]
  try {
    for(const key of Object.keys(localStorage)) {
      if(!key.startsWith(prefix))continue
      const session=key.slice(prefix.length)
      if(/^editor-\d+$/.test(session) && rememberedRoots(session).has(norm(root)))sessions.push(session)
    }
  } catch { /* The project store also checks the current and first window. */ }
  return sessions
}
export function usePbBaseline({rpc,sessionId,root,project,enabled,bound,visible,retain = false}) {
  const [state,setState]=React.useState(null), seq=React.useRef(0), current=React.useRef(null)
  const call=React.useCallback(async(op,p={},signal)=>{
    const reply=await rpc.call('/api','world-vscode-pb-baseline/'+op,{sessionId,root,...p},signal)
    if(!reply?.ok)throw Error(reply?.error?.message || '临时基线服务不可用。');return reply.value
  },[rpc,root,sessionId])
  // Close/minimize leaves the snapshot intact. Only a real different root consumes
  // the last closed slot; other concurrently open windows still own their roots.
  React.useLayoutEffect(()=>{
    if(retain || !sessionId || !root || !enabled)return
    const key=JSON.stringify([sessionId,norm(root)])
    viewers.set(key,(viewers.get(key)||0)+1)
    return ()=>{const count=viewers.get(key)-1;if(count)viewers.set(key,count);else viewers.delete(key)}
  },[sessionId,root,enabled,retain])
  React.useEffect(()=>{
    if(retain || !project || !enabled || !sessionId)return
    for(const previous of [...rememberedRoots(sessionId).values()]) {
      if(viewers.has(JSON.stringify([sessionId,norm(previous)])))continue
      remember(sessionId,previous,false)
      void call('forget',{root:previous}).catch(()=>remember(sessionId,previous,true))
    }
  },[sessionId,root,project?.id,enabled,call,retain])
  const [attempt,retry]=React.useReducer(n=>n+1,0)
  const eligible=Boolean(enabled && sessionId && project && !bound)
  React.useEffect(()=>{
    current.current=null;setState(null);seq.current++
    if(!eligible)return
    let active=true; if(!retain)remember(sessionId,root,true)
    // Do not await this from the folder opener or tie host capture to unmount.
    setState({root,loading:true,files:[]})
    call('open',retain ? {previousWindows:previousWindows(root)} : {}).then(({id,canUndo})=>{if(active && !current.current){current.current={id,call};setState({root,id,canUndo,files:[],loading:true})}})
      .catch(e=>{if(active && !current.current)setState({root,files:[],error:e.message})})
    // Sibling editor windows may have their SCM panel closed (and therefore no status poll).
    const moved=({detail})=>{
      if(detail.sessionId!==sessionId || detail.root!==norm(root))return
      current.current={id:detail.id,call};seq.current++
      setState({root,id:detail.id,canUndo:detail.canUndo,files:[],loading:true})
    }
    headChanges.addEventListener('head',moved)
    return ()=>{headChanges.removeEventListener('head',moved);active=false;current.current=null;seq.current++}
  },[eligible,call,project?.id,attempt,retain])
  const refresh=React.useCallback(async()=>{
    const ctx=current.current;if(!ctx || ctx.busy)return
    const n=++seq.current
    try {
      const result=await ctx.call('status',{id:ctx.id})
      if(current.current!==ctx || seq.current!==n)return
      const id=result.id || ctx.id
      if(id!==ctx.id)current.current={id,call:ctx.call}
      setState(s=>({...s,id,canUndo:result.canUndo,files:result.files,loading:false,error:null}))
    } catch(e){if(current.current===ctx && seq.current===n)setState(s=>({...s,error:e.message,loading:false}))}
  },[])
  const changeHead=async op=>{
    const ctx=current.current;if(!ctx || ctx.busy)return
    ctx.busy=true;seq.current++
    setState(s=>({...s,operation:op,actionError:null}))
    try {
      const {id,canUndo}=await ctx.call(op,{id:ctx.id})
      if(current.current!==ctx)return
      headChanges.dispatchEvent(new CustomEvent('head',{detail:{sessionId,root:norm(root),id,canUndo}}))
    } catch(e){
      if(current.current!==ctx)return
      ctx.busy=false;setState(s=>({...s,operation:null,actionError:e.message}));void refresh()
    }
  }
  const id=eligible && state?.root===root && state.id
  React.useEffect(()=>{
    if(!id || !visible)return
    let stopped=false,timer
    const poll=async()=>{if(!document.hidden)await refresh();if(!stopped)timer=setTimeout(poll,5000)}
    void poll();return ()=>{stopped=true;clearTimeout(timer)}
  },[id,visible,refresh])
  const read=React.useMemo(()=>id ? async(file,signal)=>{
    const prefix=norm(root.replace(/\/$/,'')+'/'); if(!norm(file).startsWith(prefix))return null
    const path=file.slice(prefix.length);if(!/^[^/]+\.pb[ld]\/[^/]+\.sr[adfmqsuwpjx]$/i.test(path))return null
    return (await call('source',{id,path},signal)).source
  } : null,[id,root,call])
  return {eligible,changeHead,state:eligible && state?.root===root ? state : null,id,read,refresh:eligible && state?.error && !id ? retry : refresh,
    diff:(path,draft)=>call('diff',{id,path,draft})}
}
