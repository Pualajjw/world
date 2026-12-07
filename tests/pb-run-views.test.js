import assert from 'node:assert/strict'
import test from 'node:test'
import { createTabStore } from '../browser-frame.js'
import { createPbRunViews } from '../world-vscode-pb/pb-run-views.js'

const flush = () => new Promise(setImmediate)
function fixture(t, existing = false) {
  t.mock.timers.enable({apis:['setTimeout']})
  const store = createTabStore(), jobs = new Map()
  if (existing) store.addTab({url:'https://example.com/'})
  const url = 'http://vnc.test:6080/?' + new URLSearchParams({token:'fixture'})
  const h = { store, available:true, isOpen:existing, origin:'http://world.test',
    open:()=>{ h.isOpen=true }, close:()=>{ h.isOpen=false }, status:async ({root})=>jobs.get(root) }
  const stops=[]; h.stop=async payload=>{stops.push(payload); jobs.get(payload.root).running=false}
  const views = createPbRunViews(()=>h); t.after(views.clear)
  return { h, jobs, store, views, stops, tick:async(ms=800)=>{ t.mock.timers.tick(ms); await flush() },
    start(id, pbt=false) { jobs.set(id,{running:true,diagnostics:{id,spawned:true}})
      views.start({id,url,root:id,sessionId:'s',waitForWorker:pbt}) } }
}

test('fast exit or failed launch does not open a viewer; PBT waits for the worker', async t => {
  const f=fixture(t); f.start('early'); f.jobs.get('early').running=false; await f.tick(); assert.equal(f.h.isOpen,false)
  f.start('pbt',true); await f.tick(); assert.equal(f.h.isOpen,false)
  f.jobs.get('pbt').diagnostics.temp='system'; await f.tick(); assert.equal(f.h.isOpen,true)
  f.jobs.get('pbt').running=false; await f.tick(); assert.equal(f.h.isOpen,false)
})
test('two runs, a transient polling failure and an old job replaced at the same root never close unrelated tabs', async t=>{
  const f=fixture(t,true), initial=f.store.activeId; f.start('one'); f.start('two'); await f.tick()
  const list=()=>f.store.getSnapshot().tabs.map(t=>t.pbRunId || t.id)
  assert.deepEqual(list(),[initial,'one','two'])
  const status=f.h.status; f.h.status=()=>Promise.reject(Error('offline')); await f.tick()
  assert.deepEqual(list(),[initial,'one','two'])
  f.h.status=status; f.jobs.get('one').diagnostics.id='next'; await f.tick(2400)
  assert.deepEqual(list(),[initial,'two'])
  f.store.update(f.store.activeId,{pbRunId:null,url:'https://example.org/'})
  f.jobs.get('two').running=false; await f.tick(); assert.equal(f.store.getSnapshot().tabs.length,2); assert.ok(f.h.isOpen)
})
test('explicit tab close stops only its run, window close stops remaining owned runs', async t=>{
  const f=fixture(t,true); f.start('one');f.start('two');await f.tick()
  const tab=f.store.getSnapshot().tabs.find(t=>t.pbRunId==='one'); await f.views.closeTab(tab)
  assert.deepEqual(f.stops,[{sessionId:'s',root:'one',id:'one'}]);assert.equal(f.jobs.get('two').running,true)
  await f.views.closeWindow(); assert.equal(f.h.isOpen,false); assert.deepEqual(f.stops.map(p=>p.id),['one','two'])
})
test('lost stop response keeps the view for retry; lifecycle cleanup never stops a run',async t=>{
  const f=fixture(t); f.start('one');await f.tick();const tab=f.store.getSnapshot().tabs[0]; const real=f.h.stop
  f.h.stop=async()=>{throw Error('offline')};let notices=0;f.h.notice=()=>{notices++};await f.views.closeTab(tab)
  assert.equal(notices,1);assert.equal(f.store.activeId,tab.id);assert.ok(f.h.isOpen)
  f.h.stop=real; await f.views.closeTab(tab);assert.equal(f.h.isOpen,false);assert.equal(f.stops.length,1)
  f.start('two');await f.tick();f.views.clear();assert.equal(f.jobs.get('two').running,true);assert.equal(f.stops.length,1)
})

test('last PB tab closes even a pre-existing browser after the stop is confirmed', async t=>{
  const f=fixture(t,true); f.start('one'); await f.tick()
  const tab=f.store.getSnapshot().tabs.find(t=>t.pbRunId)
  let ack; f.h.stop=()=>new Promise(resolve=>{ack=resolve})
  const closing=f.views.closeTab(tab); assert.ok(f.h.isOpen); await f.tick(); assert.ok(f.h.isOpen)
  ack(); await closing; assert.equal(f.h.isOpen,false)
})
test('status can confirm exit before the stop response; manual close still wins exactly once',async t=>{
  const f=fixture(t,true); f.start('one');await f.tick(); const tab=f.store.getSnapshot().tabs.find(t=>t.pbRunId)
  let ack, closes=0; f.h.close=()=>{closes++;f.h.isOpen=false}
  f.h.stop=()=>{f.jobs.get('one').running=false; return new Promise(r=>{ack=r})}
  const closing=f.views.closeTab(tab);await f.tick();assert.equal(closes,1)
  ack();await closing;assert.equal(closes,1)
})
