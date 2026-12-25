import { language as shown, uiText } from './localization'
import { expression, readTiming, weekdayList } from './jobs'
import { cronWords, everyWords } from './schedule'

// Schedules as the iPhone reads and says them. The cron line stays the only thing that is saved.

const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const fill = (key: string, ...values: (string | number)[]) =>
  uiText(key).replace(/%(?:(\d)\$)?@/g, (_, at) => String(values[at ? Number(at) - 1 : 0] ?? ''))

/** The choices of the schedule menu, each with the line it starts from. */
export const schedulePresets = [
  { title: 'Daily', line: '0 9 * * *' },
  { title: 'Weekdays', line: '0 9 * * 1-5' },
  { title: 'Weekly', line: '0 9 * * 1' },
  { title: 'Monthly', line: '0 9 1 * *' },
  { title: 'Hourly', line: '0 * * * *' },
  { title: 'Every 15 minutes', line: '*/15 * * * *' },
] as const
export type SchedulePreset = (typeof schedulePresets)[number]['title']

const number = (text: string, low: number, high: number) =>
  /^\d+$/.test(text) && Number(text) >= low && Number(text) <= high ? Number(text) : undefined
function dayList(text: string) {
  const list = text.split(',').map((part) => number(part, 0, 7))
  return list.some((day) => day === undefined) ? undefined : [...new Set(list.map((day) => day! % 7))].sort()
}
export type Fields = { hour: number; minute: number; weekdays: number[]; day: number }
const usual: Fields = { hour: 9, minute: 0, weekdays: [1], day: 1 }
/** The time and day a line pins down. Anything else keeps `base`. */
export function scheduleFields(line = '', base = usual): Fields {
  const parts = line.trim().split(/\s+/)
  if (parts.length !== 5) return base
  return {
    minute: number(parts[0], 0, 59) ?? base.minute,
    hour: number(parts[1], 0, 23) ?? base.hour,
    day: number(parts[2], 1, 31) ?? base.day,
    weekdays: dayList(parts[4]) ?? base.weekdays,
  }
}
export function compose(preset: SchedulePreset, { hour, minute, weekdays, day }: Fields) {
  switch (preset) {
    case 'Daily':
      return `${minute} ${hour} * * *`
    case 'Weekdays':
      return `${minute} ${hour} * * 1-5`
    case 'Weekly':
      return `${minute} ${hour} * * ${weekdays.join(',')}`
    case 'Monthly':
      return `${minute} ${hour} ${day} * *`
    case 'Hourly':
      return `${minute} * * * *`
    case 'Every 15 minutes':
      return '*/15 * * * *'
  }
}
/** Which choice a line belongs to. */
export function presetOf(line = ''): SchedulePreset | undefined {
  if (line === '*/15 * * * *') return 'Every 15 minutes'
  const { frequency } = readTiming(line)
  return (
    {
      daily: 'Daily',
      weekdays: 'Weekdays',
      weekends: 'Weekly',
      weekly: 'Weekly',
      monthly: 'Monthly',
      hourly: 'Hourly',
    } as const
  )[frequency as 'daily']
}
/** A choice keeps the time and day already set. */
export function choosePreset(preset: SchedulePreset, current = '') {
  const own = schedulePresets.find((item) => item.title === preset)!.line
  return preset === 'Every 15 minutes' ? own : compose(preset, scheduleFields(current, scheduleFields(own)))
}
export const scheduleHours = [6, 8, 9, 12, 15, 17, 20]
export function atHour(line: string, hour: number) {
  const preset = presetOf(line)
  return preset && preset !== 'Hourly' && preset !== 'Every 15 minutes'
    ? compose(preset, { ...scheduleFields(line), hour, minute: 0 })
    : line
}

const ending = new RegExp(
  '(?:,?\\s+)(every\\s+(?:day|morning|afternoon|evening|night|weekday|weekend|week|month|hour|15\\s+minutes|' +
    'sunday|monday|tuesday|wednesday|thursday|friday|saturday)|daily|weekdays|weekends|weekly|monthly|hourly)' +
    '(?:\\s+at\\s+([0-9]{1,2})(?::([0-9]{2}))?(?:\\s*([ap])\\.?m\\.?)?)?[.!]?$',
  'i',
)
/** "Water the plants every evening at 7" as what to do and when. The words have to end the sentence. */
export function recurrence(text: string): { prompt: string; schedule: string } | undefined {
  const input = text.trim()
  const tail = input.slice(-120)
  const match = ending.exec(tail)
  if (!match) return
  const prompt = input.slice(0, input.length - match[0].length).trim()
  if (!prompt) return
  const unit = match[1].toLowerCase().split(/\s+/).at(-1)!
  if (['hour', 'hourly', 'minutes'].includes(unit))
    return match[2] ? undefined : { prompt, schedule: unit === 'minutes' ? '*/15 * * * *' : '0 * * * *' }
  const fields = { ...usual }
  let preset: SchedulePreset = 'Daily'
  if (unit.startsWith('weekday')) preset = 'Weekdays'
  else if (unit.startsWith('weekend')) {
    preset = 'Weekly'
    fields.weekdays = [0, 6]
  } else if (unit.startsWith('week')) preset = 'Weekly'
  else if (unit.startsWith('month')) preset = 'Monthly'
  else if (unit === 'afternoon') fields.hour = 15
  else if (unit === 'evening' || unit === 'night') fields.hour = 20
  else if (!['day', 'daily', 'morning'].includes(unit)) {
    preset = 'Weekly'
    fields.weekdays = [days.findIndex((day) => day.toLowerCase() === unit)]
  }
  if (match[2]) {
    let hour = Number(match[2])
    const minute = Number(match[3] || 0),
      half = match[4]?.toLowerCase()
    if (hour > 23 || minute > 59) return
    if (half) {
      if (hour < 1 || hour > 12) return
      hour = (hour % 12) + (half === 'p' ? 12 : 0)
    } else if (['afternoon', 'evening', 'night'].includes(unit) && hour >= 1 && hour <= 11) hour += 12
    Object.assign(fields, { hour, minute })
  }
  return { prompt, schedule: compose(preset, fields) }
}

/** A name for a job left without one: the start of what it does. */
export function suggestedName(prompt: string) {
  return Array.from(
    prompt
      .split(/[\r\n]+/)
      .join(' ')
      .trim(),
  )
    .slice(0, 50)
    .join('')
    .trim()
}

/** 9:00 AM, or 09:00, the way this Mac writes times. */
export function clockWords(hour: number, minute: number, language = '') {
  return new Intl.DateTimeFormat(language || undefined, {
    timeZone: 'UTC',
    hour: 'numeric',
    minute: '2-digit',
  }).format(Date.UTC(2001, 0, 1, hour, minute))
}
/** Mon, Wed and Fri, Monday first. */
function dayNames(list: number[], language: string) {
  const name = new Intl.DateTimeFormat(language || undefined, { timeZone: 'UTC', weekday: 'short' })
  return new Intl.ListFormat(language || undefined)
    .format(
      [...list]
        .sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7))
        .map((day) => name.format(Date.UTC(2023, 0, 1 + day))),
    )
    .replace(', and ', ' and ')
}
/** Sentences for unusual lines are written in English. One without a translation is left out rather than mixed in. */
function translated(words: string) {
  if (shown === 'en' || !words) return words
  const key = words.replace(/\d+/g, '%@'),
    found = uiText(key),
    values = words.match(/\d+/g) ?? []
  return found === key ? '' : found.replace(/%@/g, () => values.shift() ?? '')
}
/** The schedule as a sentence. Nothing when it cannot be said without losing part of it. */
export function scheduleWords(line = '', language = '') {
  const text = cleanSchedule(line)
  if (text === '*/15 * * * *') return uiText('Every 15 minutes')
  const timing = readTiming(text)
  if (!expression(timing)) return translated(cronWords(text) ?? '')
  const [hour, minute] = timing.time.split(':').map(Number)
  const at = clockWords(hour, minute, language)
  switch (timing.frequency) {
    case 'daily':
      return fill('Every day at %@', at)
    case 'weekdays':
      return fill('Weekdays at %@', at)
    case 'weekends':
      return fill('Weekends at %@', at)
    case 'monthly':
      return fill('Monthly on day %1$@ at %2$@', timing.day, at)
    case 'hourly':
      return minute
        ? fill('Every hour at :%@', String(minute).padStart(2, '0'))
        : uiText('At the top of every hour')
    case 'interval': {
      const words = everyWords(Number(timing.minutes) * 60_000) ?? '',
        count = /\d+/.exec(words)?.[0]
      return count ? fill(words.replace(count, '%@'), count) : uiText(words)
    }
    case 'once':
      return fill(
        'Once on %1$@ at %2$@',
        new Intl.DateTimeFormat(language || undefined, {
          timeZone: 'UTC',
          weekday: 'short',
          month: 'short',
          day: 'numeric',
        }).format(new Date(timing.date)),
        at,
      )
    default: {
      const list = weekdayList(timing.day)
      return list.length === 7
        ? fill('Every day at %@', at)
        : list.join() === '1,2,3,4,5'
          ? fill('Weekdays at %@', at)
          : list.join() === '0,6'
            ? fill('Weekends at %@', at)
            : list.length === 1
              ? fill('Every %1$@ at %2$@', uiText(days[list[0]]), at)
              : fill('Every %1$@ at %2$@', dayNames(list, language), at)
    }
  }
}
/** Months without a day 31 have no run. */
export function skipNote(line: string) {
  const { frequency, day } = readTiming(line)
  return frequency === 'monthly' && Number(day) > 28 ? fill('Months without day %@ skip this run.', day) : ''
}

/** A typed or pasted schedule as it is sent: plain quotes, dashes and single spaces. */
export function cleanSchedule(text: string) {
  return text
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—−]/g, '-')
    .replace(/[０-９]/g, (digit) => String(digit.charCodeAt(0) - 0xff10))
    .replace(/\s+/g, ' ')
    .trim()
}

/** The clock a schedule is read on: a fixed distance from UTC, a named zone, or this Mac's own. */
export type HostClock = { offset?: number; zone?: string }
const wallFormats = new Map<string, Intl.DateTimeFormat>()
function wallFormat(zone = '') {
  let format = wallFormats.get(zone)
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone: zone || undefined,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    })
    // This Mac's own zone can change while HQ is open.
    if (zone) wallFormats.set(zone, format)
  }
  return format
}
function wallTime(at: number, { offset, zone }: HostClock) {
  if (offset !== undefined) return at + offset * 60_000
  const part = Object.fromEntries(
    wallFormat(zone)
      .formatToParts(at)
      .map(({ type, value }) => [type, Number(value)]),
  )
  return Date.UTC(part.year, part.month - 1, part.day, part.hour, part.minute, part.second)
}
function instant(wall: number, clock: HostClock) {
  let at = wall - (wallTime(wall, clock) - wall)
  at = wall - (wallTime(at, clock) - at)
  return at
}
/** The gateway's clock, as its jobs' next runs are written. A distance this Mac also has, then or now, is this Mac's own zone. */
export function hostClock(
  stamps: (string | null | undefined)[],
  zone?: string,
  now = Date.now(),
  here?: string,
): HostClock {
  if (zone) {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: zone })
      return { zone }
    } catch {
      /* Not a zone this Mac knows. */
    }
  }
  const mine = { zone: here }
  const distance = (at: number) => Math.round((wallTime(at, mine) - Math.floor(at / 1000) * 1000) / 60_000)
  let foreign: number | undefined
  for (const stamp of stamps.slice(0, 40)) {
    const match = /(?:Z|([+-])(\d\d):?(\d\d))$/.exec(stamp || '')
    const at = Date.parse(stamp || '')
    if (!match || !Number.isFinite(at)) continue
    const offset = match[1] ? (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3])) : 0
    if (offset === distance(at) || offset === distance(now)) return mine
    foreign ??= offset
  }
  return foreign === undefined ? mine : { offset: foreign }
}

function cronField(text: string, low: number, high: number) {
  const allowed = new Set<number>()
  for (const part of text.split(',')) {
    const match = /^(\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/.exec(part)
    if (!match) return
    const step = match[4] ? Number(match[4]) : 1
    const from = match[1] === '*' ? low : Number(match[2])
    const to = match[1] === '*' ? high : match[3] ? Number(match[3]) : match[4] ? high : from
    if (!step || from < low || to > high || from > to) return
    for (let value = from; value <= to; value += step) allowed.add(value)
  }
  return allowed
}
/** When a five-field line next fires. Nothing for one that can't be read, or that doesn't fire within a year. */
export function nextCronRun(line: string, clock: HostClock, now = Date.now()) {
  const parts = cleanSchedule(line).split(' ')
  if (parts.length !== 5) return
  const [minute, hour, date, month, weekday] = [
    [0, 59],
    [0, 23],
    [1, 31],
    [1, 12],
    [0, 7],
  ].map(([low, high], i) => cronField(parts[i], low, high))
  if (!minute || !hour || !date || !month || !weekday) return
  const either = parts[2] !== '*' && parts[4] !== '*'
  const wall = wallTime(now, clock),
    start = Math.floor(wall / 86_400_000) * 86_400_000
  const hourNow = new Date(wall).getUTCHours()
  for (let n = 0; n <= 366; n++) {
    const day = new Date(start + n * 86_400_000)
    const onDate = date.has(day.getUTCDate()),
      week = day.getUTCDay()
    const onDay = weekday.has(week) || (week === 0 && weekday.has(7))
    if (!month.has(day.getUTCMonth() + 1) || !(either ? onDate || onDay : onDate && onDay)) continue
    for (const h of [...hour].sort((a, b) => a - b))
      for (const m of [...minute].sort((a, b) => a - b)) {
        // Skip an hour that has clearly passed. A clock change moves it by less than two.
        if (n === 0 && h < hourNow - 2) break
        const at = instant(day.getTime() + (h * 60 + m) * 60_000, clock)
        if (at > now) return at
      }
  }
}
/** "Tomorrow at 9:00 AM", on the reader's own clock. */
export function whenWords(at: number, { language = '', timezone = '', now = Date.now() } = {}) {
  const timeZone = timezone || undefined,
    locale = language || undefined
  const day = new Intl.DateTimeFormat('sv-SE', { timeZone })
  const gap = Math.round((Date.parse(day.format(at)) - Date.parse(day.format(now))) / 86_400_000)
  const time = new Intl.DateTimeFormat(locale, { timeZone, hour: 'numeric', minute: '2-digit' }).format(at)
  if (gap === 0) return fill('Today at %@', time)
  if (gap === 1) return fill('Tomorrow at %@', time)
  const sameYear = day.format(at).slice(0, 4) === day.format(now).slice(0, 4)
  return fill(
    '%1$@ at %2$@',
    new Intl.DateTimeFormat(
      locale,
      gap < 7 && gap > 0
        ? { timeZone, weekday: 'short' }
        : { timeZone, month: 'short', day: 'numeric', ...(!sameYear && { year: 'numeric' }) },
    ).format(at),
    time,
  )
}

/** What was typed under Jobs. The menu can set the schedule, or keep the words where they are. */
export type JobWords = { text: string; chosen?: string; keep?: boolean }
export const wordsSchedule = (
  draft: JobWords,
  read: (text: string) => { prompt: string; schedule: string },
) => (draft.keep ? undefined : (draft.chosen ?? (read(draft.text).schedule || undefined)))
/** A choice holds while the words are edited, until the schedule in them changes. */
export function retype(
  draft: JobWords,
  text: string,
  read: (text: string) => { schedule: string },
): JobWords {
  return !text.trim() || read(text).schedule !== read(draft.text).schedule ? { text } : { ...draft, text }
}

/** Saved output with its result first, then how it came about. */
export function resultFirst(text: string) {
  const [head, ...sections] = text.split(/^(?=## )/m)
  const result = (section: string) =>
    /^## (?:Response|Error|Script Error)[ \t]*$/.test(section.split('\n')[0])
  const first = sections.filter(result)
  if (!first.length || (first.length === 1 && sections[0] === first[0])) return text
  return (
    head +
    [...first, ...sections.filter((section) => !result(section))]
      .map((section) => section.replace(/\n*$/, '\n\n'))
      .join('')
  ).replace(/\n+$/, '\n')
}
