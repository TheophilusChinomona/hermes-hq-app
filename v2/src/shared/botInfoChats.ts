import { millis, storedId } from './identity'
import { mergeSession, ordinaryChat, primaryChat } from './sessionVisibility'
import type { SessionRow } from '../sessionActions'

export type RecentChat = { sid: string; name: string; time: number }

/** A Bot's own newest chats beside its main one. Jobs and helpers stay in Sessions. */
export function recentChats(
  rows: SessionRow[],
  main: (string | undefined)[],
  local: (sid: string) => { gone: boolean; source?: string | null },
  limit = 3,
): RecentChat[] {
  const chats = new Map<string, SessionRow>()
  for (const row of rows) {
    const sid = storedId(row)
    if (!sid || primaryChat(row, main[0], main[1])) continue
    chats.set(sid, mergeSession(chats.get(sid), row))
  }
  return [...chats]
    .flatMap(([sid, row]) => {
      const { gone, source } = local(sid)
      if (gone || !ordinaryChat(row) || !ordinaryChat({ id: sid, source: source ?? undefined })) return []
      return [{ sid, name: row.title || 'Untitled chat', time: millis(row.last_active_at ?? row.started_at) }]
    })
    .sort((a, b) => b.time - a.time)
    .slice(0, limit)
}
