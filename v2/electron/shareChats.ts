import { randomUUID } from 'node:crypto'
import { record, storedId } from '../src/shared/identity'
import { ordinaryChat, outsideChat, primaryChat } from '../src/shared/sessionVisibility'
import { protectedChat, sanitizeChatTitle } from '../src/shared/sessionReview'
import type { Ops } from '../src/shared/types'
import type { ShareChat } from '../src/shared/macShare'

export function recentChats(rows: Ops['sessions'][1]['sessions'], main?: string): ShareChat[] {
  const chats: ShareChat[] = []
  for (const row of rows) {
    const sid = storedId(row)
    if (!sid || !/^[a-zA-Z0-9_-]{1,160}$/.test(sid) || sid.startsWith('draft-') ||
        !ordinaryChat(row) || outsideChat(row) || primaryChat(row, main) || protectedChat(row) ||
        row.running || record(row).archived || record(row).archived_at ||
        rows.some(other => other !== row && [other.id, other.session_id, other.resolved_id].includes(sid))) continue
    const title = sanitizeChatTitle(row.title || row.root_title || '') || 'Untitled chat'
    chats.push({ sid, title, started: row.started_at, source: row.source })
    if (chats.length === 20) break
  }
  return chats
}

export type ShareRoute = { gateway: string; profile: string; owner: string; chat?: ShareChat }
// Opaque, single-use hints. No account IDs, gateway addresses or chat keys
// are accepted from documents. A hint can only preselect a local review.
export class ShareChoices {
  private entries = new Map<string, { route: ShareRoute; expires: number }>()
  issue(route: ShareRoute, now = Date.now()) {
    const id = randomUUID()
    this.entries.set(id, { route, expires: now + 5 * 60_000 })
    while (this.entries.size > 1000) this.entries.delete(this.entries.keys().next().value!)
    return id
  }
  take(id: string, now = Date.now()) {
    const entry = this.entries.get(id)
    this.entries.delete(id)
    if (!entry || entry.expires <= now) throw Error('Choose the destination again.')
    return entry.route
  }
  forget(gateway: string) {
    for (const [id, entry] of this.entries) if (entry.route.gateway === gateway) this.entries.delete(id)
  }
}
