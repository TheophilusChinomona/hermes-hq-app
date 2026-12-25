import { record } from './identity'
import { runKind, visibleSource, type SessionOrigin } from './sessionVisibility'

// The Sessions list the OpenClaw way: the gateway's own groups, then chats by kind, with snoozed chats at the foot.
// Same sections, order and names as the iPhone and iPad list.
export type ClawZone = 'other' | 'messages' | 'groups' | 'coding'
export type ClawFacts = {
  zone: ClawZone
  group?: string
  repo?: string
  branch?: string
  host?: string
  wakeAt?: number
  // The chat it was started or forked from.
  parent?: string
}
export const clawGroupings = ['zones', 'flat', 'recent', 'repo', 'agent'] as const
export type ClawGrouping = (typeof clawGroupings)[number]
export const clawGroupingTitles: Record<ClawGrouping, string> = {
  zones: 'Kind',
  flat: 'Sessions',
  recent: 'Recent',
  repo: 'Repo',
  agent: 'Agent',
}
export const clawGrouping = (value: unknown): ClawGrouping =>
  clawGroupings.find((id) => id === value) ?? 'zones'

export function clawFacts(row: unknown): ClawFacts | undefined {
  const facts = record(row).claw
  return facts && typeof facts === 'object' ? (facts as ClawFacts) : undefined
}
export const snoozedUntil = (row: unknown, now = Date.now()) => {
  const at = clawFacts(row)?.wakeAt ?? 0
  return at > now ? at : undefined
}
// The gateway sends snoozed chats with the rest. They wait in the full list, so Running, Unread and the other filters
// leave them out, as the iPhone's status runs do. Archived shows everything it has.
export const waitsInSnoozed = (row: unknown, filter: string, search: string) =>
  !search && filter !== 'all' && filter !== 'archived' && !!snoozedUntil(row)
// Job runs always have their fold at the foot of an OpenClaw list. Other background runs follow the Show setting.
export const listedSource = (
  row: SessionOrigin,
  sources: { outside?: boolean; runs?: boolean } | undefined,
  sectioned: boolean,
) => visibleSource(row, sources) || (sectioned && runKind(row) === 'scheduled')
// A long branch keeps both ends.
const branchShown = (branch: string) => {
  const letters = [...branch]
  return letters.length > 24 ? letters.slice(0, 11).join('') + '…' + letters.slice(-11).join('') : branch
}
// "press ⎇ covers · studio-mac": where a coding chat works.
export function codingPlace(row: unknown) {
  const facts = clawFacts(row)
  if (facts?.zone !== 'coding') return ''
  const place = [facts.repo, facts.branch && '⎇ ' + branchShown(facts.branch)].filter(Boolean).join(' ')
  return [place, facts.host].filter(Boolean).join(' · ')
}

const mainKey = /^(?:main|agent:[^:]+:main)$/
// The name of the chat a side chat branched from, when this list knows it.
export function cameFrom(row: unknown, titles: ReadonlyMap<string, string>, forked?: string) {
  const parent = clawFacts(row)?.parent ?? forked
  if (!parent) return ''
  return titles.get(parent)?.trim() || (mainKey.test(parent) ? 'Main chat' : '')
}

export type ClawGroupName = { id: string; name: string }
export type ClawListEntry = {
  row: SessionOrigin
  time: number
  bot: { id: string; name: string }
  main?: boolean
  pinned?: boolean | null
  waiting?: boolean
  archived?: boolean
}
export type ClawSection<T> = {
  id: string
  title: string
  entries: T[]
  // Closed until opened: the gateway's groups, Coding, Snoozed and the job runs.
  closed?: boolean
  group?: ClawGroupName
}

function daysAgo(time: number, today: string, day: (time: number) => string) {
  if (!time || !Number.isFinite(new Date(time).getTime())) return Infinity
  return Math.round((Date.parse(today) - Date.parse(day(time))) / 86400000)
}

// `entries` arrive in the order the view sorted them. `day` gives a calendar day as yyyy-mm-dd.
export function clawSections<T extends ClawListEntry>(
  entries: T[],
  options: {
    grouping: ClawGrouping
    groups: ClawGroupName[]
    day: (time: number) => string
    now?: number
    // Recent has day parts only while the list follows time.
    byTime?: boolean
    // The date Recent goes by, when the list follows something other than the last activity.
    timeOf?: (entry: T) => number
  },
): ClawSection<T>[] {
  const { grouping, groups, day, now = Date.now(), byTime = true, timeOf = (e) => e.time } = options
  const out: ClawSection<T>[] = []
  const add = (id: string, title: string, rows: T[], extra: Partial<ClawSection<T>> = {}) => {
    if (rows.length) out.push({ id, title, entries: rows, ...extra })
  }
  const runs = entries.filter((e) => runKind(e.row) && !e.main)
  const chats = entries.filter((e) => !runKind(e.row) || e.main)
  const asleep = (e: T) => !e.main && !e.archived && !!snoozedUntil(e.row, now)
  const needs = chats.filter((e) => e.waiting && !e.archived && !asleep(e))
  const left = chats.filter((e) => !needs.includes(e))
  const side = left.filter((e) => !e.main && !asleep(e))
  const pinned = side.filter((e) => e.pinned && !e.archived)
  const rest = side.filter((e) => !pinned.includes(e))
  add('needs', 'Needs you', needs)
  add(
    'main',
    '',
    left.filter((e) => e.main),
  )
  add('pinned', 'Pinned', pinned)
  if (grouping === 'zones') {
    const grouped = new Set<T>()
    const seen = new Set<string>()
    for (const group of groups) {
      if (seen.has(group.id)) continue
      seen.add(group.id)
      // A group holds its pinned chats too. They are in Pinned as well.
      const members = side.filter((e) => [group.id, group.name].includes(clawFacts(e.row)?.group ?? ''))
      for (const e of members) grouped.add(e)
      add('group:' + group.id, group.name, members, { closed: true, group })
    }
    const zone = (id: ClawZone) =>
      rest.filter((e) => !grouped.has(e) && (clawFacts(e.row)?.zone ?? 'other') === id)
    add('side', 'Side chats', zone('other'))
    add('messages', 'Messages', zone('messages'))
    add('groups', 'Groups', zone('groups'))
    add('coding', 'Coding', zone('coding'), { closed: true })
  } else if (grouping === 'recent' && byTime) {
    const today = day(now)
    const parts: [string, string, T[]][] = [
      ['today', 'Today', []],
      ['yesterday', 'Yesterday', []],
      ['week', 'This Week', []],
      ['older', 'Older', []],
    ]
    for (const e of rest) {
      const days = daysAgo(timeOf(e), today, day)
      parts[days <= 0 ? 0 : days === 1 ? 1 : days < 7 ? 2 : 3][2].push(e)
    }
    for (const [id, title, rows] of parts) add(id, title, rows)
  } else if (grouping === 'repo') {
    const repos = new Map<string, T[]>()
    const loose: T[] = []
    for (const e of rest) {
      const repo = clawFacts(e.row)?.repo
      if (repo) repos.set(repo, [...(repos.get(repo) ?? []), e])
      else loose.push(e)
    }
    for (const repo of [...repos.keys()].sort((a, b) =>
      a.localeCompare(b, undefined, { sensitivity: 'base' }),
    ))
      add('repo:' + repo, repo, repos.get(repo)!)
    add('side', 'Side chats', loose)
  } else if (grouping === 'agent') {
    const bots = new Map<string, T[]>()
    for (const e of rest) bots.set(e.bot.id, [...(bots.get(e.bot.id) ?? []), e])
    const newest = (rows: T[]) => Math.max(...rows.map((e) => e.time || 0))
    for (const [id, rows] of [...bots].sort(([, a], [, b]) => newest(b) - newest(a)))
      add('agent:' + id, rows[0].bot.name, rows)
  } else add('side', 'Side chats', rest)
  add('snoozed', 'Snoozed', left.filter(asleep), { closed: true })
  add('automations', 'Automation sessions', runs, { closed: true })
  return out
}
// When the next snoozed chat comes back, so an open list can move it.
export function nextWake(rows: unknown[], now = Date.now()) {
  const times = rows.flatMap((row) => snoozedUntil(row, now) ?? [])
  return times.length ? Math.min(...times) : undefined
}
