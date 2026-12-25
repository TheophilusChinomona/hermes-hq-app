import { randomUUID } from 'node:crypto'
import { record, string } from '../src/shared/identity'
import type { MacAlarm } from '../src/shared/macAccess'
import type { PrivateRecord } from './privateRecord'

// Alarms and timers that Bots set on this Mac. macOS has no AlarmKit, so HQ keeps the list and rings by itself.
// macOS holds a copy of what is next, which plays its notification sound if HQ is closed at that moment.
// A Bot sees and cancels only what its own gateway set. The words match the iPhone app's.
export type StoredAlarm = {
  id: string
  /** The gateway account it belongs to. */
  owner: string
  profile: string
  kind: 'alarm' | 'timer'
  label: string
  time?: string
  repeat: string[]
  /** When it rings next. */
  at: number
}
const days: [token: string, names: string[]][] = [
  ['mon', ['mon', 'monday']],
  ['tue', ['tue', 'tues', 'tuesday']],
  ['wed', ['wed', 'weds', 'wednesday']],
  ['thu', ['thu', 'thur', 'thurs', 'thursday']],
  ['fri', ['fri', 'friday']],
  ['sat', ['sat', 'saturday']],
  ['sun', ['sun', 'sunday']],
]
const order = days.map(([token]) => token)
/** The days one word names: a day, or daily, weekdays, weekends. */
export function repeatDays(word: string) {
  const name = word.trim().toLowerCase()
  if (['daily', 'everyday', 'every day'].includes(name)) return order
  if (['weekdays', 'weekday'].includes(name)) return order.slice(0, 5)
  if (['weekends', 'weekend'].includes(name)) return order.slice(5)
  const day = days.find(([, names]) => names.includes(name))
  return day && [day[0]]
}
export function alarmTime(text: unknown) {
  const [, hour, minute] =
    /^\s*\+?(\d{1,4}):\+?(\d{1,4})\s*$/.exec(typeof text === 'string' ? text.trim().slice(0, 10) : '') ?? []
  if (hour === undefined || Number(hour) > 23 || Number(minute) > 59) return
  return { hour: Number(hour), minute: Number(minute) }
}
const pad = (value: number) => String(value).padStart(2, '0')
/** Today or tomorrow once, or the next chosen day. */
export function nextRing(hour: number, minute: number, repeat: string[], now: Date) {
  for (let offset = 0; offset < 14; offset++) {
    const at = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, hour, minute)
    if (at > now && (!repeat.length || repeat.includes(order[(at.getDay() + 6) % 7]))) return at.getTime()
  }
}
/** "2026-11-01T09:30:00-05:00", in this Mac's time zone. */
export function stamp(at: number) {
  const date = new Date(at)
  const offset = -date.getTimezoneOffset()
  return (
    date.getFullYear() +
    '-' +
    pad(date.getMonth() + 1) +
    '-' +
    pad(date.getDate()) +
    'T' +
    [date.getHours(), date.getMinutes(), date.getSeconds()].map(pad).join(':') +
    (offset
      ? (offset < 0 ? '-' : '+') + pad(Math.floor(Math.abs(offset) / 60)) + ':' + pad(Math.abs(offset) % 60)
      : 'Z')
  )
}
const isAlarm = (raw: unknown): raw is StoredAlarm => {
  const a = record(raw)
  return (
    typeof a.id === 'string' &&
    typeof a.owner === 'string' &&
    typeof a.profile === 'string' &&
    (a.kind === 'alarm' ? !!alarmTime(a.time) : a.kind === 'timer') &&
    typeof a.label === 'string' &&
    Array.isArray(a.repeat) &&
    a.repeat.every((day) => order.includes(day)) &&
    Number.isSafeInteger(a.at)
  )
}
export const validAlarms = (raw: unknown): raw is StoredAlarm[] =>
  Array.isArray(raw) && raw.length <= 1000 && raw.every(isAlarm)

type Answer = { status: 'done'; result: Record<string, unknown> } | { status: 'failed'; error: string }
const failed = (error: string): Answer => ({ status: 'failed', error })
const title = (alarm: StoredAlarm) => alarm.label || (alarm.kind === 'timer' ? 'Timer' : 'Alarm')
/** A Mac that slept past an alarm rings when it wakes, but not hours later. */
const grace = 10 * 60_000
const perAccount = 50
type Host = {
  file: Pick<PrivateRecord<StoredAlarm[]>, 'read' | 'write'>
  /** Rings until stopped. Returns how to stop it from here. */
  ring: (
    alarm: { id: string; owner: string; title: string; kind: StoredAlarm['kind'] },
    stopped: () => void,
  ) => () => void
  /** Hands macOS what rings next, for when HQ is closed. */
  backup?: (rows: { key: string; at: number; title: string }[]) => void
  changed: () => void
  now?: () => number
}
export class MacAlarms {
  private list?: StoredAlarm[]
  private ringing = new Map<string, () => void>()
  private handed = false
  private timer?: ReturnType<typeof setTimeout>
  constructor(private host: Host) {}
  private get now() {
    return this.host.now?.() ?? Date.now()
  }
  private get alarms() {
    return (this.list ??= this.host.file.read() ?? [])
  }
  private save(next: StoredAlarm[]) {
    this.host.file.write(next)
    this.list = next
    this.arm()
    this.host.changed()
  }
  /** After a launch. What passed while HQ was closed was macOS's to ring. */
  start() {
    const { now } = this
    const next = this.alarms.flatMap((alarm) =>
      alarm.at > now ? [alarm] : (this.following(alarm, now) ?? []),
    )
    if (next.length !== this.alarms.length || next.some((alarm, i) => alarm !== this.alarms[i]))
      this.save(next)
    else this.arm()
  }
  private following(alarm: StoredAlarm, now: number) {
    const time = alarm.repeat.length ? alarmTime(alarm.time) : undefined
    const at = time && nextRing(time.hour, time.minute, alarm.repeat, new Date(now))
    return at ? { ...alarm, at } : undefined
  }
  private arm() {
    clearTimeout(this.timer)
    this.timer = undefined
    const rows = this.upcoming()
    if (rows.length || this.handed) this.host.backup?.(rows)
    this.handed = rows.length > 0
    const waiting = this.alarms.filter((alarm) => !this.ringing.has(alarm.id))
    if (!waiting.length) return
    const next = Math.min(...waiting.map((alarm) => alarm.at))
    this.timer = setTimeout(() => this.check(), Math.max(0, Math.min(next - this.now, 6 * 3600_000)))
    this.timer.unref?.()
  }
  /** The next week of rings, soonest first. */
  private upcoming() {
    const rows: { key: string; at: number; title: string }[] = []
    for (const alarm of this.alarms) {
      if (this.ringing.has(alarm.id)) continue
      let next: StoredAlarm | undefined = alarm
      for (let i = 0; next && i < 7; i++) {
        rows.push({ key: alarm.id + '.' + next.at, at: next.at, title: title(alarm) })
        next = this.following(next, next.at)
      }
    }
    return rows.sort((a, b) => a.at - b.at).slice(0, 48)
  }
  /** Rings what is due. Also asked when the Mac wakes. */
  check() {
    const { now } = this
    const due = this.alarms.filter((alarm) => alarm.at <= now && !this.ringing.has(alarm.id))
    for (const alarm of due) {
      if (now - alarm.at > grace) continue
      this.ringing.set(
        alarm.id,
        this.host.ring({ id: alarm.id, owner: alarm.owner, title: title(alarm), kind: alarm.kind }, () =>
          this.settle(alarm.id),
        ),
      )
    }
    if (!due.length) return this.arm()
    try {
      this.save(this.next(due, now))
    } catch {
      // Secure storage is locked. It still rings, and the list is saved with the next change. What came too late
      // to ring is dropped here, or it would be due again at once.
      this.list = this.next(due, now)
      this.arm()
      this.host.changed()
    }
  }
  /** The list once what is due either rings or was missed. */
  private next(due: StoredAlarm[], now: number) {
    return this.alarms.flatMap((alarm) =>
      !due.includes(alarm) || this.ringing.has(alarm.id) ? [alarm] : (this.following(alarm, now) ?? []),
    )
  }
  /** It stopped ringing: a repeating alarm waits for its next day, the rest are done. */
  private settle(id: string) {
    if (!this.ringing.delete(id)) return
    this.keep(
      this.alarms.flatMap((alarm) =>
        alarm.id === id ? (this.following(alarm, Math.max(this.now, alarm.at)) ?? []) : [alarm],
      ),
    )
  }
  private keep(next: StoredAlarm[]) {
    try {
      this.save(next)
    } catch {
      this.list = next
      this.arm()
      this.host.changed()
    }
  }
  stop(owner: string, id: string) {
    const alarm = this.alarms.find((row) => row.id === id && row.owner === owner)
    if (!alarm) throw Error('That alarm wasn’t found.')
    this.ringing.get(id)?.()
    if (this.ringing.has(id)) this.settle(id)
  }
  cancel(owner: string, id: string) {
    if (!this.alarms.some((row) => row.id === id && row.owner === owner))
      throw Error('That alarm wasn’t found.')
    this.save(this.alarms.filter((row) => row.id !== id))
    const silence = this.ringing.get(id)
    this.ringing.delete(id)
    silence?.()
  }
  forget(owner: string) {
    const mine = this.alarms.filter((alarm) => alarm.owner === owner)
    if (!mine.length) return
    this.save(this.alarms.filter((alarm) => alarm.owner !== owner))
    for (const { id } of mine) {
      const silence = this.ringing.get(id)
      this.ringing.delete(id)
      silence?.()
    }
  }
  close() {
    clearTimeout(this.timer)
    for (const silence of [...this.ringing.values()]) silence()
  }
  view(owner: string): MacAlarm[] {
    return this.alarms
      .filter((alarm) => alarm.owner === owner)
      .sort((a, b) => a.at - b.at)
      .map(({ id, kind, label, time, repeat, at, profile }) => ({
        id,
        kind,
        label,
        time,
        repeat,
        at,
        profile,
        ringing: this.ringing.has(id),
      }))
  }
  answer(owner: string, profile: string, op: string, args: Record<string, unknown>): Answer {
    const label = string(args.label)
      .trim()
      .slice(0, 60)
      .replace(/[\x00-\x1f\x7f]+/g, ' ')
    const add = (alarm: Omit<StoredAlarm, 'id' | 'owner' | 'profile' | 'label'>, problem: string) => {
      if (this.view(owner).length >= perAccount)
        return failed('Too many alarms are waiting on this Mac. Cancel one first.')
      const next: StoredAlarm = { ...alarm, id: randomUUID().toUpperCase(), owner, profile, label }
      try {
        this.save([...this.alarms, next])
      } catch {
        return failed(problem)
      }
      return next
    }
    switch (op) {
      case 'alarms.set': {
        const time = alarmTime(args.time)
        if (!time) return failed('“time” must be a 24-hour time, like “07:30.”')
        const chosen = new Set<string>()
        for (const word of Array.isArray(args.repeat)
          ? args.repeat.filter((v) => typeof v === 'string' && v.trim()).slice(0, 20)
          : []) {
          const named = repeatDays(word)
          if (!named)
            return failed(
              '“repeat” takes days of the week, “mon” to “sun”; “' +
                word.trim().slice(0, 20) +
                '” isn’t one.',
            )
          named.forEach((day) => chosen.add(day))
        }
        const repeat = order.filter((day) => chosen.has(day))
        const at = nextRing(time.hour, time.minute, repeat, new Date(this.now))
        if (!at) return failed('The alarm couldn’t be set.')
        const clock = pad(time.hour) + ':' + pad(time.minute)
        const made = add({ kind: 'alarm', time: clock, repeat, at }, 'The alarm couldn’t be set.')
        return 'status' in made
          ? made
          : {
              status: 'done',
              result: { alarm: { id: made.id, time: clock, label, repeat, next: stamp(at) } },
            }
      }
      case 'alarms.timer': {
        const { seconds } = args
        if (typeof seconds !== 'number' || !Number.isSafeInteger(seconds) || seconds < 1 || seconds > 86400)
          return failed('“seconds” must be between 1 and 86400.')
        const at = this.now + seconds * 1000
        const made = add({ kind: 'timer', repeat: [], at }, 'The timer couldn’t be set.')
        return 'status' in made
          ? made
          : { status: 'done', result: { timer: { id: made.id, label, ends: stamp(at) } } }
      }
      case 'alarms.list': {
        const alarms = this.view(owner).map(({ id, kind, label, time, repeat, at, ringing }) => ({
          id,
          kind,
          label,
          state: ringing ? 'alerting' : 'scheduled',
          ...(time ? { time } : {}),
          ...(kind === 'timer' ? { ends: stamp(at) } : {}),
          ...(repeat.length ? { repeat } : {}),
        }))
        return { status: 'done', result: { alarms, count: alarms.length } }
      }
      case 'alarms.cancel': {
        const id = string(args.id).trim().slice(0, 60)
        try {
          this.cancel(owner, id.toUpperCase())
        } catch {
          return failed('That alarm wasn’t found.')
        }
        return { status: 'done', result: { cancelled: id } }
      }
      default:
        return failed('Check the request details and try again.')
    }
  }
}
