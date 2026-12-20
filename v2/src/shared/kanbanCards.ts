import type { Thread } from './types'

// A small, read-only projection. The Kanban task page owns all edits.
export type ChatCard = {
  board: string
  id: string
  sessionId: string
  title: string
  status: 'running' | 'review' | 'ready' | 'todo' | 'scheduled'
  assignee?: string | null
  startedAt?: number | null
  createdAt?: number | null
  waitingOn?: string
}

export const cardRunning = (card: ChatCard) => card.status === 'running' || card.status === 'review'
const rank = { running: 0, review: 1, ready: 2, todo: 3, scheduled: 3 }
const start = (card: ChatCard) => card.startedAt ?? card.createdAt ?? 0

export function indexCards(rows: ChatCard[]) {
  const cards = rows.filter((c) => c.sessionId && Object.hasOwn(rank, c.status) &&
    (rank[c.status] < 3 || c.assignee))
  cards.sort((a, b) => rank[a.status] - rank[b.status] || start(a) - start(b) ||
    a.id.localeCompare(b.id) || a.board.localeCompare(b.board))
  return { cards, running: new Set(cards.filter(cardRunning).map((c) => c.sessionId)) }
}

export type CardIndex = ReturnType<typeof indexCards>
type ChatIds = Pick<Thread, 'sid' | 'storedId' | 'requested'>

export function chatWorking(index: CardIndex, thread?: ChatIds, ...ids: (string | null | undefined)[]) {
  return [thread?.sid, thread?.storedId, thread?.requested, ...ids].some((id) => !!id && index.running.has(id))
}

export function cardsFor(index: CardIndex, t: ChatIds) {
  return index.cards.filter((c) => [t.sid, t.storedId, t.requested].includes(c.sessionId))
}

export function cardSummary(cards: ChatCard[]) {
  const running = cards.filter(cardRunning).length
  const waiting = cards.length - running
  return [running && running + ' running', waiting && waiting + ' waiting'].filter(Boolean).join(' · ')
}

export function cardLine(card: ChatCard, name: string, now: number) {
  if (!cardRunning(card)) {
    const parent = card.status === 'todo' && card.waitingOn?.trim().replace(/\s+/g, ' ')
    if (!parent) return 'Waiting to start'
    const chars = Array.from(parent)
    return 'Waiting on ' + (chars.length > 60 ? chars.slice(0, 59).join('') + '…' : parent)
  }
  const label = (name ? name + ' · ' : '') + 'Running'
  if (!card.startedAt || card.startedAt < 0) return label
  const seconds = Math.max(0, Math.floor(now / 1000 - card.startedAt))
  const minutes = Math.floor(seconds / 60) % 60
  const hours = Math.floor(seconds / 3600)
  const elapsed = hours ? hours + 'h' + (minutes ? ' ' + minutes + 'm' : '')
    : seconds >= 60 ? minutes + 'm' : seconds + 's'
  return label + ' ' + elapsed
}
