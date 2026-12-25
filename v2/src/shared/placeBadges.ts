import type { Thread } from './types'

export type PlaceBadge = { unread: number; waiting: number }
type Input = {
  bots: readonly { id: string; hidden?: boolean }[]
  threads: Readonly<Record<string, Pick<Thread, 'profile' | 'requested' | 'groupActions'>>>
  /** Chats whose question or approval can still be answered. */
  attention: ReadonlySet<string>
  sideUnread: ReadonlyMap<string, ReadonlySet<string>>
  /** Chats that belong to a task. They count on Chat, one by one, whether or not Sessions is pinned. */
  taskUnread?: ReadonlyMap<string, ReadonlySet<string>>
  unread: (bot: string) => boolean
  muted: (bot: string) => boolean
  /** Without a Sessions pin, Chat speaks for the other chats too. */
  sessionsPinned: boolean
}

/** What the Chat and Sessions pins say. A chat stopped for an answer outranks an
 * unread reply, and a mute silences replies but not a stopped chat. */
export function placeBadges(input: Input): { chat: PlaceBadge; sessions: PlaceBadge; tasks: number } {
  const { sessionsPinned, sideUnread } = input
  const chat = { unread: 0, waiting: 0 }
  const sessions = { unread: 0, waiting: 0 }
  const shown = new Set<string>()
  let taskCount = 0
  for (const { id, hidden } of input.bots) {
    if (hidden) continue
    shown.add(id)
    if (input.muted(id)) continue
    const tasks = input.taskUnread?.get(id)
    const side = [...(sideUnread.get(id) ?? [])].filter((sid) => !tasks?.has(sid)).length
    chat.unread += tasks?.size ?? 0
    taskCount += tasks?.size ?? 0
    if (sessionsPinned) sessions.unread += side
    if (input.unread(id) || (side && !sessionsPinned)) chat.unread++
  }
  for (const [key, t] of Object.entries(input.threads)) {
    if (!shown.has(t.profile) || !(input.attention.has(key) || t.groupActions?.length)) continue
    // A new chat has a draft key until its first message names it.
    const side = !!t.requested || key.includes('::draft-')
    ;(side && sessionsPinned ? sessions : chat).waiting++
  }
  // A chat this window has not opened can wait too.
  for (const key of input.attention) {
    const at = key.indexOf('::')
    if (input.threads[key] || at < 0 || !shown.has(key.slice(0, at))) continue
    ;(at + 2 < key.length && sessionsPinned ? sessions : chat).waiting++
  }
  return { chat, sessions, tasks: taskCount }
}

type TaskChats = ReadonlyMap<string, readonly { id: string }[]>
/** Task chats with a reply nobody has opened. `known` is what this Mac or the gateway says about one chat. */
export function unreadTaskChats(taskChats: TaskChats, known: (profile: string, sid: string) => boolean) {
  const result = new Map<string, ReadonlySet<string>>()
  for (const [profile, rows] of taskChats) {
    const ids = new Set(rows.flatMap(({ id }) => (known(profile, id) ? [id] : [])))
    if (ids.size) result.set(profile, ids)
  }
  return result
}

export const badgeText = (count: number) => (count > 99 ? '99+' : String(count))
