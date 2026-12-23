import { hermesSessionId, millis, record, storedId, string } from '../src/shared/identity'
import type { LinkedSession } from '../src/shared/linkedBots'
import { mergeHistory, ordinaryChat, primaryChat } from '../src/shared/sessionVisibility'
import type { Ops } from '../src/shared/types'
import type { GatewayHttp } from './gatewayHttp'
import type { SidebarChat } from '../src/shared/chatPlacement'

// A single owner-wide metadata page. Partition before reconciling aliases:
// two profiles on the same gateway may have the same session ID.
export type SidebarBatch = { rows: Map<string, SidebarChat[]>; partial: boolean }
export function sidebarRows(sessions: Page['sessions'], profile: string, main?: string): SidebarChat[] {
  const { items } = historyPage({ scope: 'stored', sessions }, profile, main)
  return items.map(({ id, title, updated, running, pinned, unread, attention }) => ({
    sid: id,
    name: title,
    time: updated ?? 0,
    running: !!running,
    pinned: !!pinned,
    unread: !!unread,
    attention: !!attention,
  }))
}

export async function hermesSidebar(
  http: GatewayHttp,
  current: () => boolean,
  main: (profile: string) => string | undefined,
): Promise<SidebarBatch> {
  const data = await http({
    profile: 'default',
    path: '/api/profiles/sessions/sidebar',
    includeDefaultProfile: true,
    query: { recents_profile: 'all', recents_limit: '200', cron_limit: '1', messaging_limit: '1' },
    timeout: 10000,
    current,
  })
  const recent = record(data.recents)
  if (!current() || !Array.isArray(recent.sessions)) throw Error('Could not load linked chats.')
  const groups = new Map<string, Page['sessions']>()
  for (const raw of recent.sessions.slice(0, 200)) {
    const row = record(raw)
    const profile = string(row.profile || row.profile_name)
    if (!profile || !string(row.id)) continue
    const group = groups.get(profile) ?? []
    group.push({
      ...row,
      id: string(row._lineage_root_id || row.id),
      session_id: string(row.id),
      resolved_id: hermesSessionId(string(row.id), string(row._lineage_root_id)),
      title: string(row.title),
      source: visibleLinkedChat(row, profile) ? string(row.source) : 'internal',
      started_at: Number(row.started_at) || null,
      message_count: Number(row.message_count) || 0,
      last_active_at: Number(row.last_active_at ?? row.last_active) || undefined,
      running: row.is_active === true || row.running === true,
    })
    groups.set(profile, group)
  }
  const rows = new Map<string, SidebarChat[]>()
  for (const [profile, group] of groups) rows.set(profile, sidebarRows(group, profile, main(profile)))
  return {
    rows,
    partial:
      !!recent.has_more || Number(recent.total) > recent.sessions.length || recent.sessions.length >= 200,
  }
}

type Page = Ops['sessions'][1]
type Row = Pick<
  Page['sessions'][number],
  | 'id'
  | 'session_id'
  | 'resolved_id'
  | 'title'
  | 'source'
  | 'started_at'
  | 'last_active_at'
  | 'pinned'
  | 'running'
> & { cursor?: string; unread?: boolean; attention?: boolean }
export type Listed = LinkedSession & {
  cursor?: string
  created?: boolean
  unread?: boolean
  attention?: boolean
}
export type LinkedHistory = {
  rows: Row[]
  items: Listed[]
  visited: Set<string>
  next?: string
}

// Check the raw source record before either adapter discards visibility and
// ownership fields. A list entry alone never grants permission to open a chat.
export function visibleLinkedChat(data: Record<string, unknown>, profile: string) {
  return (
    !data.hidden &&
    !data.isHidden &&
    !data.is_hidden &&
    !data.internal &&
    !data.isInternal &&
    !data.is_internal &&
    !data.isSubagent &&
    !data.isCron &&
    !data.isScheduled &&
    !data.archived &&
    !data.isArchived &&
    data.status !== 'archived' &&
    data.status !== 'hidden' &&
    data.visibility !== 'hidden' &&
    data.visibility !== 'internal' &&
    data.display_kind !== 'hidden' &&
    data.display_kind !== 'internal' &&
    [data.profile, data.profile_name, data.agentId, data.agent_id].every(
      (owner) => !owner || owner === profile,
    ) &&
    [data.kind, data.source, data.createdVia, data.classification].every((tag) => {
      const source = string(tag).trim().toLowerCase()
      return !['bot_room', 'hidden', 'background', 'task'].includes(source) && ordinaryChat({ source })
    })
  )
}

export function historyPage(
  page: Page,
  profile: string,
  main?: string,
  previous?: LinkedHistory,
  cursor = previous?.next,
): LinkedHistory {
  const visited = new Set(previous?.visited)
  if (cursor) visited.add(cursor)
  const next = page.next_cursor || undefined
  if (next && (typeof next !== 'string' || next.length > 4096 || visited.has(next)))
    throw Error('The chat list changed. Refresh to try again.')

  // Retain lineage across pages. A hidden parent or a scheduled run must
  // also suppress a generic live continuation, regardless of arrival order.
  const rows = previous?.rows.slice() ?? []
  for (const row of page.sessions) {
    if (
      !row ||
      !storedId(row) ||
      [row.id, row.session_id, row.resolved_id].some(
        (id) =>
          id != null &&
          (typeof id !== 'string' || id.length > 512 || id.trim() !== id || /[\x00-\x1f\x7f]/.test(id)),
      )
    )
      continue
    const visible =
      (row.source == null || typeof row.source === 'string') &&
      visibleLinkedChat(record(row), profile) &&
      ordinaryChat(row) &&
      !primaryChat(row, main)
    rows.push({
      id: row.id,
      session_id: row.session_id,
      resolved_id: row.resolved_id,
      title: visible ? string(row.title).trim() || string(row.root_title).trim() : '',
      source: visible ? null : 'internal',
      started_at: row.started_at,
      last_active_at: row.last_active_at,
      pinned: row.pinned === true,
      running: row.running === true,
      unread: record(row).unread === true,
      attention: record(row).needs_input === true,
      cursor,
    })
  }
  const items = mergeHistory(rows)
    .filter(ordinaryChat)
    .map((row) => {
      const updated = millis(row.last_active_at || row.started_at)
      return {
        id: row.resolved_id || row.session_id || row.id,
        title: row.title || 'Untitled chat',
        cursor: row.cursor,
        ...(updated ? { updated } : {}),
        ...(row.pinned ? { pinned: true } : {}),
        ...(row.running ? { running: true } : {}),
        ...(row.unread ? { unread: true } : {}),
        ...(row.attention ? { attention: true } : {}),
      }
    })
  return { rows, items, visited, next }
}
