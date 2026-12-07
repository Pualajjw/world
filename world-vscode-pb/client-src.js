import styles from './styles.css'
import React from 'react'
import { createPortal } from 'react-dom'
import { language, markdownTestBlocks } from './powerscript.js'
import { scriptFoldLines } from './folds.js'
import { scheduleTestIndex } from './vscode-test-index.js'
import { createPbRunViews as runViews } from './pb-run-views.js'
import { ProjectPackages } from './project-packages.js'
import { ImportSourceDialog } from './import-source-dialog.js'
import { memberLinks, previewCall } from './navigation.js'
import * as projects from './projects.js'
import { vscodeExtensions } from '../vscode-extensions.js'
import { bindEditorDialogs } from './editor-dialogs.js'
import { usePbJob, PbRunPanel, projectObjects, pbGroups, groupOf, groupKey } from './vscode-pb.js'
import { findInScript, lineJumpTarget, scriptContext } from './srw-code-editor.js'
import { callableCache } from './srw-callables.js'
import { findMemberDefinition, parsePainter } from './srw-model.js'
import { SrwDesigner, defaultSrwPanels, packSrwLayout, saveSrwLayout, srwPreset, srwViews, useSrwLifetime } from './srw-designer.js'
import { acknowledgeEdits, createEdits, designChanges, designText, editsDirty } from './srw-edits.js'

function DesignerLifetime({parents}) { useSrwLifetime(parents); return null }
function RunController({runPbRef, compilePbdRef, panel, ...props}) {
  const job = usePbJob(props)
  React.useLayoutEffect(() => {
    runPbRef.current = () => job.start('run')
    if (compilePbdRef) compilePbdRef.current = library => job.start('build-pbd',{library})
    return () => { runPbRef.current = null; if (compilePbdRef) compilePbdRef.current = null }
  }, [job, runPbRef, compilePbdRef])
  return panel ? createPortal(React.createElement(PbRunPanel, { project: props.project, job }), panel) : null
}

function createPbRunViews(getHost) {
  return runViews(() => {
    const host = getHost(), rpc = host.rpc
    return { ...host,
      async stop(payload) {
        const reply = await rpc.call('/api', 'world-vscode-pb/stop', payload)
        if (!reply?.ok || reply.value?.running !== false) throw new Error('PB stop not confirmed')
      },
      async status(payload, signal) {
        const reply = await rpc.call('/api', 'world-vscode-pb/status', payload, signal)
        if (!reply?.ok) throw new Error('PB 状态暂不可用')
        return reply.value
      },
    }
  })
}

export const powerBuilder = {
  ...projects, ProjectPackages, ImportSourceDialog, memberLinks, previewCall, language, markdownTestBlocks, scriptFoldLines, scheduleTestIndex, createPbRunViews,
  supportsOtherFiles: true, supportsProjectBaseline: true, supportsNavigationHistory: true, supportsSearchPosition: true, DesignerLifetime, RunController,
  projectObjects, pbGroups, groupOf, groupKey, findInScript, lineJumpTarget, scriptContext, callableCache,
  findMemberDefinition, parsePainter, SrwDesigner, defaultSrwPanels, packSrwLayout, saveSrwLayout,
  srwPreset, srwViews, acknowledgeEdits, createEdits, designChanges, designText, editsDirty,
}
export const inject = ['worldVscode','connection']
export function apply(ctx) {
  ctx.effect(() => {
    const core = ctx.worldVscode
    bindEditorDialogs(core)
    const style = document.createElement('style')
    style.dataset.plugin = 'world-vscode-pb'
    style.textContent = styles
    document.head.append(style)
    // A separately bundled Script editor uses its own CodeMirror facets and lexer registry.
    const extension = {...powerBuilder, SrwDesigner: props => React.createElement(SrwDesigner, {
      ...props, rpc:props.rpc || ctx.connection?.rpc,
    })}
    const releaseLocal = core.registry !== vscodeExtensions && vscodeExtensions.register(extension)
    const release = core.registry.register(extension)
    return () => { release(); if (releaseLocal) releaseLocal(); style.remove() }
  }, 'world-vscode-pb: editor support')
}
