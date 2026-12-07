let dialogs
export function bindEditorDialogs(api) { dialogs = api }
export const worldConfirm = options => dialogs.worldConfirm(options)
export const errorMessage = (...args) => dialogs.errorMessage(...args)
