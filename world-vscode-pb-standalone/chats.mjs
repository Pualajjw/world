import { randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { runTurn } from './cli.mjs'

export async function createChats(directory, publish) {
  await mkdir(directory, {recursive:true})
  const chats = new Map(), jobs = new Map(), writes = new Map()
  for (const file of await readdir(directory)) {
    if (!/^[a-f0-9-]{36}\.json$/.test(file)) continue
    const chat = JSON.parse(await readFile(join(directory,file),'utf8'))
    if (chat.running) { chat.running = false; chat.messages.at(-1).error = '上次对话已中断。' }
    chats.set(chat.id, chat)
  }
  function persist(chat) {
    const json = JSON.stringify(chat), path = join(directory, chat.id + '.json')
    const next = (writes.get(chat.id) || Promise.resolve()).catch(() => {}).then(async () => {
      await writeFile(path + '.tmp', json, {mode:0o600}); await rename(path + '.tmp', path)
    })
    writes.set(chat.id, next)
    return next
  }
  function get(id) { const chat = chats.get(id); if (!chat) throw Error('会话不存在。'); return chat }
  return {
    all: () => [...chats.values()],
    async create(cwd) {
      const id = randomUUID(), chat = { id, cwd, title:'新对话', blank:true, running:false, updatedAt:Date.now(), messages:[] }
      await persist(chat); chats.set(id, chat); publish(chat); return id
    },
    async send(id, text) {
      const chat = get(id)
      if (jobs.has(id)) throw Error('这条会话正在回复。')
      if (typeof text !== 'string' || !text.trim()) throw Error('请输入消息。')
      const controller = new AbortController(), reply = {role:'assistant', text:'', status:'正在连接 DSH…'}
      if (chat.blank) chat.title = text.trim().split(/\r?\n/)[0].slice(0,48)
      chat.messages.push({role:'user', text}, reply)
      Object.assign(chat, {running:true, blank:false, updatedAt:Date.now()})
      let timer
      const flush = () => { clearTimeout(timer); timer = null; publish(chat) }
      const turn = (async () => {
        try {
          await persist(chat); flush()
          await runTurn({cwd:chat.cwd, resume:chat.resume, text, signal:controller.signal, onEvent(event) {
            if (event.type === 'session') { chat.resume = event.sessionId || event.id || chat.resume }
            if (event.type === 'text') { reply.text += event.text || ''; reply.status = '' }
            if (event.type === 'tool_call') reply.status = `正在调用 ${event.tool || '工具'}…`
            if (event.type === 'thinking') reply.status = '正在思考…'
            if (event.type === 'final' && typeof event.text === 'string') reply.text = event.text
            timer ||= setTimeout(flush, 60)
          }})
        } catch (error) { reply.error = error.message }
        finally {
          chat.running = false; reply.status = ''; chat.updatedAt = Date.now()
          try { await persist(chat) } catch (error) { reply.error = `保存对话失败：${error.message}` }
          jobs.delete(id); flush()
        }
      })()
      jobs.set(id, {controller, turn})
    },
    stop(id) { jobs.get(id)?.controller.abort() },
    async dispose() { const active = [...jobs.values()]; for (const job of active) job.controller.abort(); await Promise.all(active.map(j => j.turn)) },
  }
}
