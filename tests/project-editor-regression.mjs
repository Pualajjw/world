import assert from 'node:assert/strict'

// Invoked by WORLD_PROJECT_EDITOR_CHECK=1 node tests/pb-project-browser.mjs, in the real painter UI.
export async function checkProjectEditor(page, root) {
  const script = page.locator('[data-srw-view=script]:visible .cm-content')
  await page.evaluate(() => {
    const save = window.__worldSourceSave
    window.__worldSourceSave = payload => payload.sessionId === 'session-1' && payload.pbProjectSave
      ? {ok:false,error:{code:'WORLD_PB_SAVE_OUTSIDE_WORKSPACE',message:'文件在会话可写目录之外'}} : save(payload)
  })
  await script.fill('open(w_changed)'); await script.press('Control+s')
  const confirm = page.getByRole('button',{name:'切换并保存'})
  await confirm.waitFor(); await page.keyboard.press('Escape')
  assert.equal(await script.innerText(),'open(w_changed)'); assert.deepEqual(await page.evaluate(()=>window.__worldTesting.sessionCreates),[])
  await script.press('Control+s'); await confirm.click()
  const writes=()=>page.evaluate(()=>window.__worldTesting.calls.filter(x=>x.method==='world-vscode-source/save').map(x=>x.payload))
  await page.waitForFunction(()=>window.__worldTesting.calls.some(x=>x.method==='world-vscode-source/save' && x.payload.sessionId!=='session-1'))
  const calls=await writes(), last=calls.at(-1)
  assert.equal(last.sessionId,'session-2'); assert.deepEqual({...last,sessionId:'session-1'},calls.at(-2))
  assert.deepEqual(await page.evaluate(()=>window.__worldTesting.sessionCreates),[{id:'session-2',cwd:'E:/pb'}])
  await script.fill('open(w_again)'); await script.press('Control+s')
  await page.waitForFunction(()=>window.__worldTesting.calls.some(x=>x.method==='world-vscode-source/save' && x.payload.version==='v2'))
  assert.equal((await writes()).at(-1).sessionId,'session-2')
  const names=['w_long_first','w_long_second']
  await page.evaluate(({names,root})=>{
    const open=window.__worldSourceOpen, match='needle_at_right', code='ls_text = '+ '"some_text" + '.repeat(90)+'"'+match+'"'
    const files=names.map(name=>({path:'tj.pbl/'+name+'.srw', source:`global type ${name} from window\nend type\nevent open;\n`+Array.from({length:112},(_,i)=>i>=99 && i<=106?code:'// short').join('\n')+'\nend event'}))
    window.__worldSourceOpen=async payload=>{const file=files.find(f=>payload.path===root+'/'+f.path);return file?{ok:true,value:{path:payload.path,source:file.source,version:'v1',encoding:'UTF-8'}}:open(payload)}
    window.__worldContentSearch=async({query})=>({ok:true,value:{query,total:2,fileCount:2,files:files.map(({path})=>({path,matches:[{line:108,column:code.indexOf(match),text:code,ranges:[[code.indexOf(match),code.indexOf(match)+match.length]]}]}))}})
  },{names,root})
  await page.getByRole('button',{name:'搜索',exact:true}).click(); await page.getByRole('textbox',{name:'搜索工作区中的文本'}).fill('needle_at_right')
  for (const [i,name] of [names[0],names[1],names[0]].entries()) {
    await page.locator('.world-vscode-search-file').filter({has:page.locator(`button[title$="/${name}.srw"]`)}).locator('.world-vscode-search-hit').first().click()
    await page.locator('[data-parent-tab].active').filter({hasText:name}).waitFor(); await script.filter({hasText:'needle_at_right'}).waitFor()
    const gutter=page.locator('[data-srw-view=script]:visible .cm-gutters')
    await gutter.locator('.cm-lineNumbers .cm-gutterElement').filter({hasText:/^105$/}).waitFor()
    await page.waitForFunction(()=>[...document.querySelectorAll('[data-srw-view=script] .cm-scroller')].some(s=>s.clientWidth && s.scrollLeft>0))
    await page.evaluate(theme=>document.body.dataset.worldTheme=theme,i%2?'dark':'light')
    const metrics=await gutter.evaluate(g=>{const r=g.getBoundingClientRect(), s=g.closest('.cm-scroller').getBoundingClientRect();return {width:r.width,left:r.left-s.left,scroll:g.parentElement.scrollLeft,bg:getComputedStyle(g).backgroundColor,surface:getComputedStyle(g.closest('.world-vscode-editor')).backgroundColor}})
    assert.equal(metrics.bg,metrics.surface); assert.ok(Math.abs(metrics.left)<1); assert.ok(metrics.scroll>metrics.width)
    const box=await gutter.boundingBox(), row=await gutter.locator('.cm-lineNumbers .cm-gutterElement').filter({hasText:/^105$/}).boundingBox()
    const clip={x:Math.ceil(box.x),y:Math.ceil(row.y),width:Math.floor(box.width)-1,height:Math.floor(row.height)-1}
    const shot=()=>page.screenshot({clip,animations:'disabled'}), visible=await shot()
    await script.evaluate(e=>e.style.visibility='hidden'); assert.ok(visible.equals(await shot()),'text must not bleed through the fixed gutter'); await script.evaluate(e=>e.style.visibility='')
    if (!i) {
      // Verify that the pixels we measured really do reproduce the old transparent-gutter bug.
      await gutter.evaluate(e=>e.style.backgroundColor='transparent'); assert.ok(!visible.equals(await shot()),'negative control: long line visible through the old gutter'); await gutter.evaluate(e=>e.style.backgroundColor='')
    }
    console.log(name,metrics)
  }
  console.log('Project session confirmation, draft retention, second save and multiple deep search hits passed.')
}
