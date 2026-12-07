// Run the isolated catalog trial with node --expose-gc. For real DOM measurements,
// run runtime-api-browser.mjs --profile against the built extension.
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {RuntimeApi} from '../world-vscode-pb/runtime-api.js'
import {runtimeApiService} from '../world-vscode-pb/runtime-api-host.js'
import revisions from '../world-vscode-pb/runtime-api/versions.json' with {type:'json'}
const median = values => [...values].sort((a,b)=>a-b)[Math.floor(values.length/2)]

async function indexTrial() {
  assert.ok(global.gc, 'run with --expose-gc')
  const version=250, data=await runtimeApiService().call('catalog',{version,revision:revisions[version]})
  const types=['window','commandbutton','checkbox','datawindow','statictext','editmask','listview','treeview']
  function build() {
    const api=new RuntimeApi(version,data)
    for(const type of types) assert.equal(api.forType(type).defaults.get('visible'),'true')
    return api
  }
  const times=[], bytes=[]
  for(let run=0;run<9;run++) {
    global.gc(); const before=process.memoryUsage().heapUsed, start=performance.now()
    globalThis.measuredApi=build()
    const elapsed=performance.now()-start
    // Anchor the exact extra allocations beyond the already-decoded version catalog across GC.
    global.gc(); const retained=process.memoryUsage().heapUsed-before
    globalThis.measuredApi=null
    if(run>1) { times.push(elapsed); bytes.push(retained) }
  }
  console.log(JSON.stringify({version,propertyTypes:types.length,samples:times.length,
    medianIndexMs:+median(times).toFixed(2),medianRetainedKiB:Math.round(median(bytes)/1024)}))
}
export async function profileProperties(defaults) {
  const metrics=await defaults.evaluate(async group=>{
    // Count live DOM rather than the browser's cumulative allocation counters. Repeated cycles
    // wait for React's toggle handler to mount/unmount the actual rows, not a fixed timeout.
    const summary=group.querySelector('summary'), samples=[]
    const toggle=open=>new Promise((resolve,reject)=>{
      const timeout=setTimeout(()=>{observer.disconnect();reject(Error('property panel did not toggle'))},5000)
      const observer=new MutationObserver(()=>{if(Boolean(group.querySelector('dl'))===open){clearTimeout(timeout);observer.disconnect();resolve()}})
      observer.observe(group,{subtree:true,childList:true});summary.click()
    })
    for(let run=0;run<7;run++) {
      await toggle(false);const start=performance.now();await toggle(true);samples.push(performance.now()-start)
    }
    const controls=Array.from(group.querySelectorAll('select')), before=group.querySelectorAll('option').length
    for(const select of controls) { select.focus({preventScroll:true}); select.blur() }
    const after=group.querySelectorAll('option').length
    return {samples,enumControls:controls.length,beforeOptions:before,afterBlurOptions:after}
  })
  const {samples,...counts}=metrics
  console.log(JSON.stringify({...counts,medianPanelOpenMs:+median(samples).toFixed(2)}))
  return counts
}
if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) await indexTrial()
