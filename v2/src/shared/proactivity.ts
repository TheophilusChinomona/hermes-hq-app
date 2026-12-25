// The words and choices of the Proactivity card, as the iPhone card has them.
import { atLeast, type CheckItem, type CheckOverview, type CheckStatus } from './checkins'
import { language, uiText } from './localization'

/** What the card needs beside the settings page's own status. */
export type CheckLive = {
  tasks: number
  finds: number
  open: number
  /** A check-in is running now. */
  checking: boolean
  /** Quiet hours are on now. */
  quiet: boolean
  /** The gateway says itself whether a check-in is coming. Older ones leave it out. */
  saysNext: boolean
  /** The plugin lists its offered tasks itself. An older one leaves them in the chat. */
  listsTasks?: boolean
  /** When chats were last read. */
  read?: string
  trouble?: { job: string; kind: string }
  /** The answer to turning it on: the first look through recent chats has started. */
  firstScan?: boolean
}

/** What the main process says when the plugin is missing, so the card can offer it. */
export const notInstalled = 'Install the Proactivity plugin for this Bot to use check-ins.'

const fill = (key: string, ...values: string[]) => {
  let at = 0
  return uiText(key).replace(/%(?:(\d)\$)?@/g, (_, n?: string) => values[n ? Number(n) - 1 : at++] ?? '')
}
const twoDigits = (n: number) => String(n).padStart(2, '0')

/** "08:00" as "8:00 AM", or as this Mac's own clock shows it. */
export function clockWords(time: string, locale?: string) {
  const match = /^\s*(\d{1,2}):(\d{1,2})\s*$/.exec(time)
  if (!match || +match[1] > 23 || +match[2] > 59) return time
  return new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' })
    .format(Date.UTC(2026, 0, 5, +match[1], +match[2]))
    .replace(/ /g, ' ')
}

/** The gateway's clock: its named zone, UTC, the offset in its next check-in, or this Mac's. */
export function gatewayZone(status: Pick<CheckStatus, 'zone' | 'next'>): string | undefined {
  const works = (timeZone: string) => {
    try {
      new Intl.DateTimeFormat('en', { timeZone })
      return true
    } catch {
      return false
    }
  }
  if (status.zone.includes('/') && works(status.zone)) return status.zone
  if (/^(?:UTC|GMT)$/i.test(status.zone)) return 'UTC'
  const offset = /(?:(Z)|([+-])(\d{2}):?(\d{2}))$/i.exec(status.next.includes('T') ? status.next : '')
  if (offset?.[1]) return 'UTC'
  const named = offset && offset[2] + offset[3] + ':' + offset[4]
  return named && works(named) ? named : undefined
}

function wall(at: number, timeZone?: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
    })
      .formatToParts(at)
      .map(({ type, value }) => [type, Number(value)]),
  )
  return {
    day: Date.UTC(parts.year, parts.month - 1, parts.day) / 86400000,
    time: twoDigits(parts.hour) + ':' + twoDigits(parts.minute),
  }
}
function dayWords(days: number, day: number, time: string, join: 'comma' | 'at', locale?: string) {
  const clock = clockWords(time, locale)
  if (days <= 0) return fill(join === 'at' ? 'today at %@' : 'today, %@', clock)
  if (days === 1) return fill(join === 'at' ? 'tomorrow at %@' : 'tomorrow, %@', clock)
  const name = new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' }).format(day * 86400000)
  return fill(join === 'at' ? '%1$@ at %2$@' : '%1$@, %2$@', name, clock)
}

/** "today, 1:00 PM", "tomorrow, 8:00 AM" or "Monday, 8:00 AM" on the gateway's clock. */
export function dayAndTime(
  at: number,
  now: number,
  zone?: string,
  join: 'comma' | 'at' = 'comma',
  locale?: string,
) {
  const there = wall(at, zone)
  return dayWords(there.day - wall(now, zone).day, there.day, there.time, join, locale)
}

/** The next check-in in words, or nothing when none is due. An older gateway leaves it to be worked out. */
export function nextWords(status: CheckStatus, now = Date.now(), locale?: string): string | undefined {
  const { settings } = status
  if (settings.autonomy_mode === 'observe') return
  const zone = gatewayZone(status)
  const at = Date.parse(status.next)
  if (at > now - 60000) return dayAndTime(at, now, zone, 'comma', locale)
  if (status.live?.saysNext) return
  const here = wall(now, zone)
  const times = [
    settings.morning_checkin && settings.checkin_time,
    settings.midday_checkin && settings.midday_time,
  ]
    .filter((time): time is string => typeof time === 'string' && /^\d{2}:\d{2}$/.test(time))
    .sort()
  for (let days = 0; days < 8; days++) {
    // Day 0 of the epoch was a Thursday.
    const weekday = (here.day + days + 4) % 7
    if (settings.checkin_days === 'weekdays' && (weekday === 0 || weekday === 6)) continue
    const time = times.find((item) => days > 0 || item > here.time)
    if (time) return dayWords(days, here.day + days, time, 'comma', locale)
  }
}

export function pausedWords(status: CheckStatus, now = Date.now(), locale?: string) {
  const until = Date.parse(String(status.settings.paused_until))
  if (!(until > now)) return
  const zone = gatewayZone(status)
  const there = wall(until, zone)
  if (there.day - wall(now, zone).day === 1 && there.time === '00:00') return uiText('Paused until tomorrow')
  return fill('Paused until %@', dayAndTime(until, now, zone, 'comma', locale))
}

function troubleWords({ job, kind }: { job: string; kind: string }) {
  if (kind === 'unsupported') return uiText('This Hermes can’t run scheduled jobs')
  return uiText(
    (
      {
        midday: 'Hermes refused the midday timer',
        evening: 'Hermes refused the night-before timer',
        radar: 'Hermes refused the daytime heads-up timer',
      } as Record<string, string>
    )[job] ?? 'Hermes refused the morning timer',
  )
}

/** The card's one status line, in the iPhone's order. */
export function statusLine(
  status: CheckStatus,
  busy: boolean,
  now = Date.now(),
  locale?: string,
): { text: string; tone?: 'warning' } {
  const { settings, live } = status
  if (live?.trouble) return { text: troubleWords(live.trouble), tone: 'warning' }
  if (live?.checking || busy) return { text: uiText('Checking in now…') }
  const paused = pausedWords(status, now, locale)
  if (paused) return { text: paused }
  if (settings.autonomy_mode === 'observe') return { text: uiText('Keeping track quietly') }
  if (settings.finds_go_to === 'page' && atLeast(status.version, '0.8.0-beta.1'))
    return { text: uiText('Only on the Proactivity page') }
  const next = nextWords(status, now, locale)
  if (live?.quiet) {
    const until = fill('Quiet until %@', clockWords(String(settings.quiet_end), locale))
    return { text: next ? until + ' · ' + fill('Next %@', next) : until }
  }
  if (next) return { text: fill('Next check-in %@', next) }
  if (
    !settings.morning_checkin &&
    !settings.midday_checkin &&
    (settings.evening_lookahead || (Number(settings.live_radar_hours) > 0 && settings.scout_tools_enabled))
  )
    return { text: uiText('Heads-ups only') }
  return { text: uiText('No check-in scheduled') }
}

/** "First check-in tomorrow at 8:00 AM." once it is on. */
export function turnedOnWords(status: CheckStatus, name: string, now = Date.now(), locale?: string) {
  const at = Date.parse(status.next)
  const first =
    status.settings.autonomy_mode !== 'observe' && at > now
      ? fill('First check-in %@.', dayAndTime(at, now, gatewayZone(status), 'at', locale))
      : fill('On for %@.', name)
  return status.live?.firstScan
    ? first + ' ' + uiText('It’s reading your recent chats now. Nothing is sent.')
    : first
}

/** "0 of 1 nudges today", or suggestions when finds do not go to the chat. */
export function usageWords({ used, budget, metric }: CheckStatus) {
  const kind = metric === 'nudges' ? 'nudge' : 'suggestion'
  if (budget !== undefined)
    return fill(
      kind === 'nudge' ? '%1$@ of %2$@ nudges today' : '%1$@ of %2$@ suggestions today',
      String(used),
      String(budget),
    )
  if (used === 1) return uiText(kind === 'nudge' ? '1 nudge today' : '1 suggestion today')
  return fill(kind === 'nudge' ? '%@ nudges today' : '%@ suggestions today', String(used))
}

/** "Chats scanned 5m ago". */
export function scannedWords(read: string | undefined, now = Date.now()) {
  const seconds = Math.floor((now - Date.parse(read || '')) / 1000)
  if (Number.isNaN(seconds)) return uiText('No chats scanned yet')
  if (seconds < 60) return uiText('Chats scanned just now')
  const days = Math.floor(seconds / 86400)
  if (days === 1) return uiText('Chats scanned yesterday')
  if (seconds < 3600) return fill('Chats scanned %@m ago', String(Math.floor(seconds / 60)))
  return seconds < 86400
    ? fill('Chats scanned %@h ago', String(Math.floor(seconds / 3600)))
    : fill('Chats scanned %@d ago', String(days))
}

/** Offered tasks first, then finds with the most urgent on top, then open items. */
export function cardItems({ items }: CheckOverview, handled: (id: string) => boolean = () => false) {
  const of = (kind: CheckItem['kind']) => items.filter((item) => item.kind === kind)
  return [
    ...of('task').filter((item) => !handled(item.id)),
    ...of('offer').sort((a, b) => (b.tier ?? 0) - (a.tier ?? 0)),
    ...of('loop'),
  ]
}

/** How many wait on the person, and how many are only being tracked. */
export function cardCounts({ status, items }: CheckOverview, handled: (id: string) => boolean = () => false) {
  const listed = (kind: CheckItem['kind']) => items.filter((item) => item.kind === kind)
  const gone = listed('task').filter((item) => handled(item.id)).length
  const { tasks = 0, finds = 0, open = 0 } = status.live ?? {}
  return {
    waiting: Math.max(tasks + finds - gone, listed('task').length - gone + listed('offer').length),
    open: Math.max(open, listed('loop').length),
  }
}

export const rowLimit = (size: string) =>
  size === 'small' || size === 'mini' ? 1 : size === 'wide' || size === 'banner' ? 3 : 5

export type RowAction = 'start' | 'done' | 'helpful' | 'open'
export type RowLook = {
  action: RowAction
  icon: string
  tone: 'waiting' | 'info' | 'overdue' | 'quiet'
  detail: string
}

/** What a row shows and the one thing its button does. */
export function rowLook(item: CheckItem, zone?: string, now = Date.now(), locale?: string): RowLook {
  const info = item.info ?? {}
  if (item.kind === 'task')
    return {
      action: 'start',
      icon: info.icon || 'lightbulb',
      tone: 'waiting',
      detail: info.source || info.pitch || '',
    }
  if (item.kind === 'offer') {
    const icon =
      (
        {
          deadline: 'calendar',
          calendar: 'calendar',
          meeting_prep: 'calendar',
          followup: 'followup',
          waiting_on: 'followup',
          stale_waiting: 'followup',
          prepared_draft: 'draft',
          draft: 'draft',
          research: 'research',
          compare: 'research',
        } as Record<string, string>
      )[(info.category || '').toLowerCase()] ?? 'lightbulb'
    return {
      action: item.draft ? 'open' : item.sent ? 'helpful' : 'done',
      icon,
      tone: item.urgent ? 'waiting' : 'info',
      detail: item.urgent
        ? uiText('Time-sensitive')
        : item.sent
          ? uiText('Sent to chat')
          : info.why || info.summary || uiText('Waiting for you'),
    }
  }
  const due = Date.parse(item.due || '')
  if (due < now) return { action: 'done', icon: 'overdue', tone: 'overdue', detail: uiText('Overdue') }
  const kind = (info.kind || 'commitment').toLowerCase()
  const detail = due
    ? fill('Due %@', dayAndTime(due, now, zone, 'comma', locale))
    : info.who
      ? kind === 'waiting_on'
        ? fill('Waiting on %@', info.who)
        : info.who
      : kind === 'waiting_on'
        ? uiText('Waiting on someone')
        : kind === 'followup'
          ? uiText('Follow-up')
          : kind === 'commitment'
            ? uiText(info.owner === 'bot' ? 'Bot follow-up' : 'Open promise')
            : info.detail || ''
  return { action: 'done', icon: 'open', tone: 'quiet', detail }
}

export function actionTitle(action: RowAction) {
  // “Helpful” also names a Bot’s personality, which has its own translation.
  if (action === 'helpful') return language === 'en' ? 'Helpful' : uiText('This was helpful')
  return uiText({ start: 'Start', done: 'Done', open: 'Open' }[action])
}
