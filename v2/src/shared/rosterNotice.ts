import { listTime } from './listTime'
import { uiText } from './localization'
import type { BotActivity, BotKind } from './botView'

/** A list that is still loading after this long says so. */
export const slowAfter = 5000

const raw = /Error Domain|NSURLError|RPCError|GatewayFailure|HTTP |Traceback|[{<]|0x|\d{3,}|^Reconnecting to /
/** An error's own words when they were written for a person. A code, a status or a dump is never shown. */
export function plainReason(error?: string) {
  const text = error?.trim() ?? ''
  if (text.length < 4 || text.length > 200 || !text.includes(' ') || raw.test(text)) return
  return /^\p{Lu}/u.test(text) && /[.!?…]$/.test(text) ? text : undefined
}

/** What the list says while a refresh failed and the last good rows are still on show. */
export function staleNote(waiting: boolean, updated?: number, now = Date.now()) {
  const lead = waiting ? uiText('Waiting for your gateway.') : uiText('Can’t refresh bots.')
  const rows = updated
    ? uiText('Showing the list from %@.').replace('%@', () => listTime(updated, now))
    : uiText('Showing the last list.')
  return lead + ' ' + rows
}

/** The gateway answered, and it has no Bots at all. Setup says so, since the list needs at least one. */
export const noBotsYet = (error?: string) => /^No Bots (?:found|are available on)\b/i.test(error ?? '')

export type RosterEmpty = 'groups' | 'hidden'
/** Why the Bots list has nothing to show, when a filter or a search is not the reason. */
export function rosterEmpty(list: {
  bots: { members?: string[]; hidden?: boolean }[]
  /** Rows of linked Bots and of other gateways, which are listed here too. */
  others: number
  kind: BotKind
  activity: BotActivity
  hiddenOpen: boolean
}): RosterEmpty | undefined {
  if (list.others || list.activity !== 'all') return
  const rooms = list.bots.filter((b) => b.members)
  if (list.kind === 'groups') return rooms.length ? undefined : 'groups'
  const own = list.bots.filter((b) => !b.members)
  if (list.kind === 'all' && rooms.some((b) => !b.hidden)) return
  return own.length && own.every((b) => b.hidden) && !list.hiddenOpen ? 'hidden' : undefined
}

// When this window last read the roster, for the note above rows that are no longer fresh.
let fresh: { gateway?: string; at: number } | undefined
export const noteRoster = (gateway?: string, at = Date.now()) => {
  fresh = { gateway, at }
}
export const rosterRead = (gateway?: string) => (fresh && fresh.gateway === gateway ? fresh.at : undefined)
