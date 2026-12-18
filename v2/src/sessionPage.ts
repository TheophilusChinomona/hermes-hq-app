import type { Ops } from './shared/types'
import { ordinaryChat } from './shared/sessionVisibility'

// A gateway page may consist entirely of scheduled work. Stop on a repeated
// cursor and bound automatic reads even against a continually growing history.
export async function sessionPage(request: Ops['sessions'][0], includeRuns = false) {
  const visited = new Set<string>()
  // Keep skipped rows for callers merging live continuations. A live row may
  // say "gui" even when the stored parent on an earlier page is a cron run.
  const skipped: Ops['sessions'][1]['sessions'] = []
  let cursor = request.cursor
  for (;;) {
    if (cursor) visited.add(cursor)
    const page = await window.hq.call('sessions', { ...request, cursor })
    const next = page.next_cursor
    if (next && visited.has(next)) throw Error('The session list changed. Refresh to try again.')
    if (includeRuns || !next || visited.size >= 10 || page.sessions.some(ordinaryChat))
      return skipped.length ? { ...page, sessions: [...page.sessions, ...skipped] } : page
    skipped.push(...page.sessions)
    cursor = next
  }
}

// Older gateways may expose the history picker but no filtered index. A
// first-page fallback can show this Mac's explicit actions. It cannot stand
// in for the rest of a real, partially loaded index or authorize a write.
export async function sessionIndex(request: Ops['sessions'][0], runs = false) {
  try {
    const result = await sessionPage(request, runs)
    return { ...result, partial: false }
  } catch (e) {
    const { profile, scope, cursor, query } = request
    if (cursor || (scope !== 'archived' && scope !== 'pinned' && scope !== 'unread')) throw e
    const { recentSessions } = await import('./sessionActions')
    return { sessions: recentSessions(profile, scope, query ?? ''), next_cursor: undefined, partial: true }
  }
}

export function archivedPage(profile: string, query: string, cursor?: string, runs?: boolean) {
  return sessionIndex({ profile, scope: 'archived', query: query || undefined, cursor }, runs)
}
