import './imports.mjs'
const {createEditorHost} = await import('./host.mjs')
const host = await createEditorHost(), active = new Map()
process.on('message', async ({id, method, payload, session, cwd}) => {
  if (method === '$cancel') { active.get(id)?.abort(); return }
  if (method === '$release') { host.release(session); return }
  if (method === '$close') { await host.dispose(); process.disconnect(); return }
  const controller = new AbortController(); active.set(id, controller)
  try {
    host.bind(session, cwd)
    const result = await host.call(method, {...payload, sessionId:session}, controller.signal)
    if (process.connected) process.send({id, result})
  } finally { active.delete(id) }
})
process.on('disconnect', () => process.exit())
process.send({ready:true})
