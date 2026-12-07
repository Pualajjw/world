// Store only positions. A preview tab can be reused, a painter can be reparsed, and
// an editor can be closed while its locations are still reachable in this window.
export function createNavigationHistory(changed) {
  const entries = []
  let index = -1, request = null
  const sameEditor = (a,b) => a?.path === b.path && a.root === b.root &&
    a.scope === b.scope && a.signature === b.signature
  return {
    get back() { return index > 0 },
    get forward() { return index + 1 < entries.length },
    get current() { return entries[index] },
    get pending() { return request },
    record(place, jump = false) {
      if (request) return
      const here = entries[index]
      if (sameEditor(here,place) && ((here.line === place.line && here.column === place.column) ||
        (!jump && Math.abs(here.line-place.line) < 10))) {
        entries[index] = place
        return
      }
      entries.splice(index+1, entries.length, place)
      if (entries.length > 100) entries.shift()
      index = entries.length-1
      changed()
    },
    move(step, outside) {
      const next = index + (outside && !request && step < 0 ? 0 : step)
      if (next < 0 || next >= entries.length) return null
      request = {place:entries[next], previous:request?.previous ?? entries[index]}
      index = next
      changed()
      return request
    },
    cancel() { request = null },
    finish(ticket, missing = false) {
      if (!ticket || ticket !== request) return
      request = null
      if (missing) {
        entries.splice(index,1)
        const previous = entries.indexOf(ticket.previous)
        index = previous < 0 ? Math.min(index,entries.length-1) : previous
      }
      changed()
    },
  }
}
