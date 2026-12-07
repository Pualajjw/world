import assert from 'node:assert/strict'
import test from 'node:test'
import { CompletionContext } from '@codemirror/autocomplete'
import { EditorState } from '@codemirror/state'
import { runtimeApiService } from '../world-vscode-pb/runtime-api-host.js'
import versions from '../world-vscode-pb/runtime-api/versions.json' with {type:'json'}
import { RuntimeApi, runtimeLoader } from '../world-vscode-pb/runtime-api.js'
import { createScriptSource } from '../world-vscode-pb/srw-completion.js'
import { parsePainter } from '../world-vscode-pb/srw-model.js'
import { previewCall } from '../world-vscode-pb/navigation.js'
import { callableCache } from '../world-vscode-pb/srw-callables.js'

const host=runtimeApiService()
const catalog=version=>host.call('catalog',{version,revision:versions[version]})
test('all bundled versions have validated catalogs and separate global/member overloads',async()=>{
  for(const version of Object.keys(versions).map(Number)) {
    const data=await catalog(version); assert.ok(data.objects.window && data.enums.alignment.includes('center'))
    assert.ok(data.objects.systemfunctions[2].messagebox.length>1)
    assert.equal(await catalog(version),data)
  }
  await assert.rejects(catalog(225)); await assert.rejects(host.call('catalog',{version:90,revision:'old'}))
})
test('missing source properties use version-specific typed slot defaults, not type names or enum ordinals',async()=>{
  const [old,pb9,newest]=await Promise.all([50,90,250].map(async version=>new RuntimeApi(version,await catalog(version))))
  for (const api of [old,pb9,newest]) {
    const window=api.forType('window'),button=api.forType('commandbutton')
    assert.equal(window.defaults.get('windowtype'),'main!');assert.equal(window.defaults.get('width'),'0')
    assert.equal(window.defaults.get('title'),'""');assert.equal(window.defaults.get('control'),'{}')
    assert.equal(button.defaults.get('visible'),'true');assert.equal(button.defaults.get('cancel'),'false')
    assert.equal(button.propertyOwners.get('visible')[0],'graphicobject')
  }
  assert.equal(old.forType('commandbutton').defaults.get('fontcharset'),'ansi!')
  assert.equal(pb9.forType('commandbutton').defaults.get('fontcharset'),'defaultcharset!')
  assert.equal(pb9.forType('checkbox').defaults.get('borderstyle'),'stylelowered!')
  assert.equal(pb9.forType('window').defaults.get('classdefinition'),null)
  assert.equal(newest.forType('window').defaults.get('sheetlisttext'),'"SheetList"')
  assert.ok(newest.enums.get('windowtype').includes('mdidock!')); assert.ok(!pb9.enums.get('windowtype').includes('mdidock!'))
})
test('a property-only viewer does not parse signatures or enumerate unrelated completion data',()=>{
  let methodReads=0, enumReads=0, typeScans=0
  const signature='public function string classname()', methods={get classname(){methodReads++;return [signature]}}
  const api=new RuntimeApi(90,{objects:{powerobject:['',{},methods],window:['powerobject',{windowtype:'windowtype'},{},{windowtype:'main!'}]},
    enums:{get languageid(){enumReads++;return ['english']},windowtype:['main','popup']},
    types:{map(fn){typeScans++;return ['window'].map(fn)}}})
  const members=api.forType('Window')
  assert.equal(members.defaults.get('windowtype'),'main!');assert.equal(api.forType('WINDOW'),members)
  const labels=api.enumValues('windowtype');assert.deepEqual(labels,['main!','popup!']);assert.equal(api.enumValues('windowtype'),labels)
  assert.equal(api.enumValues('string'),undefined)
  assert.deepEqual([methodReads,enumReads,typeScans],[0,0,0])
  assert.equal([...members.calls.lookup('classname')][0].declaredOn,'powerobject')
  assert.deepEqual(members.options.map(([key])=>key),['classname','windowtype']);assert.equal(members.options,members.options)
  assert.deepEqual([methodReads,enumReads,typeScans],[1,0,0])
  assert.ok(api.types.some(([key])=>key==='english!'));assert.equal(api.types,api.types);assert.equal(api.enums.get('windowtype'),labels)
  assert.deepEqual([methodReads,enumReads,typeScans],[1,1,1])
})
test('persistent cache is versioned, shares concurrent reads, invalidates changed data and retries failures',async()=>{
  let calls=0; const records=new Map(), store=async(k,v)=>v?records.set(k,v):records.get(k)
  const rpc={async call(_,op,p){calls++;return {ok:true,value:await host.call(op,p)}}}
  const load=runtimeLoader(store), [a,b]=await Promise.all([load(90,rpc),load(90,rpc)])
  assert.equal(a,b);assert.equal(calls,1)
  assert.ok(!(await runtimeLoader(store)(90,rpc)).has('httpclient'));assert.equal(calls,1)
  assert.ok((await load(250,rpc)).has('httpclient'));assert.equal(calls,2)
  records.set(90,{revision:'outdated'}); const fresh=runtimeLoader(store)
  await assert.rejects(fresh(90,{call:async()=>({ok:false})}));await fresh(90,rpc);assert.equal(calls,3)
})
test('PBVM metadata reaches actual Script completion and overload hints for globals and typed receivers',async()=>{
  const source='global type n_test from nonvisualobject\nend type\nevent constructor;return\nend event'
  const model=await new Promise(done=>parsePainter(source,'n_test.sru',done))
  const session={path:'n_test.sru',text:source,model,edits:{patches:new Map()}}, owner=model.root
  const symbols=createScriptSource(session,owner.scripts[0]), signal=new AbortController().signal
  async function options(doc) {
    symbols.invalidate(1);const state=EditorState.create({doc})
    return (await symbols.source(new CompletionContext(state,doc.length,true)))?.options.map(o=>o.label) || []
  }
  session.runtimeApi=new RuntimeApi(90,await catalog(90))
  assert.ok((await options('Mess')).includes('MessageBox')); assert.ok((await options('cent')).includes('center!'))
  assert.ok(!(await options('httpcli')).includes('httpclient'))
  session.runtimeApi=new RuntimeApi(250,await catalog(250))
  assert.ok((await options('httpcli')).includes('httpclient')); assert.ok((await options('httpclient h\nh.clearclient')).includes('clearclientcert'))
  const ctx={tabs:[],versions:new Map(),largeHandles:new Map(),callables:callableCache()}
  const global=await previewCall(session,{local:owner.id,bare:true},'messagebox',signal,ctx)
  assert.equal(global.length,16); assert.ok(global.every(m=>m.declaredOn==='systemfunctions' && !m.signature.includes(' library ')))
  const inherited=await previewCall(session,{type:'commandbutton'},'classname',signal,ctx)
  assert.equal(inherited[0].declaredOn,'powerobject');ctx.callables.clear()
})

test('embedded controls share a single ancestor read and inherit visible SRU members across libraries',async()=>{
  const win='global type w_test from window\nend type\ntype cb_a from u_mid within w_test\nstring text = "custom"\nend type\ntype cb_b from u_mid within w_test\nend type'
  const files={u_mid:['/common/u_mid.sru','global type u_mid from u_base\nend type'],
    u_base:['/common/u_base.sru','global type u_base from commandbutton\nstring text = "base"\nend type\ntype variables\nprotected:\ntransaction tx\nprivate:\nstring secret\nend variables\npublic function long of_act (ref string name);return 0\nend function']}
  const reads=[]
  const model=await new Promise(done=>parsePainter(win,'/project/w_test.srw',done,async(name,_signal,ext,from)=>{
    reads.push([name,ext,from]);const [path,source]=files[name];return {path,source}
  }))
  assert.deepEqual(reads,[['u_mid','sru','/project/w_test.srw'],['u_base','sru','/common/u_mid.sru']])
  const a=model.objects.get('cb_a'), b=model.objects.get('cb_b')
  assert.deepEqual(a.ancestors,['u_mid','u_base']);assert.equal(a.nativeBase,'commandbutton')
  assert.deepEqual(a.propertyOrigins.get('text'),['cb_a','u_base']);assert.deepEqual(b.propertyOrigins.get('text'),['u_base'])
  assert.equal(a.props.text,'custom');assert.equal(b.props.text,'base');assert.equal(a.instanceTypes.tx,'transaction');assert.ok(!a.instanceTypes.secret)
  assert.equal(a.inheritedMembers[0].declaredOn,'u_base');assert.deepEqual(a.scripts,[])
})
