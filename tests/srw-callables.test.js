import test from 'node:test'
import assert from 'node:assert/strict'
import { Text, EditorState } from '@codemirror/state'
import { CompletionContext } from '@codemirror/autocomplete'
import { commaAnchor, pendingCall } from '../world-vscode-pb/srw-signature-help.js'
import { callArguments, completeCall, CallableIndex, callableCache, rankCalls } from '../world-vscode-pb/srw-callables.js'
import { scanSrw, findMemberDefinition, findPainterMember } from '../world-vscode-pb/srw-model.js'
import { createScriptSource } from '../world-vscode-pb/srw-completion.js'

const kinds = 'uo_json string int uint long ulong longlong double decimal real boolean blob'.split(' ')
const rows = kinds.map(t=>`function boolean Set(readonly string key, readonly ${t} val[]) system library "PbIdea.dll" alias for "Set"`)
rows.push('function boolean Set(readonly string key, any val) library "PbIdea.dll" //json节点',
  'function boolean Set(readonly string key, any val, int SetType) library "PbIdea.dll" //json节点')
const prefix='global type n_options from nonvisualobject\nend type\ntype prototypes\n'
const make = lines => prefix+lines.join('\\\n')+'\nend prototypes'
const signal = new AbortController().signal
function parse(text) { const p=scanSrw(text,'n_options.sru'); let s; do s=p.next(); while (!s.done); return s.value }

test('14 PB overloads: both live and exported catalogs group by name, rank by arity and array type, keep inline comments',async () => {
  const text=make(rows)+'\nforward prototypes\npublic function long Check(long id)\nend prototypes\n// implemented\npublic function long Check(long id);return id\nend function'
  const session={text,model:parse(text),edits:{patches:new Map()}}
  for (const [find,src] of [[findPainterMember,session],[findMemberDefinition,text],[findMemberDefinition,Text.of(text.split('\n'))]]) {
    const index=new CallableIndex(); await find(src,'n_options','',signal,index)
    assert.deepEqual(index.options().map(([key])=>key),['check','set']); assert.equal(index.options()[1][1].detail,'14 个重载')
    const candidates = types=>rankCalls(index.lookup('SeT'),types).map(o=>o.doc)
    assert.deepEqual(candidates(['string','long[]']),[rows[4]])
    assert.deepEqual(candidates(['string','unsignedlong[]']),[rows[5]])
    assert.deepEqual(candidates(['string','any']),rows.slice(0,13))
    assert.deepEqual(candidates([null,null,null]),[rows[13]])
    assert.deepEqual(candidates(null),rows)
    assert.deepEqual([...index.lookup('check')].map(o=>o.doc),['// implemented\npublic function long Check(long id)'])
  }
})

test('argument splitting is non-evaluating and handles nested calls, quoted commas/escapes, arrays, varargs and unfinished calls',()=>{
  assert.deepEqual(callArguments(` (get("a~,b", arr[1,2]), 'k~\'s', &\n x) // ...)`),['get("a~,b", arr[1,2])',"'k~\'s'",'&\n x'])
  assert.equal(callArguments('(a, incomplete('),null); assert.deepEqual(callArguments('()'),[])
  const index=new CallableIndex(); index.add('v','subroutine v(int n, ...)',1,'subroutine')
  assert.equal(rankCalls(index.lookup('v'),['int','string','int']).length,1)
})

test('large receiver: 2,000 declared functions, one cold build and bounded prefix results; no second export on narrowing', async()=>{
  let builds=0
  const text=make([...rows,...Array.from({length:2000},(_,i)=>`function long of_${String(i).padStart(4,'0')}() library "fp.dll"`)])
  const cache=callableCache(), session={text:'global type caller from nonvisualobject\nend type\nevent run;\nend event',edits:{patches:new Map()}}
  session.model=parse(session.text)
  const f=createScriptSource(session,session.model.scripts[0],async(binding,_,request)=>{
    assert.equal(binding.type,'n_options')
    const index=await cache.get('n_options',async shared=>{ builds++; return findMemberDefinition(text,'n_options','',shared,new CallableIndex()) },request)
    return [index.options()]
  })
  const ask = async suffix => {
    const state=EditorState.create({doc:'n_options options\noptions.'+suffix}); f.invalidate(2)
    return (await f.source(new CompletionContext(state,state.doc.length,true)))?.options || []
  }
  assert.equal((await ask('')).length,64); assert.deepEqual((await ask('of_199')).map(o=>o.label),Array.from({length:10},(_,i)=>`of_199${i}`))
  assert.equal((await ask('Se'))[0].detail,'14 个重载'); assert.equal(builds,1)
  cache.clear(); await ask('Se'); assert.equal(builds,2)
})

test('cache coalesces simultaneous prefixes, lets one subscriber cancel, and clears pending builds on refresh',async()=>{
  const c=callableCache(), a=new AbortController(); let reads=0, release
  const build=async signal=>{ reads++; await new Promise(r=>release=r); signal.throwIfAborted(); return new CallableIndex() }
  const p=c.get('target',build,a.signal), other=c.get('target',build)
  a.abort(); await assert.rejects(p,{name:'AbortError'}); release(); await other
  assert.equal(reads,1); await c.get('target',build); assert.equal(reads,1)
  const pending=c.get('another',build); await Promise.resolve(); c.clear(); release(); await assert.rejects(pending,{name:'AbortError'})
})

test('in-progress call: the cursor owns the innermost call; only its outer commas advance the parameter',()=>{
  assert.deepEqual(pendingCall('Set('),{name:'Set',from:0,param:0,args:[]})
  assert.deepEqual(pendingCall('Set("x,y", '),{name:'Set',from:0,param:1,args:['"x,y"','']})
  const inner = 'Read(a[1,2], /* ) */ '
  assert.deepEqual(pendingCall('Set("x", options.'+inner),{name:'Read',from:17,param:1,args:['a[1,2]','/* ) */']})
  assert.equal(pendingCall('Set("a~"(,", (x+y), &\n b').param,2)
  assert.equal(pendingCall('Set(1, '+inner+'2)').name,'Set')
  assert.equal(pendingCall('Set(1, '+inner+'2))'),null)
  assert.equal(pendingCall('Set(1); Other('),null); assert.equal(pendingCall('Set(1\nOther('),null)
})

test('typing arguments treats arity as a minimum; longer overloads and varargs remain available',()=>{
  const group=new CallableIndex()
  for (const row of rows) group.add('Set',row,1,'function')
  const choose=actual=>rankCalls(group.lookup('Set'),actual,true)
  assert.equal(choose([]).length,14); assert.equal(choose(['string',null]).length,14)
  assert.deepEqual(choose(['string','long[]']).map(e=>e.doc),[rows[4]])
  assert.deepEqual(choose(['string',null,null]).map(e=>e.doc),[rows[13]]); assert.deepEqual(choose([null,null,null,null]),[])
  group.add('v','subroutine v(int a, int b, ...)',1,'subroutine')
  group.add('v','subroutine v(int a)',1,'subroutine')
  assert.equal(rankCalls(group.lookup('v'),[],true).length,2)
})

test('a fresh argument comma can recover a dismissed call, without treating other commas as separators',()=>{
  function anchor(s) { const doc=Text.of(s.split('\n')); return commaAnchor(doc,doc.length) }
  for (const text of ['options.set("",','a(); options.set("a,b",','ok(); options.set( &\n "k",','options.set(inner(1,2),']) {
    const pos=text.indexOf('set('); assert.deepEqual(anchor(text),{start:pos,open:pos+3})
  }
  for (const text of ['options.set("a,','options.set(a[1,','options.set(/* ,','options.set(a) // ,','a,','options.set(a); x,','options.set(a\nx,']) assert.equal(anchor(text),null,text)
  assert.deepEqual(anchor('options.set(inner(a,'),{start:8,open:11})
  const prefix='// no scan outside budget\n'.repeat(900)
  assert.deepEqual(anchor(prefix+'options.set("",'),{start:prefix.length+8,open:prefix.length+11})
})

test('Enter uses the selected formal names as call arguments, not type modifiers, dimensions or DLL text',()=>{
  const sig='function boolean Set(readonly string strKey, ref uo_json val[], unsignedinteger SetType) system library "PbIdea.dll" alias for "Set"'
  const fill=(text,signature=sig)=>{
    const at=text.indexOf('|'), tail=text.replace('|',''), edit=completeCall(tail,at,signature)
    if (!edit) return null
    let result=tail
    for (const c of [...edit.changes].reverse()) result=result.slice(0,c.from)+c.insert+result.slice(c.from)
    return result.slice(0,edit.head)+'|'+result.slice(edit.head)
  }
  assert.equal(fill('(|'),'(strKey, val, SetType)|')
  assert.equal(fill('("",|'), '("", val, SetType)|')
  assert.equal(fill('("a,b", |)'), '("a,b", val, SetType)|')
  assert.equal(fill('("k", |, calculate(a[1,2], 3)) + 4'), '("k", val, calculate(a[1,2], 3))| + 4')
  assert.equal(fill('(nested("~,", a[1,2])|)'), '(nested("~,", a[1,2]), val, SetType)|')
  assert.equal(fill('(|) // unchanged','subroutine Done()'), '()| // unchanged')
  assert.equal(fill('(|','subroutine Paths(boolean addSubPath, ...)'), '(addSubPath)|')
  assert.equal(fill('(|', 'function string f(ref string[] Names)'), '(Names)|')
  assert.equal(fill('("unfinished|'),null)
  assert.equal(fill('(|','subroutine Unknown(string)'),null)
  assert.equal(completeCall('(',1,sig,true),null,'never guess a closing boundary outside the bounded probe')
})
