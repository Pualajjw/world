import {DraftDetail} from './draft-detail.js'
import React from 'react'
import { worldConfirm } from './editor-dialogs.js'

const h=React.createElement, PAGE=15
const actionLabel = {install:'安装',uninstall:'卸载','draft-install':'安装'}
async function request(rpc,method,payload,signal) {
  const reply=await rpc.call('/api',method,payload,signal)
  if (!reply?.ok) throw Error(reply?.error?.message || '包管理请求失败。')
  return reply.value
}

/** Closed projects cost one disclosure button, no RPC, timers, CLI or registry enumeration. */
export const ProjectPackages=React.memo(function ProjectPackages({rpc,sessionId,project,onChanged,onOpenObject,FolderIcon,FileIcon,RefreshIcon,AddIcon}) {
  const [expanded,expand]=React.useState(false), [data,setData]=React.useState(null), [busy,setBusy]=React.useState('')
  const [input,setInput]=React.useState(''), [result,setResult]=React.useState(null), [page,setPage]=React.useState(0)
  const [draftName,setDraftName]=React.useState('')
  const [adding,setAdding]=React.useState(false), [selected,select]=React.useState(null)
  const source=React.useRef(null), addButton=React.useRef(null)
  React.useLayoutEffect(()=>{if (adding) source.current?.focus({preventScroll:true})},[adding])
  const read=React.useRef(null), writing=React.useRef(false), visible=React.useRef(false), live=React.useRef(false), panelId=React.useId()
  const root=project.root, target=project.pbtPath, version=project.pbVersion
  const call=(op,extra,signal)=>request(rpc,`world-pb-packages/${op}`,{sessionId,root,...extra},signal)
  React.useLayoutEffect(()=>{ live.current=true; return ()=>{live.current=false; read.current?.abort()} },[])
  const load=async () => {
    read.current?.abort(); const token=new AbortController(); read.current=token; setBusy('读取')
    try {
      const value=await call('list',{},token.signal)
      if(!Array.isArray(value?.drafts))throw Error('当前 Host 尚未加载新版 PB 包管理。请保存工作并重启 DSH 应用与 Host。')
      if (!token.signal.aborted) {setData(value); setPage(0); setResult(old=>old?.readError?null:old);return value}
    } catch(e) { if (!token.signal.aborted) {
      const stale=/projects\?\.list is not a function/.test(e.message)
      setData(null);setResult({error:true,readError:true,text:`读取安装记录失败：${e.message}${stale?'。请保存工作并重启 DSH 应用与 Host；只刷新页面不会重载后台插件。':''}`})
    } }
    finally { if (!token.signal.aborted) setBusy('') }
  }
  const toggle=()=>{
    visible.current=!expanded
    if (!expanded) {expand(true); if (!writing.current) void load() }
    else {expand(false); setAdding(false); select(null); read.current?.abort(); if (!writing.current) setBusy('')}
  }
  const remount=async()=>{
    // Use the owning provider, without passing settings or switching to its returned root.
    const saved=await request(rpc,`${project.plugin}-project/open`,{path:target})
    if (!saved?.path) throw Error('登记插件未返回工程位置。')
    await onChanged(root)
  }
  const mutate=async(op,value,draftVersion)=>{
    if (!value || busy || writing.current || !data) return
    const verb=actionLabel[op]; writing.current=true
    try {
      const yes=await worldConfirm({title:`${verb}包？`,message:`${verb} ${value}`,confirmLabel:`确认${verb}`,
        danger:op==='uninstall' || project.kind==='exe',detail:[`目标：${target}`,`PB ${(version/10).toFixed(1)}`,
          project.kind==='exe'?'将改写原 EXE 的内嵌库清单。':'将更新原 PBT 的库列表。',
          data.sharedWith.length?`与 ${data.sharedWith.join('、')} 共用安装记录和包文件。`:'同目录工程共用安装记录。'].join('\n')})
      if (!yes || !live.current) return
      setBusy(verb); setResult(null)
      const outcome=await call(op,{...(op==='draft-install'?{library:value,draftVersion}:{value}),expectedTarget:target,expectedVersion:version})
      let warning=''
      try {await remount()} catch(e) {warning=`工程树未刷新：${e.message}`}
      if (!live.current) return
      setResult({text:[outcome.success?`已${verb} ${value}`:`${verb}失败（退出码 ${outcome.exitCode ?? '未知'}）`,warning].filter(Boolean).join('\n'),
        output:outcome.output, error:!outcome.success || !!warning, retryMount:!!warning})
      if (outcome.success) {
        if (op==='install') {
          if (source.current?.form?.contains(document.activeElement)) addButton.current?.focus({preventScroll:true})
          setInput(''); setAdding(false)
        }
        if (op==='uninstall') select(null)
      }
      if (visible.current) await load()
    } catch(e) { if (live.current) setResult({error:true,text:`${verb}未完成：${e.message}`}) }
    finally {writing.current=false; if (live.current) setBusy('')}
  }
  const edit=async(op,fields)=>{
    if (busy || writing.current) return false
    writing.current=true;setBusy(op==='draft-create'?'创建':'编译');setResult(null)
    try {
      const saved=await call(op,{...fields,expectedTarget:target,expectedVersion:version})
      if (!live.current) return false
      if(op==='draft-create') {
        setDraftName('');setAdding(false)
        if(visible.current){const next=await load();const i=next?.drafts?.indexOf(saved.library)??-1
          if(i>=0){setPage(Math.floor(i/PAGE));select('draft:'+saved.library)}}
      }
      setResult({text:op==='draft-create'?`已创建空库 ${saved.library}。`:`已编译 ${fields.object}。`});return true
    }catch(e){if(live.current)setResult({error:true,text:e.message});return false}
    finally{writing.current=false;if(live.current)setBusy('')}
  }
  const lastVersion=React.useRef(version)
  React.useEffect(()=>{if(lastVersion.current!==version){lastVersion.current=version;select(null);if(visible.current)void load()}},[version])
  const retryMount=async()=>{
    setBusy('刷新工程库'); try {await remount(); if(live.current) setResult({text:'已刷新工程库。'})}
    catch(e){if(live.current)setResult({error:true,retryMount:true,text:e.message})} finally {if(live.current)setBusy('')}
  }
  const rows=React.useMemo(()=>[...(data?.drafts||[]).map(library=>({draft:true,name:library})),...(data?.packages||[])],[data]), activePage=Math.min(page,Math.max(0,Math.ceil(rows.length/PAGE)-1))
  const shared=data?.sharedWith.length ? `与 ${data.sharedWith.join('、')} 共享安装记录及文件。` : '安装记录由同目录工程共享。'
  const refresh=()=>{setResult(null); if (!expanded) toggle(); else void load()}
  const toggleAdd=()=>{if (!expanded) toggle(); setAdding(adding?false:'install')}
  return h('section',{className:'world-vscode-roots world-pkg', 'aria-label':'工程包管理'},
    h('div',{className:'world-vscode-roots-head'},
      h('button',{type:'button',className:'world-pkg-title','aria-expanded':expanded,'aria-controls':panelId,
        title:expanded?'收起已安装包':'展开已安装包',onClick:toggle},'pbnpm 包管理',
        expanded && data && h('span',{'aria-hidden':true},` · ${rows.length}`)),
      h('div',{className:'world-vscode-sidebar-actions'},
        h('button',{type:'button',className:'world-vscode-sidebar-act',disabled:!!busy,'aria-label':'刷新',title:'刷新已安装包',onClick:refresh},
          RefreshIcon?h(RefreshIcon,{spinning:busy==='读取'}):'↻'),
        h('button',{type:'button',ref:addButton,className:'world-vscode-sidebar-act','aria-label':'添加包','aria-expanded':!!adding,
          title:adding?'收起安装来源':'添加包',onClick:toggleAdd},AddIcon?h(AddIcon):'＋'))),
    h('div',{id:panelId,hidden:!expanded},expanded && h(React.Fragment,null,
      adding && h('form',{className:'world-pkg-form',onSubmit:e=>{e.preventDefault();if(adding==='create')void edit('draft-create',{library:draftName.trim()});else void mutate('install',input.trim())},
        onKeyDown:e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();setAdding(false);addButton.current?.focus()}}},
        h('div',{className:'world-pkg-draft-actions'},[['install','安装已有包'],['create','新建空 PBL']].map(([mode,label])=>h('button',{type:'button',key:mode,'aria-pressed':adding===mode,onClick:()=>setAdding(mode)},label))),
        h('div',{className:'world-pkg-line'},h('input',{ref:source,'aria-label':adding==='create'?'新库名':'安装来源',className:'world-vscode-picker-input',value:adding==='create'?draftName:input,spellCheck:false,maxLength:adding==='create'?44:2048,
          onChange:e=>(adding==='create'?setDraftName:setInput)(e.target.value),placeholder:adding==='create'?'库名，如 my_controls':'包名、仓库 URL 或本地路径'}),
          h('button',{type:'submit',disabled:!!busy||!data||!version||!(adding==='create'?draftName:input).trim()},adding==='create'?'创建空库':'安装')),
        h('small',null,`PB ${version?(version/10).toFixed(1):'?'} · ${adding==='create'?'保存在当前工作空间，暂不安装。':shared}`)),
      busy && h('div',{className:'world-vscode-tree-note',role:'status'},`正在${busy}…`),
      !busy && data && !rows.length && h('div',{className:'world-vscode-tree-note'},'尚未安装包。'),
      !!rows.length && h('div',{className:'world-pkg-list',key:activePage},rows.slice(activePage*PAGE,(activePage+1)*PAGE).map(row=>{
        if(row.draft){const id='draft:'+row.name, open=selected===id
          return h(React.Fragment,{key:id},h('button',{type:'button',className:`world-vscode-root-entry world-pkg-row${open?' is-current':''}`,'aria-label':`草稿库 ${row.name}`,'aria-expanded':open,onClick:()=>select(open?null:id)},
            h('span',{className:'world-vscode-root-icon is-pbt','aria-hidden':true},FolderIcon?h(FolderIcon,{open}):'▣'),
            h('span',{className:'world-vscode-file-name'},row.name),h('span',{className:'world-vscode-root-note'},'本地草稿')),
            open && h(DraftDetail,{rpc,sessionId,root,version,library:row.name,disabled:!!busy,onOpenObject,FileIcon,
              add:fields=>edit('draft-add',fields),install:stamp=>mutate('draft-install',row.name,stamp)}))
        }
        const open=selected===row.name, meta=[row.tag,row.pbVersion && `PB ${(Number(row.pbVersion)/10).toFixed(1)}`].filter(Boolean).join(' · ')
        return h(React.Fragment,{key:row.name},
          h('button',{type:'button',className:`world-vscode-root-entry world-pkg-row${open?' is-current':''}`,'aria-label':row.name,'aria-expanded':open,
            title:[row.name,meta].filter(Boolean).join(' · '),onClick:()=>select(open?null:row.name)},
            h('span',{className:'world-vscode-root-icon is-pbt','aria-hidden':true},FolderIcon?h(FolderIcon,{open}):'▣'),
            h('span',{className:'world-vscode-file-name'},row.name), h('span',{className:'world-vscode-root-note'},meta)),
          open && h('div',{className:'world-pkg-detail'},
            h('div',{className:'world-pkg-line'},h('span',null,row.dependencies.length?`依赖：${row.dependencies.join('、')}`:'无直接依赖'),
              h('button',{type:'button',disabled:!!busy || !version,'aria-label':`卸载 ${row.name}`,onClick:()=>void mutate('uninstall',row.name)},'卸载')),
            h('small',null,shared)))
      })),
      rows.length>PAGE && h('div',{className:'world-pkg-pages'},
        h('button',{type:'button',className:'world-vscode-sidebar-act','aria-label':'上一页',title:'上一页',disabled:!activePage,onClick:()=>{select(null);setPage(activePage-1)}},'‹'),
        h('span',null,`${activePage+1} / ${Math.ceil(rows.length/PAGE)}`),
        h('button',{type:'button',className:'world-vscode-sidebar-act','aria-label':'下一页',title:'下一页',disabled:(activePage+1)*PAGE>=rows.length,onClick:()=>{select(null);setPage(activePage+1)}},'›')),
      result && h('div',{className:`world-pkg-result ${result.error?'world-vscode-error':'world-vscode-file-note'}`,role:result.error?'alert':'status'},result.text,
        result.output && h('details',null,h('summary',null,'命令输出'),h('pre',null,result.output)),
        result.retryMount && h('button',{type:'button',disabled:!!busy,onClick:()=>void retryMount()},'重新读取工程库')))))
})
