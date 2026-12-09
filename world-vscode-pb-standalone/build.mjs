import {readFile,writeFile} from 'node:fs/promises'
import {Resvg} from '@resvg/resvg-js'
import pngToIco from 'png-to-ico'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const require = createRequire(import.meta.url)
await build({
  absWorkingDir: import.meta.dirname, entryPoints: ['renderer.jsx'], outfile: 'dist/editor.js',
  bundle: true, platform: 'browser', target: 'es2022', minify: true,
  define: { 'process.env.NODE_ENV': '"production"' }, loader: { '.css': 'text' },
  // Resolve shared libraries once, even when World has its own development install.
  plugins: [{ name: 'shared-dependencies', setup(build) {
    build.onResolve({ filter: /^(?:react(?:-dom)?(?:\/.*)?|@codemirror\/[^/]+|diff|markdown-it)$/ },
      ({path}) => ({ path: require.resolve(path, { paths: [join(import.meta.dirname, 'node_modules')] }) }))
  } }], nodePaths: [join(import.meta.dirname, 'node_modules')],
})

// Bundle the original host with one storage-layout adapter. Asset lookups still address the PB plugin, not dist/.
await build({absWorkingDir:import.meta.dirname,entryPoints:['../world-vscode-pb/host-src.js'], outfile:'dist/pb-host.mjs',
  bundle:true,platform:'node',format:'esm',target:'node24',minify:true,nodePaths:[join(import.meta.dirname,'node_modules')],
  banner:{js:`import {fileURLToPath as toPath} from 'node:url'; const pbModule=new URL('../../world-vscode-pb/index.js',import.meta.url).href, pbDir=toPath(new URL('.',pbModule));`},
  define:{'import.meta.dirname':'pbDir','import.meta.url':'pbModule'},
  plugins:[{name:'standalone-python',setup(b){b.onResolve({filter:/^\.\/pb-actions\.js$/},()=>({path:join(import.meta.dirname,'pb-actions-adapter.mjs')}))}}],
})
const vscode = new URL('../../../../vscode-pypower/',import.meta.url)
const manifest = JSON.parse(await readFile(new URL('package.json',vscode),'utf8'))
const icon = manifest.contributes.viewsContainers.activitybar.find(view=>view.icon?.endsWith('pypower.svg')).icon
const svg = await readFile(new URL(icon,vscode),'utf8')
const images = [16,24,32,48,64,128,256].map(value=>Buffer.from(new Resvg(svg,{fitTo:{mode:'width',value}}).render().asPng()))
await writeFile(new URL('dist/app.ico',import.meta.url),await pngToIco(images))
