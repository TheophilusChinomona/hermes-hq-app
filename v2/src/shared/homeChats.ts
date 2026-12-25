import type {
  CanonicalSessionListRow,
  ProjectTreeSession,
} from '../../vendor/hermes/gateway-contract.generated'
import { inOtherApps } from './chatSource'
import { storedId } from './identity'
import { ordinaryChat } from './sessionVisibility'

/** Whether a listed chat belongs to Home: in no saved project, and not from another app, which has its own page. */
export const homeChat = (row: CanonicalSessionListRow, project: string) =>
  project === 'home' && ordinaryChat(row) && !inOtherApps(row)

/** One Bot's chats in no project, with its archived ones as Done. The same rows a project's page lists. */
export function homeConversations(
  listed: CanonicalSessionListRow[],
  archived: CanonicalSessionListRow[],
  marks: Record<string, { archived?: boolean; source?: string | null }>,
  projectOf: (row: CanonicalSessionListRow) => string,
): ProjectTreeSession[] {
  const rows = new Map<string, ProjectTreeSession>()
  const as = (row: CanonicalSessionListRow, id: string): ProjectTreeSession => ({
    ...row,
    id,
    is_active: row.running,
    last_active: row.last_active_at ?? row.started_at,
  })
  for (const row of listed) {
    const id = storedId(row)
    if (!id || marks[id]?.archived || !ordinaryChat(marks[id] ?? {}) || !homeChat(row, projectOf(row)))
      continue
    const old = rows.get(id)
    rows.set(id, old ? { ...as(row, id), ...old, is_active: old.is_active || row.running } : as(row, id))
  }
  for (const row of archived) {
    const id = storedId(row)
    if (id && !rows.has(id) && homeChat(row, projectOf(row))) rows.set(id, { ...as(row, id), archived: true })
  }
  return [...rows.values()]
}
