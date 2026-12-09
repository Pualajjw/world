// Resolve imports from World and the optional sidecar against this application's pinned APIs,
// not a developer's node_modules in the add-on. Keep the add-on's URL for its Python bridge.
import {registerHooks} from 'node:module'
import {realpathSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {sep} from 'node:path'
let sidecar = ''
try { sidecar = pathToFileURL(realpathSync(process.env.WORLD_VSCODE_PBD_DIR)+sep).href } catch {}
const plugins = new URL('../../', import.meta.url).href
registerHooks({resolve(specifier,context,next) {
  const parent=context.parentURL || ''
  if (((sidecar && parent.startsWith(sidecar)) || parent.startsWith(plugins)) && !parent.includes('/node_modules/') &&
      (specifier.startsWith('@deepseek-ai/') || specifier==='diff')) return next(specifier,{...context,parentURL:import.meta.url})
  return next(specifier,context)
}})
