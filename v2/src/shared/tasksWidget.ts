import { uiText, type InterfaceLanguage } from './localization'
import { taskCalendar, type Calendar } from './taskSchedule'
import type { HQTask, TaskList } from './tasks'
import { widgetKey } from './tileWidgets'

/**
 * What the Tasks widget shows: the iPhone's Today, Upcoming, Inbox, lists and Bots, in the iPhone's order and words.
 * The widget only draws it. Each view holds a frame for now and for each moment in the next two days its words change
 * by the clock, so the widget moves on by itself between HQ's writes.
 */
export type WidgetRow = {
  id: string
  rev: number
  title: string
  /** A repeating task's day, as the gateway has it. The tick carries it. */
  due?: string
  when?: string
  late?: boolean
  steps?: string
  repeats?: boolean
  priority?: number
  note?: string
  tone?: 'ready' | 'needsYou'
  /** The colour of its active or paused goal. */
  goal?: string
  /** Not to be ticked from the widget: a view-only gateway, or an edit that is still waiting to sync. */
  fixed?: boolean
}
export type WidgetSection = {
  title?: string
  detail?: string
  red?: boolean
  rows: WidgetRow[]
  more: number
}
/** `at` is in seconds since 1970. */
export type WidgetFrame = {
  at: number
  count: number
  waiting: number
  sections: WidgetSection[]
  empty: string
}
export type WidgetView = { version: 1; name: string; frames: WidgetFrame[] }
export type WidgetChoice = { id: string; view: string; name: string }
export type WidgetWords = {
  language: InterfaceLanguage
  /** The language of dates, and the time zone Tasks uses. */
  dates: string
  timezone: string
  bots: { id: string; name: string }[]
}
export type TasksWidgetOps = { tasksWidget: [WidgetWords, void] }

export const widgetHorizon = 48 * 3_600_000,
  widgetFrames = 24,
  widgetRows = 16
const nextCount = 3,
  staleAfter = 14 * 86_400_000,
  dayMs = 86_400_000

type Kind =
  | { is: 'overdue' | 'today' | 'waiting' | 'open' | 'stale' }
  | { is: 'day'; day: string }
  | { is: 'next'; list: string }
  | { is: 'bot'; bot: string }
type Group = { kind: Kind; tasks: Item[]; more: number }
/** A task with its times read once. */
type Item = {
  task: HQTask
  id: string
  due: number
  dueDay: string
  timed: boolean
  start: string
  startAt: number
  check: number
  created: number
  updated: number
  order: number
  helper?: string
  own: boolean
}

const moment = (raw?: string | null) => (raw ? Date.parse(raw) : NaN)
const known = (value: number, fallback: number) => (Number.isFinite(value) ? value : fallback)
const nextDay = (day: string, by = 1) => new Date(Date.parse(day) + by * dayMs).toISOString().slice(0, 10)
/** The first moment of a day in the calendar's zone. A clock change can take midnight away. */
function dayStart(calendar: Calendar, day: string) {
  for (const clock of ['00:00', '00:30', '01:00', '02:00'])
    try {
      return Date.parse(calendar.stamp(day, clock))
    } catch {
      /* Try the next. */
    }
  return Date.parse(day)
}

function read(task: HQTask, calendar: Calendar): Item {
  const dueDay = calendar.day(task.due),
    timed = !!dueDay && task.due!.length > 10
  const start = calendar.day(task.starts?.slice(0, 10))
  const created = known(moment(task.created_at), -Infinity)
  const check = task.nextCheck
    ? task.nextCheck.length === 10 && calendar.day(task.nextCheck)
      ? dayStart(calendar, task.nextCheck)
      : moment(task.nextCheck)
    : NaN
  return {
    task,
    id: task.id,
    dueDay,
    timed,
    start,
    created,
    check,
    due: !dueDay ? Infinity : timed ? Date.parse(task.due!) : dayStart(calendar, dueDay),
    startAt: start ? dayStart(calendar, start) : NaN,
    updated: known(moment(task.updated_at), created),
    order: task.position || known(created / 1000, 0),
    helper: task.who === 'bot' || task.who === 'together' ? task.bot || 'default' : undefined,
    own: task.who === 'bot',
  }
}

type Compare = (a: Item, b: Item) => number
const byId: Compare = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
const num = (a: number, b: number) => (a === b ? 0 : a < b ? -1 : 1)
const by =
  (...parts: Compare[]): Compare =>
  (a, b) => {
    for (const part of parts) {
      const answer = part(a, b)
      if (answer) return answer
    }
    return 0
  }
const byDue: Compare = (a, b) => num(a.due, b.due)
const byCreated: Compare = (a, b) => num(a.created, b.created)
const byOrder: Compare = (a, b) => num(a.order, b.order)
const byPriority: Compare = (a, b) => num(a.task.priority || 4, b.task.priority || 4)
const newest: Compare = (a, b) => byCreated(b, a) || byId(b, a)
const inOrder = by(byOrder, byId)
const dueFirst = by(byDue, byCreated, byId)
const listSort: Record<string, Compare> = {
  due: by(byDue, inOrder),
  added: newest,
  priority: by(byPriority, inOrder),
}

const stale = ({ task, updated }: Item, now: number) =>
  task.status === 'open' &&
  !task.due &&
  !!task.createdBy &&
  task.createdBy !== 'you' &&
  Number.isFinite(updated) &&
  now - updated >= staleAfter
const deferred = (item: Item, today: string) => item.task.status !== 'needs_you' && item.start > today
function waitsOnYou(item: Item, now: number, today: string) {
  const { status, choices } = item.task
  if (deferred(item, today)) return false
  if (status !== 'ready') return status === 'needs_you'
  if (!item.own || choices?.length) return true
  // A Bot's own scheduled check has nothing for you to answer yet.
  return !(item.check > now) && !(item.dueDay > today)
}

function groups(
  items: Item[],
  view: string,
  list: TaskList,
  bots: string[],
  now: number,
  today: string,
): Group[] {
  const sections = list.sections ?? [],
    sort = list.settings?.sort ?? 'smart'
  const names = new Set(sections.map((row) => row.id))
  const paused = new Set((list.goals ?? []).filter((goal) => goal.status === 'paused').map((goal) => goal.id))
  const inDay = (item: Item) => !item.own || waitsOnYou(item, now, today)
  const waits = (item: Item) => item.start > today
  const started = (item: Item) => !!item.start && item.start <= today
  const out: Group[] = []
  const add = (kind: Kind, tasks: Item[], more = 0) => {
    if (tasks.length) out.push({ kind, tasks, more })
  }
  if (view === 'today') {
    const mine = items.filter((item) => !deferred(item, today) && inDay(item))
    const overdue = mine.filter((item) => !waits(item) && !!item.dueDay && item.dueDay < today)
    const current = mine.filter(
      (item) =>
        !waits(item) && (item.dueDay === today || (started(item) && (!item.dueDay || item.dueDay > today))),
    )
    const shown = new Set([...overdue, ...current])
    add({ is: 'overdue' }, [...overdue].sort(dueFirst))
    add({ is: 'today' }, [...current].sort(listSort[sort] ?? by(byPriority, byDue, inOrder)))
    const waiting = mine
      .filter((item) => waitsOnYou(item, now, today) && !shown.has(item))
      .sort((a, b) => num(b.updated, a.updated) || byId(b, a))
    add({ is: 'waiting' }, waiting)
    for (const item of waiting) shown.add(item)
    for (const section of sections) {
      if (section.today === false) continue
      const rest = mine
        .filter(
          (item) =>
            item.task.section === section.id &&
            !item.own &&
            !shown.has(item) &&
            !waits(item) &&
            (!item.dueDay || item.dueDay <= today) &&
            !(item.task.goal && paused.has(item.task.goal)),
        )
        .sort(listSort[sort] ?? inOrder)
      add({ is: 'next', list: section.id }, rest.slice(0, nextCount), Math.max(0, rest.length - nextCount))
    }
  } else if (view === 'upcoming') {
    const days = new Map<string, Item[]>()
    for (const item of items) {
      const day = waits(item) ? item.start : started(item) || !(item.dueDay > today) ? '' : item.dueDay
      if (day && inDay(item)) days.set(day, [...(days.get(day) ?? []), item])
    }
    const order = sort === 'priority' ? by(byPriority, dueFirst) : sort === 'added' ? newest : dueFirst
    for (const day of [...days.keys()].sort()) add({ is: 'day', day }, days.get(day)!.sort(order))
  } else if (view === 'inbox') {
    const loose = items.filter((item) => !item.own && !names.has(item.task.section ?? ''))
    add(
      { is: 'open' },
      loose.filter((item) => !stale(item, now)).sort(sort === 'smart' ? newest : (listSort[sort] ?? inOrder)),
    )
    add(
      { is: 'stale' },
      loose.filter((item) => stale(item, now)).sort((a, b) => num(a.updated, b.updated) || byId(a, b)),
    )
  } else if (view === 'bots') {
    const theirs = new Map<string, Item[]>()
    for (const item of items)
      if (item.own) theirs.set(item.helper!, [...(theirs.get(item.helper!) ?? []), item])
    const order = [
      ...bots.filter((bot) => theirs.has(bot)),
      ...[...theirs.keys()].filter((bot) => !bots.includes(bot)).sort(),
    ]
    for (const bot of order)
      add(
        { is: 'bot', bot },
        theirs
          .get(bot)!
          .sort(
            by(
              (a, b) => num(a.task.status === 'working' ? 0 : 1, b.task.status === 'working' ? 0 : 1),
              dueFirst,
            ),
          ),
      )
  } else {
    const id = view.slice(5)
    add({ is: 'open' }, items.filter((item) => item.task.section === id).sort(listSort[sort] ?? inOrder))
  }
  return out
}

/** Everything that puts a day, a name or a time into words. */
function speaker(words: WidgetWords, calendar: Calendar) {
  const say = (key: string, fill: Record<string, string> = {}) =>
    uiText(key, words.language).replace(/\{(\w+)\}/g, (whole, name: string) => fill[name] ?? whole)
  const names = new Map(words.bots.map((bot) => [bot.id, bot.name]))
  const bot = (id?: string | null) =>
    names.get(id || 'default') ??
    (!id || id === 'default' ? 'Hermes' : id[0].toUpperCase() + id.slice(1).toLowerCase())
  const style = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(words.dates || undefined, { ...options, timeZone: 'UTC' })
  const monthDay = style({ month: 'short', day: 'numeric' }),
    yearDay = style({ year: 'numeric', month: 'short', day: 'numeric' })
  const weekday = style({ weekday: 'short' }),
    full = style({ weekday: 'short', month: 'short', day: 'numeric' })
  const fullYear = style({ year: 'numeric', weekday: 'short', month: 'short', day: 'numeric' })
  const write = (format: Intl.DateTimeFormat, day: string) => format.format(new Date(day))
  const near = (day: string, today: string) =>
    day === today
      ? say('Today')
      : day === nextDay(today)
        ? say('Tomorrow')
        : day === nextDay(today, -1)
          ? say('Yesterday')
          : ''
  const day = (value: string, today: string) =>
    near(value, today) || write(value.slice(0, 4) === today.slice(0, 4) ? monthDay : yearDay, value)
  const soon = (value: string, today: string) => {
    const days = Math.round((Date.parse(value) - Date.parse(today)) / dayMs)
    return days >= 2 && days <= 6 ? write(weekday, value) : day(value, today)
  }
  // Some systems put a narrow space before AM, which reads as none.
  const clock = (raw: string) => calendar.timeLabel(raw).replaceAll('\u202f', ' ')
  const heading = (kind: Kind, list: TaskList, today: string): { title?: string; detail?: string } => {
    switch (kind.is) {
      case 'overdue':
        return { title: say('Overdue') }
      case 'today':
        return { title: say('Today') }
      case 'waiting':
        return { title: say('Waiting on You') }
      case 'open':
        return {}
      case 'stale':
        return { title: say('Still Need These?') }
      case 'bot':
        return { title: bot(kind.bot) }
      case 'next':
        return {
          title: say('Next in {name}', {
            name: list.sections?.find((row) => row.id === kind.list)?.name ?? 'List',
          }),
        }
      case 'day': {
        const date = write(kind.day.slice(0, 4) === today.slice(0, 4) ? full : fullYear, kind.day)
        return kind.day === nextDay(today) ? { title: say('Tomorrow'), detail: date } : { title: date }
      }
    }
  }
  function row(item: Item, kind: Kind, today: string, list: TaskList, fixed: boolean): WidgetRow {
    const { task } = item,
      name = bot(item.helper),
      note = task.status_note?.trim() ?? ''
    const made: WidgetRow = {
      id: task.id,
      rev: task.rev,
      title: task.title.trim() ? task.title.slice(0, 200) : say('Untitled Task'),
    }
    if (task.priority) made.priority = task.priority
    if (task.steps?.length)
      made.steps = task.steps.filter((step) => step.done).length + '/' + task.steps.length
    if (task.repeat) Object.assign(made, { repeats: true, ...(task.due && { due: task.due }) })
    if (item.dueDay) {
      const time = item.timed ? clock(task.due!) : ''
      if (kind.is === 'today' && item.dueDay > today) made.when = soon(item.dueDay, today)
      else if (kind.is === 'day' && kind.day !== item.dueDay)
        made.when = say('Due {when}', { when: soon(item.dueDay, today) })
      else if (kind.is === 'today' || kind.is === 'day') {
        if (time) made.when = time
      } else if (kind.is === 'overdue') {
        made.when = day(item.dueDay, today)
        made.late = true
      } else {
        made.when = item.dueDay === today ? time || say('Today') : soon(item.dueDay, today)
        if (item.dueDay <= today) made.late = true
      }
    }
    if (task.status === 'ready') {
      made.note = note ? say('{name}: {note}', { name, note }) : say('{name} finished its part', { name })
      made.tone = 'ready'
    } else if (task.status === 'needs_you') {
      made.note = !note
        ? say('{name} needs you', { name })
        : say(note.endsWith('?') ? '{name} asks: {note}' : '{name} needs you: {note}', { name, note })
      made.tone = 'needsYou'
    } else if (task.offer && !task.offer.kept && kind.is !== 'stale') {
      const why = task.offer.text.trim(),
        by = bot(task.offer.by)
      made.note = why
        ? say('{name}: looks done · {note}', { name: by, note: why })
        : say('{name} thinks this is done', { name: by })
      made.tone = 'ready'
    } else if (kind.is === 'stale') {
      const added = calendar.day(task.created_at)
      made.note = [say('Added by {name}', { name: bot(task.createdBy) }), added && day(added, today)]
        .filter(Boolean)
        .join(' · ')
    } else if (kind.is === 'bot' && task.status === 'working' && note) made.note = note
    if (made.note) made.note = made.note.slice(0, 300)
    const goal = task.goal ? list.goals?.find((row) => row.id === task.goal) : undefined
    if (goal && (goal.status === 'active' || goal.status === 'paused')) made.goal = goal.color || 'blue'
    if (fixed || task.queued || !tickable(task.id)) made.fixed = true
    return made
  }
  function empty(view: string, list: TaskList) {
    if (view === 'today') return say('Nothing due today.')
    if (view === 'upcoming') return say('Nothing coming up. A task with a date shows here.')
    if (view === 'inbox') return say('Nothing left to file. A task in no list lands here.')
    if (view === 'bots') return say('No bot has a task of its own right now.')
    return say('No tasks in {name} yet.', {
      name: list.sections?.find((row) => 'list:' + row.id === view)?.name ?? '',
    })
  }
  return { say, heading, row, empty }
}

/** A task's id as a widget's link and note carry it. */
export const tickable = (id: string) => /^[A-Za-z0-9_.-]{1,128}$/.test(id) && !/^\.+$/.test(id)

/** The Show choices: the views Tasks has, each list, and Bots once a Bot has a task of its own. */
export function widgetChoices(account: string, list: TaskList, language: InterfaceLanguage): WidgetChoice[] {
  const rows = [
    ['today', uiText('Today', language)],
    ['upcoming', uiText('Upcoming', language)],
    ['inbox', uiText('Inbox', language)],
    ...(list.sections ?? []).slice(0, 100).map((row) => ['list:' + row.id, row.name.slice(0, 160)]),
    ...(list.tasks.some((task) => task.who === 'bot') ? [['bots', uiText('Bots', language)]] : []),
  ]
  return rows.map(([view, name]) => ({ id: account + '.' + widgetKey(view), view, name }))
}

/** One view as the widget draws it, from now on. Every date is read once for all of `views`. */
export function widgetViews(
  views: { view: string; name: string }[],
  list: TaskList,
  words: WidgetWords,
  fixed: boolean,
  at: number,
): WidgetView[] {
  const calendar = taskCalendar(words.dates, words.timezone, new Date(at))
  const { heading, row, empty } = speaker(words, calendar)
  const items = list.tasks.filter((task) => task.status !== 'done').map((task) => read(task, calendar))
  const bots = words.bots.map((bot) => bot.id)
  const today = (time: number) => calendar.day(new Date(time).toISOString())

  /** When the words change by the clock alone, a second after each change. */
  const times = new Set<number>()
  const soon = (time: number) => {
    if (time > at && time <= at + widgetHorizon) times.add(time)
  }
  for (let day = nextDay(today(at)), count = 0; count < 3; day = nextDay(day), count++)
    soon(dayStart(calendar, day) + 1000)
  for (const item of items) {
    soon(item.check + 1000)
    if (item.timed) soon(item.due + 1000)
    soon(item.startAt)
    if (item.task.status === 'open' && !item.task.due) soon(item.updated + staleAfter + 1000)
  }
  const moments = [at, ...[...times].sort((a, b) => a - b)]

  function frame(view: string, now: number): WidgetFrame {
    const day = today(now)
    const made = groups(items, view, list, bots, now, day)
    const sections: WidgetSection[] = []
    let kept = 0,
      waiting = 0
    for (const { kind, tasks, more } of made) {
      waiting += tasks.filter((item) => waitsOnYou(item, now, day)).length
      const rows = tasks.slice(0, widgetRows - kept).map((item) => row(item, kind, day, list, fixed))
      kept += rows.length
      sections.push({
        ...heading(kind, list, day),
        ...(kind.is === 'overdue' && { red: true }),
        rows,
        more: tasks.length - rows.length + more,
      })
    }
    while (sections.length > 1 && !sections.at(-1)!.rows.length) {
      const last = sections.pop()!
      sections.at(-1)!.more += last.more
    }
    return {
      at: now / 1000,
      waiting,
      sections,
      empty: empty(view, list),
      // A list's next tasks are counted under that list.
      count: made.reduce((sum, group) => sum + (group.kind.is === 'next' ? 0 : group.tasks.length), 0),
    }
  }
  return views.map(({ view, name }) => {
    const frames: WidgetFrame[] = []
    let last = ''
    for (const time of moments) {
      const made = frame(view, time),
        same = JSON.stringify({ ...made, at: 0 })
      if (same === last) continue
      last = same
      frames.push(made)
      if (frames.length >= widgetFrames) break
    }
    return { version: 1, name, frames }
  })
}
