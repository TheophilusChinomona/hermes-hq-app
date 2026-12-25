import type { Message } from './types'

/** The bubbles of queued messages, in the queue's order. Every other row keeps its place. */
export function orderQueued(rows: Message[], queue: string[]) {
  const mine = (row: Message) => row.delivery === 'queued' && !!row.run && queue.includes(row.run)
  const sorted = rows.filter(mine).sort((a, b) => queue.indexOf(a.run!) - queue.indexOf(b.run!))
  if (rows.filter(mine).every((row, i) => row === sorted[i])) return rows
  let next = 0
  return rows.map((row) => (mine(row) ? sorted[next++] : row))
}
/** Edited words whose message has already gone. They join the message box, above what it holds. */
export function editedOver(edited: string, draft: string) {
  if (!edited.trim()) return draft
  return draft.trim() ? edited.trimEnd() + '\n' + draft : edited
}
