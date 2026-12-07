/** Offline DSH AgentLoop integration. Run with node tests/secretary-runtime.mjs.
 * Test prerequisites (not plugin dependencies): npm install --prefix tmp/secretary-host
 * @deepseek-ai/{dsh-agent-loop-testkit,dsh-fs-sandbox,dsh-sandbox-policy,dsh-tool-fs,dsh-user-approval,dsh-sandbox-local,dsh-subprocess-local,dsh-ptc-runtime-node,dsh-workspace,dsh-storage-json,dsh-session-persistence-jsonl,dsh-tool-fs-search}@0.2.2-rc.3
 * Optional WORLD_SECRETARY_PBNPM points at the installed plugin; only a disposable sample PBL is written. */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, realpath, mkdir, rm } from 'node:fs/promises'
import { createRequire, registerHooks } from 'node:module'
import { setTimeout as delay } from 'node:timers/promises'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
const world = process.env.WORLD_SECRETARY_TEST_PLUGIN || join(import.meta.dirname, '..')
const {registerSecretary, SECRETARY, lastTaskbarProject} = await import(pathToFileURL(join(world,'secretary.js')))
const {createHerMessage} = await import(pathToFileURL(join(world,'her-message.js')))
const {createAppToolRouter} = await import(pathToFileURL(join(world,'app-tool-router.js')))
const root = process.env.WORLD_SECRETARY_TEST_MODULES || join(import.meta.dirname,'../tmp/secretary-host/node_modules/@deepseek-ai')
const lib = name => import(pathToFileURL(join(root,name,'lib/index.js')))
const { Context } = await lib('cordis'), ctx = new Context()
const { mountAgentLoopTestDependencies } = await lib('dsh-agent-loop-testkit')
const { createUserMessage, LlmAdapter } = await lib('dsh-llm')
const toolCallResponse = (id,name,args) => ({type:'tool-call',id,name,arguments:JSON.stringify(args)})
const textResponse = text => ({type:'text',text})
class MockAdapter extends LlmAdapter {
  constructor() { super(); this.parent = []; this.child = [] }
  async resolveModel(provider,id) { return {provider,id,name:id} }
  async *stream({signal,sessionId}) {
    const step = (sessionId === id ? this.parent : this.child).shift(); assert.ok(step, 'unexpected model call: '+sessionId)
    const b = typeof step === 'function' ? await step(signal) : step
    yield {type:'block-start',index:0,blockType:b.type}
    yield b.type === 'text' ? {type:'text-delta',index:0,text:b.text} : {type:'tool-call-delta',index:0,id:b.id,name:b.name,argumentsDelta:b.arguments}
    yield {type:'block-end',index:0,block:b}
    yield {type:'usage',usage:{inputTokens:10,outputTokens:5}}
    yield {type:'finish',reason:{kind:b.type === 'text' ? 'stop' : 'tool-calls'}}
  }
}
const base = await realpath(await mkdtemp(join(tmpdir(), 'world-secretary-'))), dir = join(base,'parent'), id = 'secretary-test-parent'
let project = join(base, 'demo.workspace'), path = 'proof.txt', content = 'proof', virtual = false
const brain = {peek:()=>({sessionId:id,profile:{}}), get:async()=>brain.peek()}, events=[], receipts=[]
const wait = async (condition, label) => {const start=Date.now(); while(!condition()) { assert.ok(Date.now()-start<30000,label); await delay(15) }}
try {
  const ptc = process.argv.includes('--ptc'); await mkdir(dir)
  await mountAgentLoopTestDependencies(ctx, ptc ? {tools:{mode:'ptc'}} : {})
  await ctx.plugin((await lib('dsh-subprocess-local')).default)
  await ctx.plugin(await lib('dsh-session-persistence-jsonl'), {root:join(base,'sessions')})
  await ctx.plugin((await lib('dsh-storage')).default); await ctx.plugin(await lib('dsh-storage-json'),{root:join(base,'storage')})
  await ctx.plugin(await lib('dsh-storage-domain'),{backend:'json'}); await ctx.plugin((await lib('dsh-workspace')).default)
  if (ptc) {
    await ctx.plugin((await lib('dsh-sandbox-local')).default,{})
    await ctx.plugin((await lib('dsh-ptc-runtime-node')).NodePtcRuntime,{executionMode:'per-call'})
  }
  const call = (id,name,args) => ptc ? toolCallResponse(id,'run_code',{description:id,code:`return await tools.${name}(${JSON.stringify(args)});`}) : toolCallResponse(id,name,args)
  await ctx.plugin((await lib('dsh-sandbox-policy')).default, {mode:'workspace-write',workspaceRoot:dir})
  await ctx.plugin((await lib('dsh-fs-sandbox')).default, {cwd:dir}); await ctx.plugin((await lib('dsh-working-directory')).default); await ctx.plugin(await lib('dsh-tool-fs'),{readImage:false})
  await ctx.plugin((await lib('dsh-user-approval')).default)
  await ctx.plugin((await lib('dsh-agent-loop')).default)
  if (process.env.WORLD_SECRETARY_PBNPM) {
    // Load the installed provider and create a disposable, physically separate PB library.
    const plugin = process.env.WORLD_SECRETARY_PBNPM, binary = join(plugin,'bin/pbnpm.exe')
    const require = createRequire(join(dirname(root),'fixture.cjs'))
    const hooks = registerHooks({resolve(spec,context,next){return context.parentURL === pathToFileURL(join(plugin,'index.js')).href && spec.startsWith('@deepseek-ai/') ? {url:pathToFileURL(require.resolve(spec)).href,shortCircuit:true} : next(spec,context)}})
    let mod; try {mod = await import(pathToFileURL(join(plugin,'index.js')))} finally {hooks.deregister()}
    const {createNativeProject} = await import('../../pbnpm/tests/native-fixture.js')
    const conf = {...mod.Config({projectsFile:join(base,'projects.json'),compileWorkDir:join(base,'compile'),testWorkDir:join(base,'tests')}),pbnpmPath:binary}
    const {application}=await createNativeProject(conf,base); const routes=new Map()
    ctx.provide('connection',{fetch:{register(r){routes.set(r.path,r);return ()=>routes.delete(r.path)}}})
    await ctx.plugin(mod,conf)
    const method='pbnpm-project/open', result=await (await routes.get('/api/'+method).fetch(new Request('http://localhost/api/'+method,{method:'POST',body:JSON.stringify({type:'client-request',rpcId:'test',method,payload:{path:join(base,'demo.pbt')}})}))).json()
    assert.equal(result.result.ok,true,JSON.stringify(result));project=result.result.value.path; path='demo.pbl/'+application
    const original = await ctx.fs.readText(await ctx.fs.resolve(join(project,path)))
    content=original.replace('message=create message','// secretary virtual writeback\r\nmessage=create message');assert.notEqual(content,original); virtual=true
  } else await mkdir(project)
  ctx.on('session/event',(session,event)=>events.push({id:session.id,...event}))
  const user = (text,rpcId) => createUserMessage({source:{kind:'user',...rpcId?{rpcId}:{}},content:[{type:'text',text}]})
  const taskbar=createHerMessage({brain,bridge:{request:assert.fail},controller:{prompt:async r=>parent.followup(createUserMessage({source:{kind:'user',rpcId:r.requestId},content:r.content}))}})
  const {scopeParentOf}=await lib('dsh-scope')
  const canDelegate=registerSecretary(ctx,brain,createUserMessage,scopeParentOf,taskbar.workspaceFor)
  const router=createAppToolRouter({brain,parentOf:scopeParentOf,tools:ctx.tools,agents:ctx.agents,canDelegate,bridge:{subscribe:()=>()=>{},request:async p=>receipts.push(p)}})
  ctx.effect(()=>()=>router.dispose());ctx.on('agent/created',({agent})=>router.syncMask(agent));ctx.on('tools/pre-execute',router.prepare,{prepend:true});ctx.tools.guard(router.guard);ctx.on('tools/execute',router.dispatch);ctx.on('tools/result',router.result)
  const adapter=new MockAdapter();ctx.llm.registerAdapter(['mock'],adapter)
  const parent=await ctx.agentLoop.create(id,{provider:'mock',model:'mock'},{cwd:dir});parent.session.append('sandbox/mode',{mode:'danger-full-access'})
  const group=await ctx.workspaceRegistry.create(project); const next=async text=>{parent.steer(user(text));await parent.whenIdle()}
  const task=(m,t,sessionId)=>call('dispatch-'+m,SECRETARY,{mode:m,...t?{task:t}:{},...sessionId?{sessionId}:{}})
  const result=(who,from=0)=>events.slice(from).filter(e=>e.id===who&&e.type==='tool/result').map(e=>e.data.message)
  const reports=()=>events.filter(e=>e.id===id&&e.type==='user/message'&&e.data.source.kind==='world-secretary-report')
  // First select the editor. Dispatch from an ordinary follow-up, not the quoted turn.
  adapter.parent.push(textResponse('Project selected.'))
  const context={desktopId:'one',key:'1'.repeat(32),active:'vscode:one',windows:[{id:'vscode:one',name:'project'}],view:{folder:project}}
  await taskbar.call('insert',{text:'Work here',context});await parent.whenIdle()
  assert.equal(lastTaskbarProject(parent.session), project, 'restore the last taskbar project on host reload')
  const gate=Promise.withResolvers(), entered=Promise.withResolvers(); adapter.child.push(async()=>{entered.resolve();await gate.promise;return call('write','write',{file_path:path,content})},textResponse('Wrote the project proof.'))
  if (ptc) adapter.parent.push(toolCallResponse('bad-options','run_code',{description:'Invalid dispatch',code:'return await tools.world_secretary({"mode":"develop","task":"Do it"});', sandbox_permissions:'danger-full-access',justification:'not needed'}))
  adapter.parent.push(task('develop','Use the virtual workspace.'),textResponse('Dispatched.'))
  await next('Ask the secretary to do it.');await entered.promise
  if (ptc) assert.match(result(id)[0].content[0].text,/省略 sandbox_permissions 和 justification/)
  const [childId]=group.sessionIds;assert.ok(childId);assert.equal(ctx.agents.get(childId).session.header.cwd,project);assert.equal(ctx.workingDirectory.get(parent.session),dir)
  assert.ok(result(id).some(m=>!m.isError&&m.content[0].text.includes(childId)));assert.equal(reports().length,0)
  adapter.parent.push(task('steer','Also verify the result.',childId),textResponse('Instruction sent.'))
  await next('Add an instruction while the worker is busy.');assert.ok(result(id).at(-1).content[0].text.includes('已追加指令'))
  adapter.parent.push(textResponse('Reported.'));gate.resolve();await wait(()=>reports().length===1,'worker report');await parent.whenIdle()
  assert.equal(reports()[0].data.source.taskbarRequestId,undefined,'an ordinary follow-up inherits the project, not the previous taskbar ticket');
  assert.match(reports()[0].data.content[0].text,/Wrote the project proof/);assert.ok(events.some(e=>e.id===childId&&e.type==='user/message'&&e.data.content[0].text==='Also verify the result.'))
  assert.equal(result(childId)[0].isError,false,JSON.stringify(result(childId)[0]));assert.equal(canDelegate(parent),false)
  if (virtual) {const actual=await ctx.fs.readText(await ctx.fs.resolve(join(base,path)));assert.match(actual,/secretary virtual writeback/)}
  else assert.equal(await readFile(join(project,path),'utf8'),content)
  assert.ok(events.some(e=>e.id===childId&&e.type==='sandbox/mode'&&e.data.mode==='danger-full-access'))
  adapter.parent.push(task('status'),textResponse('Empty.'));await next('List workers');assert.match(result(id).at(-1).content[0].text,/没有运行中的秘书任务/)
  // A restricted parent cannot promote the sticky external project into a writable root.
  parent.session.append('sandbox/mode',{mode:'workspace-write'})
  adapter.parent.push(task('develop','Should not start.'),textResponse('Denied.'));await next('Develop outside the parent root.')
  assert.match(result(id).at(-1).content[0].text,/不在当前会话允许写入/);assert.equal(group.sessionIds.length,1)
  const started=Promise.withResolvers();adapter.child.push(signal=>new Promise(resolve=>{started.resolve();signal.addEventListener('abort',()=>resolve(textResponse('Stopped.')),{once:true})}))
  adapter.parent.push(task('investigate','Slow investigation.'),textResponse('Started.'));const dispatchTicket=await taskbar.call('insert',{text:'Investigate.',context});await parent.whenIdle();await started.promise
  const slow=group.sessionIds.find(key=>key!==childId);assert.ok(slow);assert.ok(events.some(e=>e.id===slow&&e.type==='sandbox/mode'&&e.data.mode==='read-only'))
  adapter.parent.push(task('cancel',null,slow),textResponse('Cancellation sent.'),textResponse('Acknowledged.'));await next('Cancel it.');await wait(()=>reports().length===2,'cancel report');await parent.whenIdle();assert.match(reports()[1].data.content[0].text,/已停止/);assert.equal(reports()[1].data.source.taskbarRequestId,dispatchTicket.requestId,'a later ordinary turn cannot steal the report')
  const from=events.length;adapter.parent.push(task('develop','Timer must not dispatch.'),textResponse('Denied.'));parent.followup(user('Wake.','world-workbench-timer'));await parent.whenIdle();assert.ok(result(id,from)[0].isError);assert.deepEqual(receipts,[])
  assert.equal(events.some(e=>e.type==='approval/asked'),false);assert.equal(group.sessionIds.length,2);assert.equal(ctx.agents.get(childId),undefined)
  // A tool-only investigator ignores the final-step prompt. The actual DSH admission hook must
  // stop it before model call nine, close the child, and deliver a partial (not failed) ticket.
  const reads = n => Array.from({length:n},(_,i)=>call('probe-'+i,'read',{file_path:path,offset:1,limit:1}))
  adapter.child.push(...reads(8)); adapter.parent.push(task('investigate','Trace this object.'),textResponse('Started.'),textResponse('Partial received.'))
  const bounded=await taskbar.call('insert',{text:'Trace this object.',context:{...context,activeObject:'w_main',openObjects:['w_main'],
    view:{...context.view,path:'demo.pbl/w_main.srw',label:'clicked'}}})
  await wait(()=>reports().length===3,'budget checkpoint');await parent.whenIdle()
  const checkpoint=reports()[2].data, probeId=events.find(e=>e.type==='session/title' && e.data.title==='执行秘书 · Trace this object.')?.id
  assert.equal(checkpoint.source.taskbarRequestId,bounded.requestId);assert.match(checkpoint.content[0].text,/阶段回报.*8 个模型步骤/)
  assert.equal(events.filter(e=>e.id===probeId && e.type==='step/start').length,8)
  assert.equal(events.filter(e=>e.id===probeId && e.type==='turn/end').at(-1).data.reason.kind,'blocked')
  assert.ok(events.some(e=>e.id===probeId && e.type==='user/message' && e.data.content[0].text.includes('demo.pbl/w_main.srw')))
  // A user-requested follow-up gets its own allowance. A development job can exceed eight steps.
  adapter.child.push(textResponse('Found the definition.')); adapter.parent.push(task('investigate','Continue from the previous evidence.'),textResponse('Reopened.'),textResponse('Done.'))
  await next('Continue investigating.');await wait(()=>reports().length===4,'continued report');await parent.whenIdle()
  assert.match(reports()[3].data.content[0].text,/Found the definition/)
  parent.session.append('sandbox/mode',{mode:'danger-full-access'})
  adapter.child.push(...reads(8),textResponse('Development verified.'));adapter.parent.push(task('develop','Verify the implementation.'),textResponse('Started.'),textResponse('Verified.'))
  await next('Verify the development task.');await wait(()=>reports().length===5,'unbounded development report');await parent.whenIdle()
  assert.match(reports()[4].data.content[0].text,/Development verified/)
  console.log('PASS: workspace membership, nonblocking dispatch, user steer, completion, cancel, timer denial'+(virtual?', native DSH write compiled into physical sample PBL':''))
} finally {await ctx.fiber.dispose(); if(dirname(base)===await realpath(tmpdir()))await rm(base,{recursive:true,force:true})}
