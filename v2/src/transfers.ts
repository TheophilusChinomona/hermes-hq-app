import { create } from 'zustand'

export type Transfer = { id: string; name?: string; received?: number; total?: number; late?: boolean }

// Downloads this window is waiting for. The file viewer draws its own. A save or a share
// from a menu shows in a small bar once it takes a moment.
export const useTransfers = create<{ rows: Transfer[] }>(() => ({ rows: [] }))
const change = (id: string, patch: Partial<Transfer>) =>
  useTransfers.setState((s) =>
    s.rows.some((row) => row.id === id)
      ? { rows: s.rows.map((row) => (row.id === id ? { ...row, ...patch } : row)) }
      : s,
  )

let listening = false
function listen() {
  if (listening) return
  listening = true
  window.hq.listen((event) => {
    if (event.kind === 'transfer') change(event.id, { received: event.received, total: event.total })
  })
}
export const newTransfer = () => crypto.randomUUID()

/**
 * Runs one download under `id`. Resolves to nothing when the person cancelled it.
 * Work in two parts calls `next` between them, so a cancel there isn't lost.
 */
export async function follow<T>(
  id: string,
  work: (id: string, next: () => void) => Promise<T>,
  name?: string,
): Promise<T | undefined> {
  listen()
  useTransfers.setState((s) => ({ rows: [...s.rows, { id, name }] }))
  const late = setTimeout(() => change(id, { late: true }), 500)
  try {
    return await work(id, () => {
      if (stopped.has(id)) throw Error('Cancelled')
      // The next part starts from nothing. A Save panel may be open before it reads a byte.
      change(id, { received: undefined, total: undefined })
    })
  } catch (error) {
    if (stopped.has(id)) return undefined
    throw error
  } finally {
    clearTimeout(late)
    stopped.delete(id)
    useTransfers.setState((s) => ({ rows: s.rows.filter((row) => row.id !== id) }))
  }
}
const stopped = new Set<string>()
export function cancelTransfer(id: string) {
  if (!useTransfers.getState().rows.some((row) => row.id === id)) return
  stopped.add(id)
  // One that has already finished ignores this and is delivered as usual.
  void window.hq.call('cancelTransfer', { id }).catch(() => {})
}

/** Whether bytes are on their way. Choosing where to save, or a finished file, is not a download. */
export const arriving = ({ received, total, late }: Transfer) =>
  !!late && received !== undefined && received !== total

/** "40%", or how much has arrived when the gateway doesn't say how long the file is. */
export function transferAmount(
  { received, total }: Pick<Transfer, 'received' | 'total'>,
  size: (bytes: number) => string,
) {
  if (!received) return ''
  return total ? Math.min(100, Math.floor((received / total) * 100)) + '%' : size(received)
}
