import type {
  CanonicalSessionListRow,
  ActiveSubagent,
} from '../../../vendor/hermes/gateway-contract.generated'
import { spawnRows } from '../../shared/gatewayTools'
import { liveHelper } from '../../shared/helpers'
import { storedId } from '../../shared/identity'
import { chatOrigin, ordinaryChat } from '../../shared/sessionVisibility'
import type { Ops, Thread } from '../../shared/types'
import type { WaitingChat } from './requests'

export type ActivityRead = {
  profile: string
  sessions?: CanonicalSessionListRow[]
  helpers?: ActiveSubagent[]
  more?: boolean
  waiting?: WaitingChat[]
}
type Health = Ops['favoriteStatus'][1]

const down = new Set([
  'disconnected',
  'stopped',
  'failed',
  'crashed',
  'fatal',
  'error',
  'offline',
  'startup_failed',
])
export function gatewayHealth(report: Health | undefined, now = Date.now()) {
  const outages = report?.platforms.filter((p) => down.has(p.state) || p.state === 'degraded') || []
  const healthy = ['connected', 'running', 'ready', 'ok'].includes(report?.status || '')
  const stale =
    !!report?.heartbeatStale ||
    (report?.timestamp != null && (now - report.timestamp > 5 * 60_000 || report.timestamp > now + 60_000))
  const label = !report
    ? 'Status unavailable'
    : down.has(report.status)
      ? 'Stopped'
      : outages.length || report.status === 'degraded'
        ? 'Degraded'
        : healthy
          ? 'Connected'
          : 'Status uncertain'
  return { outages, stale, label, partial: !report || report.partial || label === 'Status uncertain' }
}

// Counts use Bot + session or Bot + child identity. A helper's owner may be
// idle, absent from the live picker, or still outside this window.
export function activityRows(reads: ActivityRead[], threads: Thread[]) {
  const chats = new Map<string, { profile: string; sid: string; title: string }>()
  const helpers = new Map<string, { profile: string; id: string; owner: string; goal: string }>()
  const key = (profile: string, id: string) => JSON.stringify([profile, id])
  const hidden = new Set<string>()
  const visible = new Set(reads.map((r) => r.profile))
  let partial = false
  for (const { profile, sessions, helpers: children, more } of reads) {
    if (!sessions || !children || more) partial = true
    for (const row of sessions || []) {
      const sid = storedId(row)
      if (!sid) {
        partial = true
        continue
      }
      if (!ordinaryChat(row)) hidden.add(key(profile, sid))
      else if (row.running) chats.set(key(profile, sid), { profile, sid, title: row.title || 'Working' })
    }
    for (const { row, owner } of spawnRows(children || [])) {
      if (row.status && !['queued', 'running', 'active', 'starting'].includes(row.status)) continue
      const id = row.subagent_id
      helpers.set(key(profile, id), { profile, id, owner, goal: row.goal || 'Delegated task' })
    }
  }
  for (const thread of threads) {
    const { profile, sid } = thread
    if (!visible.has(profile) || !sid) continue
    const id = key(profile, sid)
    if (thread.archived || !ordinaryChat(chatOrigin(thread))) {
      hidden.add(id)
      continue
    }
    if (thread.running && !chats.has(id))
      chats.set(id, { profile, sid, title: thread.activity || thread.title || 'Working' })
    for (const h of thread.helpers || []) {
      if (!liveHelper(h)) continue
      const previous = helpers.get(key(profile, h.id))
      if (!previous?.owner) helpers.set(key(profile, h.id), { profile, id: h.id, owner: sid, goal: h.goal })
    }
  }
  for (const id of hidden) chats.delete(id)
  return {
    chats: [...chats.values()],
    helpers: [...helpers.values()].filter((h) => !hidden.has(key(h.profile, h.owner))),
    partial,
  }
}
