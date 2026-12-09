import { runtimeApiService } from './runtime-api-host.js'
import { createNoVncRelay } from './novnc-relay.js'
import { createPbBaselines } from './baseline-host.js'
import { createPackageService } from './package-service.js'
import { createPbActions } from './pb-actions.js'
import { createOtherFiles } from './other-files.js'
import { createProjectRoots } from './project-roots.js'
import { runPbTest } from './pbtest.js'

export const name = 'world-vscode-pb'
export const inject = ['worldVscodeHost', 'fs', 'sessions', 'sandboxPolicy', 'connection']

export function apply(ctx) {
  const { serve, editor, toolDirs, FsError, writableRoots, compiledIndex, pbdEnabled } = ctx.worldVscodeHost
  serve(ctx, 'world-vscode-pb-api', ['catalog'], runtimeApiService(), 'WORLD_PB_SYSTEM_API')
  const roots = createProjectRoots(ctx, { FsError, writableRoots, compiledIndex, pbdEnabled })
  serve(ctx, 'world-vscode-roots', ['objects'], roots, 'WORLD_VSCODE_ROOTS')
  serve(ctx, 'world-vscode-roots', ['other-files'], createOtherFiles({roots,sessionOf:editor.sessionOf}), 'WORLD_PB_OTHER_FILES')
  const baselines=createPbBaselines(ctx,{roots,sessionOf:editor.sessionOf,compiledIndex,withProjectLock:ctx.worldVscodeHost.withProjectBaselineLock})
  serve(ctx,'world-vscode-pb-baseline',['open','forget','status','source','diff','commit','undo'],baselines,'WORLD_PB_BASELINE')
  ctx.effect(()=>()=>baselines.dispose(),'world-vscode-pb: temporary baselines')
  const packages = createPackageService(ctx, { roots, sessionOf: editor.sessionOf, toolDirs, writableRoots })
  ctx.effect(() => ctx.provide('worldVscodeProjects', { ...roots, saveSource: request=>packages.saveSource(request), runTests: runPbTest }), 'world-vscode-pb: project roots')
  serve(ctx, 'world-pb-packages', ['list','install','uninstall','draft-info','draft-create','draft-add','draft-install'], packages, 'WORLD_PB_PACKAGES')
  ctx.effect(() => () => packages.dispose(), 'world-vscode-pb: packages')
  const actions = createPbActions(ctx, { roots, sessionOf: editor.sessionOf, writableRoots, toolDirs })
  serve(ctx, 'world-vscode-pb', ['run', 'build', 'build-pbd', 'import-source', 'status', 'stop'], actions, 'WORLD_VSCODE_PB')
  ctx.effect(() => () => actions.dispose(), 'world-vscode-pb: project jobs')
  ctx.inject(['webServer'], scope => {
    if (typeof scope.webServer.registerUpgrade !== 'function') return
    const relay = createNoVncRelay(process.env.WORLD_PB_NOVNC_URL, scope.connection)
    scope.effect(() => scope.webServer.registerUpgrade(relay), 'world: authenticated noVNC relay')
    scope.effect(() => () => relay.dispose(), 'world: noVNC relay connections')
  })
  ctx.inject(['worldVscodeTerminal'], scope => {
    serve(scope, 'world-terminal', ['pbtest'], scope.worldVscodeTerminal, 'WORLD_PBTEST')
  })
}
