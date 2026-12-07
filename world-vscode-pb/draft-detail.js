import React from 'react'
import {painterPath} from './projects.js'
import {draftTemplates} from './draft-templates.js'
const h=React.createElement, PAGE=100

// Read the actual library index only for the expanded draft, never for each list row.
export function DraftDetail({rpc,sessionId,root,version,library,disabled,add,install,onOpenObject,FileIcon}) {
  const [info,setInfo]=React.useState(null), [error,setError]=React.useState(''), [revision,refresh]=React.useReducer(n=>n+1,0)
  const [form,show]=React.useState(false),[object,name]=React.useState(''),[template,choose]=React.useState(draftTemplates[0][0])
  const choices=React.useRef(null), [listOpen,setListOpen]=React.useState(false), [limit,setLimit]=React.useState(PAGE)
  const lifetime=React.useRef(null), checking=React.useRef(false)
  const readInfo=React.useCallback(async signal=>{
    const reply=await rpc.call('/api','world-pb-packages/draft-info',{sessionId,root,library},signal)
    if (!reply?.ok) throw Error(reply?.error?.message||'无法读取草稿库。')
    return reply.value
  },[rpc,sessionId,root,library])
  React.useEffect(()=>{
    const token=new AbortController();lifetime.current=token;setInfo(null);setError('')
    readInfo(token.signal).then(value=>{if (!token.signal.aborted)setInfo(value)}).catch(e=>{if(!token.signal.aborted)setError(e.message)})
    return ()=>token.abort()
  },[readInfo,version,revision])
  const confirmInstall=async()=>{
    // A designer may have saved since this detail row opened. Confirm the current revision;
    // the host still rejects any change made *after* confirmation.
    const signal=lifetime.current?.signal
    if(!signal || signal.aborted || checking.current)return
    checking.current=true
    try {const current=await readInfo(signal);if(!signal.aborted){setInfo(current);await install(current.version)}}
    catch(e){if(!signal.aborted)setError(e.message)} finally {checking.current=false}
  }
  const submit=async event=>{
    event.preventDefault();if(await add({library,object:object.trim(),template})) {name('');show(false);refresh()}
  }
  return h('div',{className:'world-pkg-detail world-pkg-draft'},
    error ? h('div',{role:'alert'},error,' ',h('button',{type:'button',onClick:refresh},'重试'))
      : h('small',{title:info?.path},!info?'正在读取草稿…':info.objects.length?`${info.objects.length} 个对象`:'空库 · 尚无对象'),
    !!info?.objects.length && h('details',{open:listOpen,onToggle:e=>{const open=e.currentTarget.open;setListOpen(open);if(!open)setLimit(PAGE)}},h('summary',null,'库内对象'),
      listOpen && h('div',{className:'world-pkg-template-list'},info.objects.slice(0,limit).map(object=>h('button',{
        key:object,type:'button',className:'world-vscode-root-entry',disabled:!onOpenObject,
        title:`${painterPath(object)?'打开设计视图':'打开源码'}：${object}`,onClick:()=>void onOpenObject(info.path,object),
      },h('span',{className:'world-vscode-root-icon','aria-hidden':true},FileIcon?h(FileIcon):null),
        h('span',{className:'world-vscode-file-name'},object))),
        info.objects.length>limit && h('button',{type:'button',className:'world-vscode-root-entry',onClick:()=>setLimit(n=>n+PAGE)},
          h('span',{className:'world-vscode-root-icon','aria-hidden':true}),`显示更多（${limit} / ${info.objects.length}）`))),
    h('div',{className:'world-pkg-draft-actions'},h('button',{type:'button',disabled:disabled||!info,'aria-expanded':form,onClick:()=>show(!form)},'添加模板对象'),
      h('button',{type:'button',disabled:disabled||!info?.objects.length,onClick:confirmInstall},'安装到当前工程')),
    form && h('form',{onSubmit:submit},
      h('details',{ref:choices},h('summary',null,'模板：',draftTemplates.find(([id])=>id===template)?.[1]),
        h('div',{className:'world-pkg-template-list'},draftTemplates.map(([id,label])=>h('button',{key:id,type:'button',className:'world-vscode-root-entry',
          'aria-pressed':id===template,onClick:()=>{choose(id);choices.current.open=false;choices.current.querySelector('summary').focus()}},label)))),
      h('div',{className:'world-pkg-line'},h('input',{className:'world-vscode-picker-input','aria-label':'对象名',placeholder:'对象名，如 w_demo',value:object,maxLength:40,
        onChange:e=>name(e.target.value)}),h('button',{type:'submit',disabled:disabled||!object.trim()},'编译添加'))))
}
