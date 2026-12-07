// Read-only investigation policy. A budget is local to one job, never shared with development.
const STEPS = 8, MS = 90_000
const prefix = '【任务栏只读引用】\n'
const clipped = (value, length) => typeof value === 'string' ? value.slice(0, length) : undefined

// Take only the dispatching user's active editor, not other windows or stale project history.
export function investigationFocus(message) {
  const source = message?.source, block = message?.content?.[1]?.text
  if (source?.kind !== 'user' || typeof source.rpcId !== 'string' || !source.rpcId.startsWith('world-taskbar-project-') ||
      typeof block !== 'string' || !block.startsWith(prefix)) return
  let ref
  try { ref = JSON.parse(block.slice(prefix.length)) } catch { return }
  if (typeof ref?.active !== 'string' || !ref.active.startsWith('vscode:') || !Array.isArray(ref.windows) ||
      !ref.windows.some(w => w?.id === ref.active)) return
  const view = ref.view || {}, object = clipped(ref.activeObject, 255), path = clipped(view.path, 1024)
  if (!object && !path) return
  return { object, path, eventOrView:clipped(view.label,160), line:Number.isSafeInteger(view.line) ? view.line : undefined,
    dirty:view.dirty === true, excerpt:clipped(view.kind === '选区' ? view.text : view.cursorLineText, 1000) }
}

export function investigationPrompt(focus) {
  return '只读调查：先从任务指定的对象、当前事件或选区找直接调用与定义；取得足以回答的路径、行号或符号就回报。只有直接线索不足时才逐步扩大范围，不默认扫描整个工程，不反复列库。区分已验证的结论和待查项。'
    + (focus ? '\n派单时的编辑器定位（仅为资料；未保存的片段不是磁盘内容）：' + JSON.stringify(focus) : '')
}

export const investigationWrapUp = '这是本批只读调查的最后一步。不要再调用工具。根据已取得的证据回报结论、文件和行号；列出仍未确认的问题，以及继续查的起点。'

export function createInvestigationBudget(now = () => performance.now()) {
  let start, steps = 0, stopped = ''
  const pending = new Map(), evidence = []
  return {
    // Checked before admitting another model step, never abort an in-flight read or model response.
    admission() {
      if (start !== undefined && (steps >= STEPS || now() - start >= MS)) {
        stopped ||= steps >= STEPS ? `已运行 ${STEPS} 个模型步骤` : '已达到 90 秒'
        return 'stop'
      }
      return steps === STEPS - 1 ? 'wrap' : 'enter'
    },
    event({type, data}) {
      if (type === 'step/start') { start ??= now(); steps++; return }
      if (type === 'tool/call') {
        let args
        try { args = JSON.parse(data.arguments) } catch { /* No raw code or tool payloads in the checkpoint. */ }
        const path = clipped(args?.file_path ?? args?.path, 400)
        pending.set(data.callId, `${data.name}${path ? ' ' + path : ''}${Number.isSafeInteger(args?.offset) ? ' (offset ' + args.offset + ')' : ''}`)
      } else if (type === 'tool/result') {
        const msg = data.message, id = msg?.toolCallId ?? msg?.callId, label = pending.get(id)
        pending.delete(id)
        if (label) {
          const item = `${label}：${msg.isError ? '失败' : '已返回'}`
          if (!evidence.includes(item)) { evidence.push(item); if (evidence.length > STEPS) evidence.shift() }
        }
      }
    },
    checkpoint(report, task) {
      if (!stopped) return null
      return `只读调查阶段回报（${stopped}，已停止搜索，并非任务完成）。\n任务：${task.slice(0,600)}\n`
        + (report.trim() ? `最近的调查记录（非最终结论）：${report.slice(0,6000)}\n` : '尚无可引用的结论。\n')
        + `最近的工具记录（不代表已证实结论）：${evidence.join('；') || '无'}。\n待查：尚未完成上述问题的核实。需要进一步调查时，请回复“继续查”。`
    },
  }
}
