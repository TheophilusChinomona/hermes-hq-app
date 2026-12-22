import type { Thread } from './types'

// Match native LiveActivityTiming. A stale busy claim is uncertain, not completion.
export const threadStaleAfter = 30 * 60 * 1000

export function threadActivity(thread: Thread | undefined, created = 0, now = Date.now()) {
  const lastActivity = (thread?.rows ?? []).reduce((last, row) => Math.max(last, row.time || 0),
    Math.max(created, thread?.lastActivityAt ?? 0, thread?.turn?.since ?? 0))
  const stale = !!thread?.running && now - lastActivity >= threadStaleAfter
  return { working: !!thread?.running && !stale, stale, lastActivity }
}
