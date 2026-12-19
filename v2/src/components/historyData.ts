import { anchoredAt, threadsFor, type ThreadInfo } from '../shared/threads'
import type { Thread } from '../shared/types'

export type Placement = { info: ThreadInfo; newest: boolean }
export type Placements = ReadonlyMap<string, Placement[]>
export const noMarkers: Placements = new Map()

// Chunks and link metadata are plain data. Most branches (notably Messages)
// are shared by identity. Compare regenerated arrays and derived cards too.
export function sameData(a: unknown, b: unknown, depth = 0): boolean {
  if (Object.is(a, b)) return true
  // A deeply nested tool result should simply render again.
  if (
    depth > 16 ||
    !a ||
    !b ||
    typeof a !== 'object' ||
    typeof b !== 'object' ||
    Array.isArray(a) !== Array.isArray(b)
  )
    return false
  const keys = Object.keys(a)
  return (
    keys.length === Object.keys(b).length &&
    keys.every(
      (key) => Object.hasOwn(b, key) && sameData(Reflect.get(a, key), Reflect.get(b, key), depth + 1),
    )
  )
}

export function threadIndex(
  owner: Parameters<typeof threadsFor>[0],
  t: Thread,
  previous = noMarkers,
): Placements {
  const threads = threadsFor(owner, t)
  if (!threads.length) return noMarkers
  const map = new Map<string, Placement[]>()
  const settled = t.rows.findLastIndex(
    (r) => r.role === 'assistant' && !r.pending && !r.commentary && !r.stopped && !!r.text.trim(),
  )
  for (const info of threads) {
    const m = anchoredAt(t.rows, info.row)
    if (m) map.set(m.id, [...(map.get(m.id) ?? []), { info, newest: t.rows.lastIndexOf(m) >= settled }])
  }
  if (!map.size) return noMarkers
  let changed = map.size !== previous.size
  for (const [id, items] of map) {
    const prior = previous.get(id)
    if (prior && sameData(items, prior)) map.set(id, prior)
    else changed = true
  }
  return changed ? map : previous
}
