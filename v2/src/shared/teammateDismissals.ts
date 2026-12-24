import { record, string } from './identity'

// The iPhone and iPad setting of the same name: a delivery ID, the state it was dismissed in, and when (Unix
// seconds). Shared through the gateway, so a row put away on one device stays away on the others.
export const teammateDismissalsKey = 'hermes.teammate-waits.dismissed.v2'
type Dismissals = Record<string, { state: string; at: number }>
const limit = 256

function read(value: unknown): Dismissals {
  return Object.fromEntries(
    Object.entries(record(value)).flatMap(([id, entry]) => {
      const { state, at } = record(entry)
      return id && string(state)
        ? [[id, { state: string(state), at: typeof at === 'number' && Number.isFinite(at) ? at : 0 }]]
        : []
    }),
  )
}

/** Keeps both devices' rows. The newer dismissal of one row wins, the other device on a tie. */
export function mergeTeammateDismissals(local: unknown, remote: unknown): Dismissals {
  const merged = read(local)
  for (const [id, entry] of Object.entries(read(remote)))
    if (!Object.hasOwn(merged, id) || entry.at >= merged[id].at) merged[id] = entry
  const rows = Object.entries(merged)
  if (rows.length <= limit) return merged
  return Object.fromEntries(
    rows.sort(([a, x], [b, y]) => y.at - x.at || (a < b ? -1 : 1)).slice(0, limit),
  )
}

export function dismissTeammates(value: unknown, rows: { id: string; state: string }[], now = Date.now()) {
  return mergeTeammateDismissals(
    value,
    Object.fromEntries(rows.map(({ id, state }) => [id, { state, at: now / 1000 }])),
  )
}

/** A dismissed row comes back once its state changes. */
export function teammateDismissed(value: unknown, row: { id: string; state: string }) {
  const known = record(value)
  return Object.hasOwn(known, row.id) && record(known[row.id]).state === row.state
}
