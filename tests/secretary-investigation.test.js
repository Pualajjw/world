import assert from 'node:assert/strict'
import test from 'node:test'
import { createInvestigationBudget, investigationFocus, investigationPrompt } from '../secretary-investigation.js'

const step = budget => budget.event({type:'step/start',data:{}})
test('investigation budget counts actual model steps, reserves the eighth for a report and denies a ninth', () => {
  const budget = createInvestigationBudget(() => 0)
  for (let n=1; n<=8; n++) {
    assert.equal(budget.admission(), n === 8 ? 'wrap' : 'enter')
    step(budget)
  }
  assert.equal(budget.admission(),'stop')
  assert.match(budget.checkpoint('确认了 A 调用 B','找调用处'), /8 个模型步骤[\s\S]*确认了 A 调用 B/)
  assert.equal(createInvestigationBudget(() => 0).admission(),'enter')
})

test('90 seconds is a step boundary, not an abort timer; tool-only steps retain evidence, not raw payloads', () => {
  let time=5000
  const budget=createInvestigationBudget(() => time)
  step(budget); time+=89999; assert.equal(budget.admission(),'enter'); step(budget)
  time++
  budget.event({type:'tool/call',data:{name:'read',callId:'x',arguments:'{"file_path":"app.pbl/w_main.srw","offset":32}'}})
  budget.event({type:'tool/result',data:{message:{toolCallId:'x',content:[{type:'text',text:'private file contents'}]}}})
  assert.equal(budget.checkpoint('','task'),null,'a naturally finished step does not become a timeout')
  assert.equal(budget.admission(),'stop')
  const report=budget.checkpoint('','task')
  assert.match(report,/90 秒/); assert.match(report,/尚无可引用的结论/); assert.match(report,/w_main.srw.*32.*已返回/)
  assert.doesNotMatch(report,/private/)
})

test('only the dispatching taskbar editor supplies location data to an investigation', () => {
  const source={kind:'user',rpcId:'world-taskbar-project-one'}
  const ref={windows:[{id:'vscode:one'}],active:'vscode:one',activeObject:'w_main',openObjects:['other'],view:{
    path:'app.pbl/w_main.srw',label:'cb_ok.clicked',line:17,kind:'选区',text:'edited()',dirty:true,other:'unrelated'}}
  const msg=()=>({source,content:[{type:'text',text:'查这里'},{type:'text',text:'【任务栏只读引用】\n'+JSON.stringify(ref)}]})
  const focus=investigationFocus(msg())
  assert.deepEqual(focus,{object:'w_main',path:'app.pbl/w_main.srw',eventOrView:'cb_ok.clicked',line:17,dirty:true,excerpt:'edited()'})
  assert.match(investigationPrompt(focus),/cb_ok.clicked/); assert.doesNotMatch(investigationPrompt(focus),/unrelated|other/)
  assert.equal(investigationFocus({...msg(),source:{kind:'world-secretary-report',rpcId:source.rpcId}}),undefined)
  assert.equal(investigationFocus({...msg(),content:[{text:'not a quote'}]}),undefined)
  ref.active='terminal'; assert.equal(investigationFocus(msg()),undefined)
})
