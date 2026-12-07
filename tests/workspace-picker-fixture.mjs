/** Mount the actual DSH browser and shared PB footer in the World window; only host I/O is simulated. */
import { createRequire } from 'node:module'
import { dirname, join, relative } from 'node:path'
import { execFileSync } from 'node:child_process'

export async function mountWorkspacePickerFixture(page, { rc5 = false } = {}) {
  const host = process.env.WORLD_DSH_SOURCE || 'E:/deepseek-harness', world = join(import.meta.dirname, '..')
  const require = createRequire(join(world, '../workflow-studio/package.json'))
  const { build } = require('esbuild')
  const bundle = await build({ absWorkingDir: world, bundle: true, platform: 'browser', format: 'iife', target: 'es2022', jsx: 'automatic',
    write: false, outdir:'tmp/workspace-picker-fixture', tsconfig: join(host, 'tsconfig.base.json'),
    loader: { '.css':'local-css', '.woff2':'dataurl', '.woff':'dataurl', '.ttf':'dataurl' }, nodePaths:[join(world,'../workflow-studio/node_modules')],
    alias: { 'rc5-native':join(host,'packages/client/ui-directory-picker-native/src/client/index.ts'), 'dsh-picker':join(host,'packages/client/ui-directory-picker-browse/src/client/index.ts'),
      '@deepseek-ai/dsh-client-ui-primitives':join(host,'packages/client/ui-primitives/src/index.ts') },
    plugins: [{name:'world-react',setup(b) {
      if (rc5) b.onLoad({filter:/[\\/]ui-directory-picker-(?:browse|native)[\\/]src[\\/]client[\\/]/}, ({path}) => ({
        contents:execFileSync('git',['-C',host,'show',`dsh-v0.2.2-rc.5:${relative(host,path).replaceAll('\\','/')}`], {encoding:'utf8'}),
        resolveDir:dirname(path), loader:path.endsWith('.css')?'local-css':path.endsWith('.tsx')?'tsx':'ts',
      }))
      b.onResolve({filter:/^(react|react-dom)$/}, args=>({path:args.path,namespace:'shared'}))
      b.onLoad({filter:/.*/,namespace:'shared'}, args=>({contents:`module.exports=window.__worldTesting.${args.path==='react'?'React':'ReactDOM'}`}))
    }}],
    stdin:{ resolveDir:world, contents:rc5 ? `
      import { apply } from 'dsh-picker'; import { apply as installNative } from 'rc5-native';
      const path='/workspace/src', dictionaries={};
      const scope={effect:fn=>fn(), remoteAccess:{whenAccess:(_op,fn)=>fn()}, locale:{register(ns,lang,dict){if(lang==='zh')dictionaries[ns]=dict;return ()=>{}},bind:ns=>key=>dictionaries[ns][key]},
        uiWorkspace:{pickDirectory:()=>window.__rc5ChooseDir(),listDirectory:async()=>({path,home:path,entries:[],crumbs:[{name:'src',path,hidden:false}],truncated:false})},
        slots:{inject:(_,fn)=>{const value=fn(); if(value?.next) [...value]}, register:({name,inject},component)=>{
          if(name==='workspace.picker.directoryFlow') window.__worldTesting.setDirectoryEntry({component,inject}); return ()=>{};
        }} }; apply(scope); window.__installRc5Native=()=>installNative(scope);
    ` : `
      import React from 'react'; import { apply } from 'dsh-picker'; import { installProjectPicker } from '../pbnpm/project-client.js';
      const h=React.createElement, dictionaries={}, factories=new Map(), actions=new Map(), path='/workspace/src';
      const labels={pbAction:'PB 工程…',openWorkspace:'打开 PB 工程',cancel:'取消',projectKind:'工程类型',pbtProject:'PBL / PBT',pbdProject:'PBD / EXE',choosePbt:'选择工程文件',openPbt:'打开 PBT'};
      const t=key=>labels[key]||key, scope={effect:fn=>fn(),inject:(_,fn)=>fn(scope),locale:{register(ns,lang,dict){if(lang==='zh')dictionaries[ns]=dict;return ()=>{}},bind:ns=>key=>dictionaries[ns]?.[key]||key},
        uiWorkspace:{listDirectory:async()=>({path,home:path,entries:[],crumbs:[{name:'src',path,hidden:false}],truncated:false})},
        slots:{inject:(_,fn)=>fn(),registerFactory:(opt,body)=>factories.set(opt.name,{opt,body}),register:(opt,body)=>actions.set(opt.name,body)},
        connection:{rpc:{async call(_,method,payload){const [plugin,op]=method.split('/');
          if(op==='files')return {ok:true,value:{paths:[path+'/Sales.PBT',...(plugin==='pbnpm-pbd-project'?[path+'/Sales.EXE']:[])],truncated:false}};
          if(op==='list')return {ok:true,value:[]};return window.__worldPbdCall(op,payload)}}}};
      apply(scope);const profiles=[{prefix:'pbnpm'},{prefix:'pbnpm-pbd',pcodeEnabled:true}];
      installProjectPicker(scope,t,{providers:{subscribe:()=>()=>{},getSnapshot:()=>profiles},translate:()=>t});
      window.__hasDirectoryFactory=factories.has('workspace.directory.browser');
      window.__workspaceFactory=(name,props)=>{const {opt,body}=factories.get(name);return h(body,{...opt.inject(),...props,renderSlot:(slot,owner)=>h(actions.get(slot),owner)})};
    `} })
  for (const out of bundle.outputFiles) if (out.path.endsWith('.css')) await page.addStyleTag({content:out.text}); else await page.addScriptTag({content:out.text})
  return !rc5 && page.evaluate(() => window.__hasDirectoryFactory)
}
