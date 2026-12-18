import type { InboxItem, InboxListResult } from '../../vendor/hermes/gateway-contract.generated'
import { responseText } from './conversationText'
import { hiddenBody } from './displayContent'
import { record, string } from './identity'
import { notificationPreview } from './notificationPreview'

// A delivery is a run session, not a job. Two runs of one job are separate
// results. Inconsistent ownership for the same session must not be actionable.
export function inboxPage(page: InboxListResult, profile?: string): InboxListResult {
  const deliveries = new Map<string, InboxItem>()
  const ambiguous = new Set<string>()
  let listedUnread = 0
  for (const item of Array.isArray(page?.items) ? page.items : []) {
    const raw = record(item)
    if (raw.unread === true) listedUnread++
    const session = string(raw.session_id)
    if (!session.trim() || session !== session.trim() || session.length > 512 || /[\0-\x1f]/.test(session))
      continue
    if (profile && [raw.profile, raw.profile_name].some((value) => value != null && value !== profile))
      continue
    const previous = deliveries.get(session)
    const job = string(raw.job_id)
    if (previous && previous.job_id !== job) ambiguous.add(session)
    const at = Number(raw.delivered_at)
    if (!Number.isFinite(at) || at < 0 || (previous && previous.delivered_at > at)) continue
    if (previous && previous.delivered_at === at && !previous.running && raw.running === true) continue
    const failed = raw.display_kind === 'failed_turn' || raw.display_kind === 'content_refused'
    const preview = string(raw.preview)
    const visible = failed ? 'This job could not deliver a result.' : responseText(preview).trim()
    if (!failed && (hiddenBody(raw) || (!visible && preview.trim() && !raw.running))) {
      deliveries.delete(session)
      continue
    }
    deliveries.set(session, {
      session_id: session,
      job_id: job,
      job_name: notificationPreview(string(raw.job_name) || 'Job', 160),
      delivered_at: at,
      preview: notificationPreview(visible, 500),
      unread: raw.unread === true,
      running: raw.running === true,
    })
  }
  for (const session of ambiguous) deliveries.delete(session)
  const items = [...deliveries.values()]
  // The gateway's count also includes older results beyond the requested page.
  const older = Number.isSafeInteger(page?.unread_count) ? Math.max(0, page.unread_count - listedUnread) : 0
  return { items, unread_count: older + items.filter((item) => item.unread).length }
}
