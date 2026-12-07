import assert from 'node:assert/strict'
import test from 'node:test'
import { realpath } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { createAppToolRouter } from '../app-tool-router.js'
import { SECRETARY, lastTaskbarProject, secretaryDirectory, secretaryEnvelope, updateSecretaryReport } from '../secretary.js'

const code = 'return await tools.world_secretary({"mode":"investigate","task":"Look up the caller."});'
test('only a literal secretary call, without wider sandbox options, qualifies for no-handoff PTC', () => {
  assert.equal(secretaryEnvelope({code,description:'查调用',timeoutMs:30000}),true)
  for (const args of [{code:code + '\nreturn 1'}, {code:'return 1; ' + code}, {code:code.replace('"investigate"','pickMode()')},
    {code:code.replace('"task"','"cwd":"/other","task"')}, {code:code.replace('investigate','any')}, {code:code.replace('Look up the caller.','')},
    {code,sandboxMode:'danger-full-access'}, {code,justification:'Please approve'}]) assert.equal(secretaryEnvelope(args),false)
})

test('only a later nonblank assistant text replaces the secretary report', () => {
  const text = text => ({type:'text',text}), tool = {type:'tool-call'}
  let report = updateSecretaryReport('', [tool]); assert.equal(report, '')
  for (const content of [[text('draft')], [text('  Final'), tool, text('evidence.  ')], [tool], [text(' \n')], []]) {
    report = updateSecretaryReport(report, content)
  }
  assert.equal(report, '  Final\nevidence.  ')
})

test('the secretary ticket neither grants other tools nor survives the user turn',async t=>{
  let user = true
  const agent = { id:'fixed', session:{id:'fixed'}, ctx:{tools:{restrict:()=>()=>{}}} }
  const brain = {get:async()=>brain.peek(),peek:()=>({sessionId:'fixed'})}
  const router = createAppToolRouter({brain, agents:{get:()=>agent}, tools:{definitions:()=>[{name:SECRETARY},{name:'read'}]},
    bridge:{subscribe:()=>()=>{},request:assert.fail}, canDelegate:candidate=>user && candidate===agent})
  t.after(()=>router.dispose())
  const call = (name,args,parent,signal = new AbortController().signal)=>({agent, token:Symbol(), name, arguments:args, parent, signal}), next = async()=>({kind:'allow'})
  const args = { code, description: '派秘书只读定位按钮源码', timeoutMs: 600000 }
  const escalation = { sandbox_permissions: 'danger-full-access', justification: '调查目标工程' }
  for (const extra of [escalation, { sandbox_permissions: 'workspace-write' }, { justification: '调查目标工程' }]) {
    const rejected = call('run_code', { ...args, ...extra })
    const result = await router.prepare(rejected, assert.fail)
    assert.equal(result.kind, 'deny')
    assert.match(result.reason, /省略 sandbox_permissions 和 justification/)
    assert.match(result.reason, /直接重试原任务/)
    assert.equal((await router.prepare(call(SECRETARY, {}, rejected.token), assert.fail)).kind, 'deny')
  }
  const mixed = call('run_code', { ...args, ...escalation, code: code + '\nreturn 1;' })
  assert.doesNotMatch((await router.prepare(mixed, assert.fail)).reason, /重试原任务/)
  const outer = call('run_code',args), child = call(SECRETARY,{},outer.token)
  assert.equal((await router.prepare(outer,next)).kind,'allow'); assert.equal((await router.prepare(child,next)).kind,'allow')
  for (const forbidden of [call('write',{},outer.token),call('read',{}),call('run_code',{code:'return 1'}),call(SECRETARY,{},Symbol())]) {
    assert.equal((await router.prepare(forbidden,next)).kind,'deny'); assert.ok(router.guard(forbidden))
  }
  assert.equal(router.guard(child),undefined); assert.equal((await router.dispatch(child,next)).kind,'allow')
  user = false; assert.ok(router.guard(child)); await assert.rejects(router.dispatch(child,next)); router.result(child,{}); router.result(outer,{})
  user = true; assert.equal((await router.prepare(call(SECRETARY,{},outer.token),next)).kind,'deny')

  // No tools/result: a call abandoned before dispatch, or settled by dispatch itself.
  const controller = new AbortController(), abandoned = call('run_code',{code},undefined,controller.signal)
  await router.prepare(abandoned,next); controller.abort()
  assert.ok(router.guard(abandoned)); assert.equal((await router.prepare(call(SECRETARY,{},abandoned.token),next)).kind,'deny')
  for (const fails of [false, true]) {
    const program = call('run_code',{code}); await router.prepare(program,next)
    const run = router.dispatch(program,async()=>{
      assert.equal((await router.prepare(call(SECRETARY,{},program.token),next)).kind,'allow')
      if (fails) throw new Error('interrupted')
    })
    if (fails) await assert.rejects(run,/interrupted/); else await run
    assert.equal((await router.prepare(call(SECRETARY,{},program.token),next)).kind,'deny')
  }
})

test('a project directory stays within the parent write policy and a missing project never falls back', async () => {
  const root = await realpath(import.meta.dirname), outside = dirname(root)
  const policy = { mode:'workspace-write', workspaceRoot:root }
  assert.equal(await secretaryDirectory(policy, 'develop'), root)
  assert.equal(await secretaryDirectory(policy, 'develop', root), root)
  assert.equal(await secretaryDirectory(policy, 'investigate', outside), outside)
  await assert.rejects(secretaryDirectory(policy, 'develop', outside), /不在当前会话允许写入/)
  await assert.rejects(secretaryDirectory(policy, 'investigate', null), /引用已过期/)
  await assert.rejects(secretaryDirectory(policy, 'investigate', 'relative.workspace'), /绝对路径/)
  await assert.rejects(secretaryDirectory(policy, 'investigate', join(root, 'missing.workspace')), /目录不存在/)
  await assert.rejects(secretaryDirectory(policy, 'investigate', join(root, 'secretary.test.js')), /目录不存在/)
})

test('task routing only restores the last actual taskbar project in this session', () => {
  const id = 'world-taskbar-project-test', text = '【任务栏只读引用】\n' + JSON.stringify({reference:id, active:'vscode:1',windows:[{id:'vscode:1'}],view:{folder:'/project'}})
  const msg = (rpcId, content, kind='user') => ({type:'user/message',data:{source:{kind,rpcId},content:content.map(text=>({type:'text',text}))}})
  const events=[msg(id,['work',text]),msg('ordinary',[text]),msg(id,['ignore',text],'world-secretary-report')]
  const history=()=>({seq:events.length,eventAt:i=>events[i]})
  assert.equal(lastTaskbarProject(history()),'/project')
  assert.equal(lastTaskbarProject({...history(), inheritedEventCount:1}),undefined)
  events.push(msg('world-taskbar-other',['no project'])); assert.equal(lastTaskbarProject(history()),undefined)
  events.push(msg('world-taskbar-project-other',['wrong reference',text])); assert.equal(lastTaskbarProject(history()),null)
})

test('management calls keep exact envelopes and require a target for steering or cancellation', () => {
  const check = args => secretaryEnvelope({code:`return await tools.world_secretary(${JSON.stringify(args)});`})
  for (const args of [{mode:'status'},{mode:'steer',sessionId:'worker',task:'new instruction'},{mode:'cancel',sessionId:'worker'}]) assert.ok(check(args))
  for (const args of [{mode:'steer',task:'missing id'},{mode:'cancel'},{mode:'status',task:'bad'}, {mode:'develop',task:'task',sessionId:'foreign'}]) assert.equal(check(args),false)
})
