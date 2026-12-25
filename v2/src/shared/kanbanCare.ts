import { uiText } from './localization'

/** One of Hermes' own warnings about a card. */
export type CardProblem = {
  severity: 'warning' | 'error'
  title: string
  detail: string
  count: number
  actions: { kind: 'reclaim' | 'unblock' | 'cli_hint'; label: string; command?: string }[]
}
type Care = {
  status: string
  assignee?: string | null
  blockKind?: string
  startedAt?: number | null
  /** The board's default Bot. Empty when it has none, missing when that could not be read. */
  fallback?: string
}

export function blockReason(kind?: string) {
  switch (kind) {
    case 'needs_input':
      return uiText('Needs your input')
    case 'dependency':
      return uiText('Waiting on another task')
    case 'capability':
      return uiText('Missing a tool or skill')
    case 'transient':
      return uiText('Will try again')
    default:
      return uiText('Needs you')
  }
}

export const wontRun = (card: Care) => card.status === 'ready' && !card.assignee && card.fallback === ''

/** Units spelled out, as the iPhone's card page: "Just started", "12 min", "3 hr", "2 days". */
export function runningFor(started?: number | null, now = Date.now()) {
  if (!started) return ''
  const seconds = Math.max(0, now / 1000 - started)
  if (seconds < 60) return uiText('Just started')
  if (seconds < 3600) return uiText('%@ min').replace('%@', String(Math.floor(seconds / 60)))
  if (seconds < 86400) return uiText('%@ hr').replace('%@', String(Math.floor(seconds / 3600)))
  const days = Math.floor(seconds / 86400)
  return days === 1 ? uiText('1 day') : uiText('%@ days').replace('%@', String(days))
}

/** The board card's own line: why it waits, that it will never start, or how long it has run. */
export function cardLine(card: Care, now = Date.now()): { text: string; alert: boolean } | undefined {
  if (card.status === 'blocked') return { text: blockReason(card.blockKind), alert: true }
  if (wontRun(card)) return { text: uiText('No one assigned, won’t run'), alert: true }
  if (card.status !== 'running') return
  const time = runningFor(card.startedAt, now)
  return {
    alert: false,
    text:
      time && now / 1000 - (card.startedAt || 0) >= 60
        ? uiText('Running %@').replace('%@', time)
        : uiText('Running'),
  }
}
