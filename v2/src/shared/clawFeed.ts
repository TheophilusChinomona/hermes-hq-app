import type { ClawToolEvent } from './clawTools'

export type FeedFilter = { query: string; status: string; tool: string }
// The page carries the calls seen so far and new ones arrive between its
// refreshes. Keep the latest state of each, newest first.
export function joinEvents(...lists: ClawToolEvent[][]) {
  const latest = new Map<string, ClawToolEvent>()
  for (const event of lists.flat())
    if ((latest.get(event.id)?.seq ?? 0) < event.seq) latest.set(event.id, event)
  return [...latest.values()].sort((a, b) => b.seq - a.seq).slice(0, 120)
}
export function shownEvents(events: ClawToolEvent[], { query, status, tool }: FeedFilter) {
  const words = query.trim().toLowerCase()
  return events.filter(
    (e) =>
      (status === 'all' || e.status === status) &&
      (tool === 'all' || e.tool === tool) &&
      (!words || [e.tool, e.sessionKey, e.who, e.runId, e.detail].join(' ').toLowerCase().includes(words)),
  )
}
export const toolNames = (events: ClawToolEvent[]) => [...new Set(events.map((e) => e.tool))].sort()
