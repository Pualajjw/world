import { editBounds } from './srw-edits.js'

// Parser IDs contain physical offsets. Match members by identity rather than
// position: headers, declarations and preceding functions may all have moved.
export function scriptBase(source, model, currentModel, range, showHeader) {
  const siblings = m => (m.objects.get(range.owner)?.scripts || []).filter(s =>
    s.kind === range.kind && s.name.toLowerCase() === range.name.toLowerCase())
  const before = siblings(model)
  if (!before.length) return ''
  const signature = s => s.signature.toLowerCase().replace(/\s+/gu, ' ').trim()
  const exact = before.filter(s => signature(s) === signature(range))
  const member = exact.length === 1 ? exact[0] : !exact.length && before.length === 1 && siblings(currentModel).length === 1 ? before[0] : null
  if (!member) return exact.length ? null : '' // Never compare two different overloads.
  const bounds = showHeader ? member : editBounds(member, source)
  return bounds ? source.slice(bounds.start, bounds.end) : null
}
