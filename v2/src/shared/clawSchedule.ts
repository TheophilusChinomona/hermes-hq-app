import { cronWords } from './schedule'
import {
  compose as composeLine,
  cleanSchedule,
  nextCronRun,
  recurrence,
  scheduleFields,
  type Fields,
  type SchedulePreset,
} from './jobSchedule'

// The schedule picker of an OpenClaw job. Match HermesKit's JobSchedule, so a
// job opens on the same frequency on iPhone, iPad and Mac. The stored
// expression stays the source of truth. It is written again only on a change.
export type Frequency =
  'daily' | 'weekdays' | 'weekly' | 'monthly' | 'hourly' | 'every-15-minutes' | 'once' | 'custom'
export const frequencies: [Frequency, string][] = [
  ['daily', 'Daily'],
  ['weekdays', 'Weekdays'],
  ['weekly', 'Weekly'],
  ['monthly', 'Monthly'],
  ['hourly', 'Hourly'],
  ['every-15-minutes', 'Every 15 minutes'],
  ['once', 'Once'],
  ['custom', 'Custom'],
]
const presets: Partial<Record<Frequency, string>> = {
  daily: '0 9 * * *',
  weekdays: '0 9 * * 1-5',
  weekly: '0 9 * * 1',
  monthly: '0 9 1 * *',
  hourly: '0 * * * *',
  'every-15-minutes': '*/15 * * * *',
}
export type TimeFields = Fields
export const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
export const customPlaceholder = '0 9 * * * or weekdays at 9am'
export const customHint = 'Cron expression, or phrases like "every hour" or "weekdays at 9am".'

const parts = (expr: string) => {
  const list = expr.trim().split(/\s+/)
  return list.length === 5 ? list : undefined
}
const within = (token: string, low: number, high: number) => {
  const n = /^\d+$/.test(token) ? Number(token) : NaN
  return n >= low && n <= high ? n : undefined
}
export const cleanDays = (days: number[]) => {
  const list = [...new Set(days.filter((d) => d >= 0 && d <= 7).map((d) => d % 7))].sort((a, b) => a - b)
  return list.length ? list : [1]
}
function dayList(token: string) {
  const days = token.split(',').map((d) => within(d, 0, 7))
  return days.every((d) => d !== undefined) ? cleanDays(days as number[]) : undefined
}
// Without a zone the time is read on this Mac, as typed.
const zoned = /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/i
export const scheduleKind = (value: string) => {
  const raw = cleanCustom(value)
  return /^\d{4}-\d\d-\d\dT/.test(raw) ? 'at' : /^every\s+\d/i.test(raw) ? 'every' : 'cron'
}
export function frequencyOf(expr: string): Frequency {
  const line = cleanCustom(expr)
  if (zoned.test(line) && Number.isFinite(Date.parse(line))) return 'once'
  for (const [key, value] of Object.entries(presets)) if (value === line) return key as Frequency
  const p = parts(line)
  if (!p) return 'custom'
  const [minute, hour, date, month, day] = p
  const timed = within(minute, 0, 59) !== undefined && within(hour, 0, 23) !== undefined
  if (month !== '*') return 'custom'
  if (timed && date === '*') {
    if (day === '*') return 'daily'
    if (day === '1-5') return 'weekdays'
    if (dayList(day)) return 'weekly'
  }
  if (timed && day === '*' && within(date, 1, 31) !== undefined) return 'monthly'
  if (hour === '*' && date === '*' && day === '*' && within(minute, 0, 59) !== undefined) return 'hourly'
  return 'custom'
}
export const timeFields = scheduleFields
export function compose(frequency: Frequency, fields: TimeFields) {
  if (frequency === 'once' || frequency === 'custom') return ''
  const title = frequencies.find(([id]) => id === frequency)![1] as SchedulePreset
  return composeLine(title, { ...fields, weekdays: cleanDays(fields.weekdays) })
}
// A timed choice keeps the time and day already set. Custom keeps the expression.
export function switchTo(frequency: Frequency, current: string, now = new Date()) {
  if (frequency === 'custom') return current
  if (frequency === 'once') {
    const next = new Date(now)
    next.setDate(next.getDate() + 1)
    const { hour, minute } = timeFields(current)
    next.setHours(hour, minute, 0, 0)
    return onceValue(localInput(next))
  }
  return compose(frequency, timeFields(current, timeFields(presets[frequency]!)))
}
const two = (n: number) => String(n).padStart(2, '0')
export const localInput = (date: Date) =>
  String(date.getFullYear()).padStart(4, '0') +
  '-' +
  two(date.getMonth() + 1) +
  '-' +
  two(date.getDate()) +
  'T' +
  two(date.getHours()) +
  ':' +
  two(date.getMinutes())
export const onceInput = (value: string) => {
  const date = new Date(value)
  return Number.isFinite(date.getTime()) ? localInput(date) : ''
}
export const onceValue = (local: string) => {
  const date = new Date(local)
  return local && Number.isFinite(date.getTime()) ? date.toISOString().replace(/\.\d+Z$/, 'Z') : ''
}
export const minuteChoices = (current: number) =>
  [...new Set([...Array.from({ length: 12 }, (_, i) => i * 5), current])].sort((a, b) => a - b)

// Every word goes through `say`, which may translate it. `%@` holds a time or a day.
export type Say = (key: string) => string
const plain: Say = (key) => key
const fill = (words: string, ...values: string[]) =>
  values.reduce((out, v) => out.replace('%@', () => v), words)
const clockWords = (hour: number, minute: number) =>
  (hour % 12 || 12) + ':' + two(minute) + (hour < 12 ? ' AM' : ' PM')
export function scheduleSummary(expr: string, say = plain, clock = clockWords) {
  const line = cleanCustom(expr)
  const frequency = frequencyOf(line)
  const { hour, minute, day, weekdays } = timeFields(line)
  const time = clock(hour, minute)
  switch (frequency) {
    case 'once':
      return ''
    case 'daily':
      return fill(say('Every day at %@'), time)
    case 'weekdays':
      return fill(say('Weekdays at %@'), time)
    case 'weekly': {
      if (weekdays.length === 7) return fill(say('Every day at %@'), time)
      if (weekdays.join() === '1,2,3,4,5') return fill(say('Weekdays at %@'), time)
      if (weekdays.join() === '0,6') return fill(say('Weekends at %@'), time)
      // Monday first, as people say a week.
      const names = [...weekdays]
        .sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7))
        .map((d) => say(weekdays.length === 1 ? dayNames[d] : dayNames[d].slice(0, 3)))
      const days = names.length < 2 ? names[0] : names.slice(0, -1).join(', ') + say(' and ') + names.at(-1)
      return fill(say('Every %@ at %@'), days, time)
    }
    case 'monthly':
      return fill(say('Monthly on day %@ at %@'), String(day), time)
    case 'hourly':
      return minute ? fill(say('Every hour at :%@'), two(minute)) : say('At the top of every hour')
    case 'every-15-minutes':
      return say('Every 15 minutes')
    default:
      return cronWords(line) ?? ''
  }
}
export const skipNote = (expr: string, say = plain) => {
  const { day } = timeFields(expr)
  return frequencyOf(expr) === 'monthly' && day > 28
    ? fill(say('Months without day %@ skip this run.'), String(day))
    : ''
}
// Line breaks, tabs and smart punctuation from a pasted expression become plain.
export const cleanCustom = cleanSchedule
// A complete phrase such as "every monday at 9am", never part of a longer entry.
export function customRecurrence(value: string) {
  const found = recurrence('job ' + cleanCustom(value))
  return found?.prompt === 'job' ? found.schedule : undefined
}
// The next time a five-field expression runs on that zone's clock. Undefined
// for one it cannot read, a bad zone, or no run within a year.
export function nextRun(expr: string, zone: string, now = Date.now()) {
  try {
    return nextCronRun(expr, { zone }, now)
  } catch {
    return
  }
}
