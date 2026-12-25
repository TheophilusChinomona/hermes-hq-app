import { browserURL } from './browser'
import { record, string } from './identity'
import { validWatchId } from './watch'

/** One bot's browser as the bot list needs it: never the page address, only its host. */
export type BrowserActivity = {
  id: string
  profile: string
  driver: string
  host?: string
  asking: boolean
  /** What the bot asked for, on one line. A changed ask is a new one. */
  ask?: string
  control: 'bot' | 'person' | 'waiting'
  active: boolean
  agentAt: number
}

function pageHost(raw: unknown) {
  const url = browserURL(string(raw).slice(0, 4096))
  return url ? new URL(url).hostname.replace(/^www\./, '') || undefined : undefined
}

// The browser add-on publishes every bot's browsers in one list.
export function browserActivity(packet: unknown, now = Date.now()): BrowserActivity[] | undefined {
  const data = record(packet)
  if (data.schema !== 'dispatch-browser.list.v3' || !Array.isArray(data.browsers)) return
  return data.browsers
    .slice(0, 64)
    .map(record)
    .flatMap((row) => {
      const profile = string(row.profile)
      const id = row.id
      if (!validWatchId(id) || !profile || profile.length > 128) return []
      const ask = string(row.ask).trim().replace(/\s+/g, ' ').slice(0, 200)
      const history = Array.isArray(row.session_ids)
        ? row.session_ids.filter((id): id is string => typeof id === 'string' && !!id && id.length <= 512)
        : []
      const agentAt = typeof row.agent_at === 'number' && Number.isFinite(row.agent_at) ? row.agent_at : 0
      return [
        {
          id,
          profile,
          driver: string(row.session_id).slice(0, 512) || history.at(-1) || '',
          host: pageHost(row.url),
          asking: !!ask,
          ...(ask ? { ask } : {}),
          control: row.control === 'person' || row.control === 'waiting' ? row.control : 'bot',
          active:
            typeof row.active === 'boolean'
              ? row.active
              : Number(row.busy) > 0 || (agentAt > 0 && now / 1000 - agentAt < 90),
          agentAt,
        } satisfies BrowserActivity,
      ]
    })
}

/** The browser a bot's row speaks for: its own Bot Chat's, or any that needs the person. */
export function rowBrowser(rows: BrowserActivity[], profile: string, own: string[]) {
  return rows
    .filter(
      (row) =>
        row.profile === profile &&
        (row.asking || row.control !== 'bot' || !own.length || own.includes(row.driver)),
    )
    .sort((a, b) => b.agentAt - a.agentAt)[0]
}

export const browserInUse = (row: BrowserActivity) => row.active || row.asking || row.control !== 'bot'
/** A chat's browser goes by its live id, or by the one Hermes saved it under. */
export const chatIds = (t?: { sid?: string; storedId?: string; requested?: string }) =>
  [t?.sid, t?.storedId, t?.requested].filter((id): id is string => !!id)

/** The browser this chat drives. Between two browser calls it is still browsing for the turn, so the one
 * already shown stays until the turn ends. The bot's other chats say nothing here. */
export function chatBrowser(
  rows: readonly BrowserActivity[],
  profile: string,
  ids: readonly string[],
  showing: string | undefined,
  running: boolean,
) {
  const mine = rows
    .filter((row) => row.profile === profile && ids.includes(row.driver))
    .sort((a, b) => b.agentAt - a.agentAt)
  return mine.find(browserInUse) ?? (running ? mine.find((row) => row.id === showing) : undefined)
}
