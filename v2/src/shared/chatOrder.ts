import { manualOrder, mergedOrder } from './sessionProjects'

// Sort by Manual keeps chats where they were put. The order is shared with iPhone.
export const chatOrderLimit = 5000

// A list ranked by tokens or cost has no groups to move a chat in.
export const canReorder = (sortBy: unknown) => sortBy !== 'tokens' && sortBy !== 'cost'

/** `ids` with the one at `from` moved to `to`. */
export function movedItem(ids: string[], from: number, to: number) {
  const next = ids.slice()
  if (from < 0 || from >= ids.length) return next
  const [id] = next.splice(from, 1)
  next.splice(Math.max(0, Math.min(to, next.length)), 0, id)
  return next
}

/**
 * The saved order after one group was rearranged into `keys`. Moving a chat in another sort starts Manual from
 * what is on screen (`drawn`), so nothing else changes place.
 */
export function reorderedChats({
  saved,
  sortBy,
  drawn,
  keys,
}: {
  saved: string[]
  sortBy: unknown
  drawn: string[]
  keys: string[]
}) {
  const order = mergedOrder(sortBy === 'manual' ? saved : [...new Set(drawn)], keys)
  if (order.length <= chatOrderLimit) return order
  const run = new Set(keys)
  const room = Math.max(0, chatOrderLimit - keys.length)
  const kept = new Set([...keys, ...order.filter((key) => !run.has(key)).slice(0, room)])
  return order.filter((key) => kept.has(key))
}

/** One group under Manual: a chat newer than every placed one stays on top, an older one goes below them. */
export function manualGroup<T extends { time: number }>(
  entries: T[],
  key: (entry: T) => string,
  order: string[],
) {
  return manualOrder(
    entries.slice().sort((a, b) => b.time - a.time),
    key,
    order,
  )
}

/** The Bot with the newest chat first, then the order someone chose. */
export function botGroupOrder<T extends { time: number }>(groups: [string, T[]][], order: string[]) {
  const newest = (rows: T[]) => rows.reduce((time, row) => Math.max(time, row.time || 0), 0)
  return manualOrder(
    groups.slice().sort(([, a], [, b]) => newest(b) - newest(a)),
    ([id]) => id,
    order,
  )
}
