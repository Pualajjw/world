/** RC5 has a workspace picker flow, but does not publish the newer workspace.directory.browser factory. */
export const WORLD_DIRECTORY_FLOW = 'world.vscode.directoryFlow'
const HOST_FLOW = 'workspace.picker.directoryFlow'

/** Use the host-selected browse/native flow with its original service bindings. Never occupy the host slot. */
export function mirrorWorkspaceDirectoryFlow(slots) {
  let current, release, stopped = false
  const sync = () => {
    if (stopped) return
    const [entry] = slots.entriesOfSlot(HOST_FLOW)
    if (entry === current) return
    release?.(); release = undefined; current = entry
    if (entry) release = slots.register({ name: WORLD_DIRECTORY_FLOW, inject: entry.inject }, entry.component)
  }
  const unsubscribe = slots.subscribe(HOST_FLOW, sync)
  sync()
  return () => { stopped = true; unsubscribe(); release?.() }
}
