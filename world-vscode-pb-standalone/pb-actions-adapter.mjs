// Only PB actions that actually use pypower need an external interpreter.
import {existsSync} from 'node:fs'
import {join} from 'node:path'
import {createPbActions as original} from '../world-vscode-pb/pb-actions.js'
export function pbPythonRuntime(required = true) {
  const addon = process.env.WORLD_VSCODE_PBD_DIR
  const python = process.env.WORLD_VSCODE_PYTHON || (addon && join(addon,'python34_full/python.exe'))
  if (python && existsSync(python)) return python
  if (required) throw Error('此操作需要含 pypower 的 32 位 Python。请设置 WORLD_VSCODE_PYTHON 为 python.exe 的绝对路径，或在 EXE 旁放置完整的 pbnpm-pbd 后重启。')
  return null
}
export function createPbActions(ctx,config) {return original(ctx,{...config,nativeBuild:true,python:pbPythonRuntime})}
