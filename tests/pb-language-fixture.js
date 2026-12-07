import { language } from '../world-vscode-pb/powerscript.js'
import { scriptFoldLines } from '../world-vscode-pb/folds.js'
import { vscodeExtensions } from '../vscode-extensions.js'
vscodeExtensions.register({ language, scriptFoldLines })
