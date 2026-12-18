import type { HQTask, TaskFields } from './tasks'
import { repeatRules, validDay } from './taskActions'
import { taskDates } from './taskViews'

export function offsetDate(date: string, n: number) {
  return new Date(Date.parse(date) + n * 86400000).toISOString().slice(0, 10)
}

// The same display zone governs the editor, the list and reminder delivery.
// An ISO offset identifies one instant. Pass the calendar's named zone with
// the schedule so a repeat can keep that clock time after an offset change.
export function taskCalendar(language: string, timezone: string, now?: Date) {
  const dates = taskDates(language, timezone, now)
  const zone = timezone || undefined
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone,
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
  })
  const time = (raw?: string | null) =>
    raw && raw.length > 10 && dates.day(raw) ? formatter.format(new Date(raw)) : ''
  function stamp(day: string, clock: string) {
    if (!validDay(day)) throw new Error('Choose a valid day.')
    if (!clock) return day
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(clock)) throw new Error('Choose a valid time.')
    const wall = Date.parse(day + 'T' + clock + ':00Z')
    let instant = wall
    for (let attempt = 0; attempt < 4; attempt++) {
      const iso = new Date(instant).toISOString()
      const displayed = Date.parse(dates.day(iso) + 'T' + time(iso) + ':00Z')
      if (displayed === wall) {
        const delta = Math.round((wall - instant) / 60000),
          abs = Math.abs(delta)
        return (
          day +
          'T' +
          clock +
          ':00' +
          (delta < 0 ? '-' : '+') +
          String(Math.floor(abs / 60)).padStart(2, '0') +
          ':' +
          String(abs % 60).padStart(2, '0')
        )
      }
      instant += wall - displayed
    }
    throw new Error('This time falls inside a clock change. Choose another time.')
  }
  const due = (raw?: string | null) =>
    raw && dates.day(raw) ? Date.parse(raw.length === 10 ? stamp(raw, '09:00') : raw) : NaN
  function reminder(task: Pick<HQTask, 'due' | 'alert' | 'who' | 'status'>) {
    if (task.status === 'done' || task.who === 'bot') return NaN
    return due(task.due) - (task.alert || 0) * 60000
  }
  const heading = new Intl.DateTimeFormat(language || undefined, {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(dates.today))
  return {
    ...dates,
    timezone: formatter.resolvedOptions().timeZone,
    stamp,
    time,
    reminder,
    heading,
    now: () => now ?? new Date(),
  }
}
export type Calendar = ReturnType<typeof taskCalendar>

function aliases(groups: Record<number, string>) {
  const result = new Map<string, number>()
  for (const [value, names] of Object.entries(groups))
    for (const name of names.split(' ')) result.set(name, Number(value))
  return result
}
const weekdays = aliases({
  0: 'sunday',
  1: 'monday mon',
  2: 'tuesday tue tues',
  3: 'wednesday wed weds',
  4: 'thursday thu thur thurs',
  5: 'friday fri',
  6: 'saturday sat',
})
const months = aliases({
  1: 'january jan',
  2: 'february feb',
  3: 'march mar',
  4: 'april apr',
  5: 'may',
  6: 'june jun',
  7: 'july jul',
  8: 'august aug',
  9: 'september sep sept',
  10: 'october oct',
  11: 'november nov',
  12: 'december dec',
})
const fractions = new Set(['1/2', '1/3', '1/4', '2/3', '3/4', '1/8', '3/8', '5/8', '7/8'])
const counts = aliases({ 1: 'a an one', 2: 'two', 3: 'three', 4: 'four', 5: 'five', 6: 'six' })
const intervals = new Map([
  ['day', 'daily'],
  ['weekday', 'weekdays'],
  ['week', 'weekly'],
  ['month', 'monthly'],
  ['year', 'yearly'],
])
const priorities = aliases({ 1: '!high !1 p1 !!!', 2: '!medium !med !2 p2 !!', 3: '!low !3 p3 !' })
const twoDigits = (value: number) => String(value).padStart(2, '0')

// Calendar arithmetic uses date-only strings. Apply the selected zone just once,
// after resolving the day, so a week across a clock change is still seven days.
function addMonths(today: string, count: number) {
  const end = new Date(today)
  const number = end.getUTCDate()
  end.setUTCMonth(end.getUTCMonth() + count + 1, 0)
  end.setUTCDate(Math.min(number, end.getUTCDate()))
  return end.toISOString().slice(0, 10)
}

function monthDay(today: string, month: number, day: number, year?: string) {
  let y = year ? Number(year.length === 2 ? '20' + year : year) : Number(today.slice(0, 4))
  const suffix = '-' + twoDigits(month) + '-' + twoDigits(day)
  if (!year && y + suffix < today) y++
  return y + suffix
}

function weekdayDate(today: string, weekday: number, prefix: string) {
  const distance = (weekday - new Date(today).getUTCDay() + 7) % 7
  const days = prefix === 'every' ? distance : (distance || 7) + (prefix === 'next' ? 7 : 0)
  return offsetDate(today, days)
}

function entryWords(input: string) {
  const raw = input.trim().split(/\s+/)
  const clean = raw.map((s) => s.replace(/^[,.;]+|[,.;]+$/g, ''))
  const words = clean.map((s) => s.toLowerCase())
  return { raw, clean, words }
}

function readDay(today: string, { words, clean }: ReturnType<typeof entryWords>, i: number) {
  const word = words[i],
    next = words[i + 1] || '',
    after = words[i + 2] || ''
  if (/^\d{4}-\d\d-\d\d$/.test(word)) return { day: word, size: 1 }
  if (word === 'today' || word === 'tonight') return { day: today, size: 1 }
  if (word === 'tomorrow' || word === 'tmrw') return { day: offsetDate(today, 1), size: 1 }
  if (word === 'next' && next === 'week') return { day: offsetDate(today, 7), size: 2 }
  if (word === 'next' && next === 'month') return { day: addMonths(today, 1), size: 2 }
  if (word === 'in' && /^(days?|weeks?|months?)$/.test(after)) {
    const n = counts.get(next) ?? (/^\d+$/.test(next) ? Number(next) : 0)
    if (n >= 1 && n <= 366) {
      const day = after.startsWith('month')
        ? addMonths(today, n)
        : offsetDate(today, after.startsWith('week') ? n * 7 : n)
      return { day, size: 3 }
    }
  }
  const prefix = ['next', 'on', 'this'].includes(word)
  const weekday = weekdays.get(prefix ? next : word)
  if (weekday !== undefined && (prefix || !/^[A-Z]{1,4}$/.test(clean[i])))
    return { day: weekdayDate(today, weekday, word), size: prefix ? 2 : 1 }
  const month = months.get(word) ?? months.get(next)
  if (month) {
    const number = /^(\d{1,2})(?:st|nd|rd|th)?$/.exec(months.has(word) ? next : word)
    if (number) return { day: monthDay(today, month, Number(number[1])), size: 2 }
  }
  const slash = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?$/.exec(word)
  if (slash && !fractions.has(word))
    return { day: monthDay(today, Number(slash[1]), Number(slash[2]), slash[3]), size: 1 }
}

// A goal only has a day. Match a trailing date so that a weekday in the
// name (e.g. "Review Friday feedback by Monday") stays in the title.
export function quickGoal(input: string, dates: Calendar) {
  const entry = entryWords(input)
  const { raw, words } = entry
  const today = dates.day(dates.now().toISOString())
  for (let i = Math.max(0, words.length - 3); i < words.length; i++) {
    const match = readDay(today, entry, i)
    if (!match || i + match.size !== words.length) continue
    if (!validDay(match.day) || words[i - 1] === 'every') return
    const end = ['by', 'before', 'until'].includes(words[i - 1]) ? i - 1 : i
    if (end) return { title: raw.slice(0, end).join(' '), due: match.day }
    return
  }
}

function readClock(word: string, at: boolean) {
  if (word === 'noon') return '12:00'
  const match = /^(\d{1,2})(?::([0-5]\d))?(am?|pm?)?$/.exec(word)
  if (!match) return
  const [, digits, minute, marker] = match
  let hour = Number(digits)
  if (marker) {
    if (hour < 1 || hour > 12 || (!minute && marker.length === 1)) return
    hour = (hour % 12) + (marker.startsWith('p') ? 12 : 0)
  } else {
    if (hour > 23 || (!minute && (!at || hour < 1 || hour > 12))) return
    // As in the native task editor, "at 5" means afternoon. Keep explicit
    // 24-hour clocks (05:00) and quantities without "at" unambiguous.
    if (at && digits.length === 1 && hour >= 1 && hour <= 7) hour += 12
  }
  return twoDigits(hour) + ':' + (minute || '00')
}

// The preview owns only complete tokens. Unrecognized words, including an
// unsupported recurrence and its weekday, stay in the editable title.
export function quickTask(input: string, dates: Calendar, allowFields = true, repeats = repeatRules) {
  const entry = entryWords(input)
  const { raw, clean, words } = entry
  const now = dates.now()
  const today = dates.day(now.toISOString())
  const fields: TaskFields = {}
  const tags = new Map<string, string>()
  const used = new Set<number>()
  let day = '',
    clock = '',
    tonight = false
  function take(i: number, count = 1) {
    for (let j = i; j < i + count; j++) used.add(j)
  }
  for (let i = 0; i < words.length; i++) {
    if (used.has(i)) continue
    const word = words[i],
      next = words[i + 1] || '',
      after = words[i + 2] || ''
    if (allowFields && /^#[\p{L}\p{N}_-]{1,30}$/u.test(word)) {
      if (!tags.has(word) && tags.size < 10) tags.set(word, clean[i].slice(1))
      if (tags.has(word)) take(i)
      continue
    }
    if (allowFields && priorities.has(word)) {
      fields.priority = priorities.get(word)
      take(i)
      continue
    }
    if (word === 'every') {
      const weekday = next === 'sun' ? 0 : weekdays.get(next)
      const repeat = weekday !== undefined ? 'weekly' : intervals.get(next)
      if (repeat && repeats.includes(repeat)) {
        fields.repeat = repeat
        if (weekday !== undefined && !day) day = weekdayDate(today, weekday, word)
        take(i, 2)
      } else if (weekday !== undefined) i++
      continue
    }
    const calendarDay = readDay(today, entry, i)
    if (calendarDay) {
      if (!validDay(calendarDay.day)) return
      day = calendarDay.day
      tonight = word === 'tonight'
      take(i, calendarDay.size)
      continue
    }
    const at = word === 'at'
    const suffix = at ? after : next
    const marker = suffix === 'am' || suffix === 'pm' ? suffix : ''
    const time = readClock((at ? next : word) + marker, at)
    if (time) {
      clock = time
      take(i, 1 + Number(at) + Number(!!marker))
    }
  }
  // "Send weekly report" is a title. "Send report weekly" and "Send report
  // weekly at noon" are schedules.
  if (!fields.repeat) {
    const index = words.findIndex(
      (word, i) =>
        !used.has(i) &&
        (i === words.length - 1 || used.has(i + 1)) &&
        repeats.includes(word === 'annually' ? 'yearly' : word),
    )
    if (index >= 0) {
      fields.repeat = words[index] === 'annually' ? 'yearly' : words[index]
      take(index)
    }
  }
  const title = raw.filter((_, i) => !used.has(i)).join(' ')
  if (!title || !used.size) return
  const hints: string[] = []
  if (tonight && !clock) clock = '20:00'
  if (day || clock || fields.repeat) {
    try {
      fields.due = dates.stamp(day || today, clock)
      if (!day && clock && Date.parse(fields.due) <= now.getTime())
        fields.due = dates.stamp(offsetDate(today, 1), clock)
    } catch {
      return
    }
    hints.push(dates.label(fields.due))
  }
  if (fields.repeat) hints.push(fields.repeat)
  if (fields.priority) hints.push(['', 'High', 'Medium', 'Low'][fields.priority] + ' priority')
  if (tags.size) {
    fields.tags = [...tags.values()]
    hints.push(...fields.tags.map((t) => '#' + t))
  }
  return { fields: { ...fields, title }, summary: hints.join(' · ') }
}
