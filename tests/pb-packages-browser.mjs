import { checkDesignTabPath } from './design-tab-path-browser.mjs'
import assert from 'node:assert/strict'
import {join} from 'node:path'

/** Mounted World + PB extension; only project I/O is replaced. */
export async function checkPackages(page,{roots,projects,pbt,exe,opened}) {
  const drafts=new Map(),calls=[],rows=Array.from({length:301},(_,i)=>({name:i===0?'pbidea':`lib-${i}`,pbVersion:'90',tag:'v2',dependencies:i?[]:['core']}))
  await page.exposeBinding('__worldPkgCall',(_,op,payload)=>{
    calls.push({op,...payload}); const p=projects.find(p=>p.root===payload.root);assert.ok(p)
    if(op==='draft-info') return {objects:drafts.get(payload.library),version:'v'+drafts.get(payload.library).length,path:`${p.root}/.world-pbl-drafts/${p.pbVersion}/${payload.library}`.replaceAll('/','\\')}
    if(op==='list') return {drafts:[...drafts.keys()],target:p.pbtPath,pbVersion:p.pbVersion,sharedWith:[p.kind==='pbt'?'tj.exe':'tj.pbt'],packages:rows}
    assert.equal(payload.expectedTarget,p.pbtPath);assert.equal(payload.expectedVersion,p.pbVersion)
    if(op==='draft-create'){const library=payload.library+'.pbl';drafts.set(library,[]);return {library,objects:[]}}
    if(op==='draft-add'){assert.equal(payload.template,'uo_statictext.sru');drafts.get(payload.library).push(payload.object+'.sru');return {library:payload.library}}
    if(op==='draft-install'){assert.equal(payload.draftVersion,'v1');rows.unshift({name:'demo',pbVersion:'90',tag:'local',dependencies:[]});return {success:true,exitCode:0}}
    if(op==='install')rows.unshift({name:payload.value,tag:'master',pbVersion:String(p.pbVersion),dependencies:[]})
    else rows.splice(rows.findIndex(item=>item.name===payload.value),1)
    return {success:true,exitCode:0,output:'完成'}
  })
  const section=page.getByRole('region',{name:'工程包管理'}),entry=section.getByRole('button',{name:'pbnpm 包管理'}),rootTitle=()=>page.locator('.world-vscode-status-root').getAttribute('title')
  await entry.waitFor();const tab=page.locator('.world-vscode-tab.active').first(), originalTab=await tab.textContent()
  assert.equal(await page.evaluate(()=>window.__worldTesting.calls.filter(c=>c.method.startsWith('world-pb-packages/')).length),0)
  assert.ok(await section.evaluate(el=>el.nextElementSibling?.classList.contains('world-vscode-roots')))
  const began=Date.now();await entry.click();const list=section.locator('.world-pkg-list');await list.waitFor();const elapsed=Date.now()-began
  const source=section.getByRole('textbox',{name:'安装来源'}), first=section.getByRole('button',{name:'pbidea',exact:true}),
    pkgRows=section.locator('.world-pkg-row'), reference=roots.locator('.world-vscode-root-entry').first(), add=section.getByRole('button',{name:'添加包'})
  // UI 审查用：各状态各出一张（只在 WORLD_PACKAGE_SHOTS 时写盘，不影响断言）。
  const shotDir=process.env.WORLD_PACKAGE_SHOTS
  const shot=async name=>{
    if(!shotDir) return
    const theme=await page.evaluate(()=>document.body.dataset.worldTheme||'light')
    const box=await section.boundingBox()
    if(box) await page.screenshot({path:join(shotDir,`${name}-${theme}.png`),clip:box})
  }
  assert.equal(await pkgRows.count(),15);assert.equal(await source.count(),0);assert.equal(await section.getByRole('button',{name:/^卸载 /}).count(),0)
  assert.equal(await first.locator('.world-vscode-root-note').textContent(),'v2 · PB 9.0')
  await first.press('Enter');await section.getByText('依赖：core',{exact:true}).waitFor();await section.getByRole('button',{name:'卸载 pbidea'}).waitFor();await shot('pbnpm-detail')
  await first.press('Space');assert.equal(await section.getByRole('button',{name:/^卸载 /}).count(),0)
  await section.getByRole('button',{name:'下一页'}).click();await section.getByText('lib-15',{exact:true}).waitFor();await section.getByRole('button',{name:'上一页'}).click()
  const box=await first.boundingBox(), ref=await reference.boundingBox(), texts=[first,reference].map(el=>el.locator('.world-vscode-file-name').boundingBox()), [pkgText,refText]=await Promise.all(texts)
  assert.equal(box.height,24);assert.equal(box.height,ref.height);assert.equal(pkgText.x,refText.x)
  const style=el=>el.evaluate(node=>['color','backgroundColor','fontSize','paddingLeft'].map(k=>getComputedStyle(node)[k]))
  const capture=async theme=>{
    assert.deepEqual(await style(first),await style(reference))
    const titleStyle=el=>el.evaluate(n=>['fontFamily','fontWeight','fontSize','color','letterSpacing'].map(k=>getComputedStyle(n)[k]))
    assert.deepEqual(await titleStyle(entry),await titleStyle(roots.locator('.world-vscode-roots-head')))
    assert.deepEqual(await style(section.locator('.world-vscode-roots-head')),await style(roots.locator('.world-vscode-roots-head')))
    const out=process.env.WORLD_PACKAGE_SHOTS;if(!out)return
    // Keep both groups in the same crop, with other workspace content undisturbed.
    await roots.evaluate(el=>el.scrollIntoView({block:'end'}));const a=await section.boundingBox(),b=await roots.boundingBox()
    const clip={x:Math.floor(a.x),y:Math.floor(a.y),width:Math.ceil(a.width),height:Math.ceil(b.y+b.height-a.y)}
    await page.screenshot({path:join(out,`pbnpm-location-${theme}.png`),clip})
  }
  // Clear pointer hover from the previous page arrow for a neutral visual comparison.
  await page.mouse.move(2,2);await capture('light');await page.evaluate(()=>document.body.setAttribute('data-ds-dark-theme',''))
  await page.waitForFunction(()=>document.body.dataset.worldTheme==='dark');await capture('dark');await page.evaluate(()=>document.body.removeAttribute('data-ds-dark-theme'))
  await add.click();await source.waitFor();await shot('pbnpm-install');assert.ok(await source.evaluate(el=>el===document.activeElement));await source.press('Escape');assert.equal(await source.count(),0)
  await add.click();await source.fill('pblit');assert.equal(calls.length,1)
  await section.getByRole('button',{name:'安装',exact:true}).click();const confirm=page.locator('[data-world-confirm-card]');await confirm.getByText(/E:\/pb\/tj\.pbt/).waitFor();await confirm.getByRole('button',{name:'取消'}).click();assert.equal(calls.length,1)
  await section.getByRole('button',{name:'安装',exact:true}).click();await confirm.getByRole('button',{name:'确认安装'}).click();await section.getByText('已安装 pblit',{exact:false}).waitFor();await entry.getByText('· 302').waitFor();assert.equal(await source.count(),0)
  assert.deepEqual(calls.map(c=>c.op),['list','install','list']);assert.deepEqual(opened,['E:/pb/tj.pbt']);assert.ok((await rootTitle()).includes(pbt));assert.equal(await tab.textContent(),originalTab)
  await entry.click();await roots.getByRole('button',{name:/tj.exe/}).filter({has:page.locator('.world-vscode-file-name')}).click();await page.waitForFunction(r=>document.querySelector('.world-vscode-status-root')?.title.includes(r),exe)
  await add.click();await source.waitFor();await add.click();assert.equal(await source.count(),0);await section.getByRole('button',{name:'pblit',exact:true}).click();await section.getByRole('button',{name:'卸载 pblit'}).click();await confirm.getByText(/将改写原 EXE/).waitFor();await confirm.getByRole('button',{name:'确认卸载'}).click();await entry.getByText('· 301').waitFor()
  assert.deepEqual(calls.map(c=>c.op),['list','install','list','list','uninstall','list']);assert.equal(opened.at(-1),'E:/pb/tj.exe');assert.ok((await rootTitle()).includes(exe))
  await section.getByRole('button',{name:'刷新',exact:true}).click();await section.getByRole('button',{name:'刷新',disabled:false}).waitFor();assert.equal(calls.length,7)
  const beforeOpen=opened.length
  await add.click();await section.getByRole('button',{name:'新建空 PBL'}).click();await section.getByRole('textbox',{name:'新库名'}).fill('demo')
  await section.getByRole('button',{name:'创建空库'}).click();await section.getByText('空库 · 尚无对象').waitFor();await shot('pbnpm-draft-empty')
  const installDraft=section.getByRole('button',{name:'安装到当前工程'})
  assert.equal(await installDraft.isDisabled(),true);await section.getByRole('button',{name:'添加模板对象'}).click();await section.locator('summary').filter({hasText:'模板：'}).click();await shot('pbnpm-draft-templates')
  await section.getByRole('button',{name:'静态文本',exact:true}).click();await section.getByRole('textbox',{name:'对象名'}).fill('st_demo');await section.getByRole('button',{name:'编译添加'}).click()
  await section.getByText('1 个对象',{exact:true}).waitFor();await section.getByText('库内对象',{exact:true}).click();await section.getByText('st_demo.sru',{exact:true}).waitFor();await shot('pbnpm-draft-objects');assert.equal(opened.length,beforeOpen)
  // Real design view, opened from the draft path even if an installed PBL has the same object name.
  await page.evaluate(()=>{
    const prev=window.__worldSourceOpen
    window.__worldSourceOpen=async payload=>payload.path.endsWith('/demo.pbl/st_demo.sru')?{ok:true,value:{path:payload.path,version:'draft-v1',encoding:'UTF-8',eol:'LF',readOnly:false,
      source:'forward\nglobal type st_demo from statictext\nend type\nend forward\nglobal type st_demo from statictext\ninteger width = 200\ninteger height = 64\nstring text = "Local draft preview"\nend type\nglobal st_demo st_demo\n'}}:prev(payload)
  })
  const objectButton=section.getByRole('button',{name:'st_demo.sru',exact:true}), draftPath=`${exe}/.world-pbl-drafts/${projects.find(p=>p.root===exe).pbVersion}/demo.pbl/st_demo.sru`
  const reads=()=>page.evaluate(path=>window.__worldTesting.calls.filter(c=>c.method==='world-vscode-source/open' && c.payload.path===path).length,draftPath)
  assert.equal(await reads(),0);await objectButton.press('Enter');await page.locator('[data-srw-view=layout]:visible').getByText('Local draft preview',{exact:true}).first().waitFor()
  await checkDesignTabPath(page,page.locator('[data-parent-tab]').filter({has:page.getByText('st_demo.sru · 设计',{exact:true})}),exe,draftPath.slice(exe.length+1))
  await objectButton.click();assert.equal(await reads(),1);assert.equal(opened.length,beforeOpen);assert.ok((await rootTitle()).includes(exe))
  await installDraft.click();await confirm.getByText(/将改写原 EXE/).waitFor();await confirm.getByRole('button',{name:'取消'}).click();assert.equal(calls.some(c=>c.op==='draft-install'),false)
  await installDraft.click();await confirm.getByRole('button',{name:'确认安装'}).click();await section.getByText('已安装 demo.pbl',{exact:true}).waitFor();assert.equal(opened.length,beforeOpen+1);assert.ok((await rootTitle()).includes(exe))
  drafts.set('report.pbl',['d_local.srd'])
  await roots.locator('.world-vscode-root-entry.is-pbt').click();await page.waitForFunction(r=>document.querySelector('.world-vscode-status-root')?.title.includes(r),pbt)
  await entry.click();await section.getByRole('button',{name:'草稿库 report.pbl'}).click();await section.getByText('库内对象',{exact:true}).click()
  await page.evaluate(()=>{const prev=window.__worldSourceOpen;window.__worldSourceOpen=async p=>p.path.endsWith('report.pbl/d_local.srd')?{ok:true,value:{path:p.path,
    source:'release 8;\ndatawindow(units=0)\nheader(height=0)\nsummary(height=0)\nfooter(height=0)\ndetail(height=100)\ntable(column=(type=char(10) name=code dbname="code"))\ntext(band=detail name=t_code text="草稿报表" x=5 y=5 height=50 width=300)',version:'dw-v1',eol:'LF',encoding:'UTF-8',readOnly:false}}:prev(p)})
  await section.getByRole('button',{name:'d_local.srd',exact:true}).click()
  await page.locator('.world-srd-band:visible').getByText('草稿报表',{exact:true}).waitFor()
  assert.ok(await page.evaluate(r=>window.__worldTesting.calls.some(c=>c.method==='world-vscode-source/open' && c.payload.root===r && c.payload.path.startsWith(r+'/.world-pbl-drafts/') && c.payload.path.endsWith('report.pbl/d_local.srd')),pbt))
  console.log('PB draft designers: EXE workspace SRU & PBT workspace DataWindow rendered real Layout; repeated click reused the open SRU, no eager source reads.')
  console.log(`World package UI: both themes match Plugin Locations; package & reference rows ${box.height}/${ref.height}px, text x ${pkgText.x}/${refText.x}. 301 records, 15 rendered, ${elapsed} ms first click-to-list (fixture); 0 initial requests, no request on typing/paging; PBT/EXE confirmation, cancel, tree refresh and tab retention passed.`)
}
