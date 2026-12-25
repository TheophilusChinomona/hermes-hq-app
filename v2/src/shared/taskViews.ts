import type { HQTask, TaskList } from './tasks'

export type TaskView = 'today' | 'logbook' | 'upcoming' | 'inbox' | 'bots' | 'all' | `list:${string}`
// Older desktop Favorites include two additional filters on All tasks.
export type TaskFilter = TaskView | 'open' | 'mine'
export type TaskDestination = TaskFilter | 'suggestions' | 'goals'
type Group = { label: string; rows: HQTask[]; more?: number; view?: TaskView; stale?: boolean }

// An all-day due date belongs to that calendar day, even west of UTC. An
// instant, including a Bot update, belongs to the selected display time zone.
export function taskDates(language: string, timezone: string, now = new Date()) {
  const timeZone = timezone || undefined
  const days = new Intl.DateTimeFormat('sv-SE', { timeZone })
  const dates = new Intl.DateTimeFormat(language || undefined, {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
  })
  const clock = new Intl.DateTimeFormat(language || undefined, {
    timeZone,
    hour: 'numeric',
    minute: '2-digit',
  })
  const today = days.format(now)
  const tomorrow = new Date(Date.parse(today) + 86400000).toISOString().slice(0, 10)
  function day(raw?: string | null) {
    if (!raw || !Number.isFinite(Date.parse(raw))) return ''
    return raw.length === 10 ? raw : days.format(new Date(raw))
  }
  function label(raw?: string | null) {
    const date = day(raw)
    if (!date || !raw) return ''
    const name = date === today ? 'Today' : date === tomorrow ? 'Tomorrow' : dates.format(new Date(date))
    return raw.length > 10 ? name + ' · ' + clock.format(new Date(raw)) : name
  }
  const timeLabel = (raw?: string | null) =>
    raw && raw.length > 10 && day(raw) ? clock.format(new Date(raw)) : ''
  return { today, tomorrow, day, label, timeLabel }
}

// HQ uses zero as the missing position on older lists, including on iOS.
export function taskPosition(task: Pick<HQTask, 'position' | 'created_at'>) {
  return task.position || Date.parse(task.created_at || '') / 1000 || 0
}

const ordered = (a: HQTask, b: HQTask) => taskPosition(a) - taskPosition(b)
const byDue = (a: HQTask, b: HQTask) => (a.due || 'z').localeCompare(b.due || 'z') || ordered(a, b)
const waiting = (t: HQTask) => t.status === 'ready' || t.status === 'needs_you'
const personal = (t: HQTask) => t.who !== 'bot' || waiting(t)

const touched = (t: HQTask) => Date.parse(t.updated_at || '') || Date.parse(t.created_at || '') || 0

// An open task a Bot added, with no date, that nobody changed for two weeks. Keep, a date or work on it takes it out.
export function isStale(task: HQTask, now = Date.now()) {
  const last = touched(task)
  return task.status === 'open' && !task.due && !!task.createdBy && task.createdBy !== 'you' &&
    last > 0 && now - last >= 14 * 86400000
}

// The week, its selected day and the full list must count each task on the
// same date. Work that already started stays in Today until it is done.
export function taskDay(task: HQTask, { day, today }: ReturnType<typeof taskDates>) {
  if (task.status === 'done' || !personal(task)) return ''
  const start = day(task.starts)
  const due = day(task.due)
  if (start && start > today) return start
  if (due && due < today) return ''
  return start ? today : due
}

// Keep Bot-only work off the user's day until it needs a response. The same
// shared list supplies the calendar, unfiled tasks, individual lists and Bots.
export function taskGroups(
  { tasks, sections = [] }: TaskList,
  view: TaskFilter,
  query: string,
  dates: ReturnType<typeof taskDates>,
  botName: (id: string) => string,
  selectedDay = '',
  now = Date.now(),
) {
  const { today, day, label } = dates
  const groups: Group[] = []
  function add(label: string, rows: HQTask[]) {
    if (rows.length) groups.push({ label, rows })
  }
  const q = query.trim().toLocaleLowerCase()
  const lists = new Map(sections.map((s) => [s.id, s.name]))
  const items = !q
    ? tasks
    : tasks.filter((t) =>
        [
          t.title,
          t.notes,
          t.status_note,
          t.bot && botName(t.bot),
          t.section && lists.get(t.section),
          ...(t.tags || []),
          ...(t.steps?.map((s) => s.title) || []),
        ]
          .join(' ')
          .toLocaleLowerCase()
          .includes(q),
      )
  const open = items.filter((t) => t.status !== 'done')
  const done = items
    .filter((t) => t.status === 'done')
    .sort((a, b) => (b.done_at || '').localeCompare(a.done_at || ''))
  if (!q && (view === 'open' || view === 'mine')) {
    add(view === 'mine' ? 'Assigned to me' : 'Open', open.filter(t => view === 'open' || t.who === 'me').sort(byDue))
  } else if (view !== 'logbook' && (q || view === 'all')) {
    add(q ? 'Matching tasks' : 'Open', open.sort(byDue))
    add('Completed', done)
  } else if (view === 'logbook') {
    const days = new Map<string, HQTask[]>()
    for (const task of done) {
      const date = day(task.done_at) || 'Earlier'
      if (!days.has(date)) days.set(date, [])
      days.get(date)!.push(task)
    }
    for (const [date, rows] of days) add(label(date) || date, rows)
  } else if (view === 'today') {
    const mine = open.filter(personal)
    const ready = mine.filter((t) => day(t.starts) <= today)
    const overdue = ready.filter((t) => day(t.due) && day(t.due) < today)
    const current = ready.filter((task) => taskDay(task, dates) === today)
    add('Overdue', overdue.sort(byDue))
    add(
      'Today',
      current.sort((a, b) => (a.priority || 4) - (b.priority || 4) || byDue(a, b)),
    )
    const shown = new Set([...overdue, ...current])
    add(
      'Waiting on you',
      mine.filter((t) => waiting(t) && !shown.has(t) && (t.status === 'needs_you' || day(t.starts) <= today)),
    )
    for (const list of sections) {
      if (list.today === false) continue
      const next = ready
        .filter((t) => t.section === list.id && !waiting(t) && !day(t.due) && !shown.has(t))
        .sort(ordered)
      if (next.length)
        groups.push({
          label: 'Next in ' + list.name,
          rows: next.slice(0, 3),
          more: next.length - 3,
          view: `list:${list.id}`,
        })
    }
    add(
      'Completed today',
      done.filter((t) => t.who !== 'bot' && day(t.done_at) === today),
    )
  } else if (view === 'upcoming' || view === 'bots') {
    const buckets = new Map<string, HQTask[]>()
    for (const task of open) {
      const key = view === 'bots' ? task.bot || 'default' : taskDay(task, dates)
      if (view === 'bots' ? task.who !== 'bot' : selectedDay ? key !== selectedDay : key <= today) continue
      if (!buckets.has(key)) buckets.set(key, [])
      buckets.get(key)!.push(task)
    }
    for (const key of [...buckets.keys()].sort()) {
      add(view === 'bots' ? botName(key) : label(key), buckets.get(key)!.sort(byDue))
    }
    if (view === 'bots')
      add(
        'Completed',
        done.filter((t) => t.who === 'bot'),
      )
  } else {
    const matches = (t: HQTask) =>
      view === 'inbox' ? t.who !== 'bot' && !lists.has(t.section || '') : t.section === view.slice(5)
    const rows = open.filter(matches)
    const stale = view === 'inbox' ? rows.filter((t) => isStale(t, now)) : []
    add(view === 'inbox' ? 'Inbox' : lists.get(view.slice(5)) || 'Tasks', rows.filter((t) => !stale.includes(t)).sort(ordered))
    // The longest forgotten first.
    if (stale.length) groups.push({
      label: 'Still Need These?',
      rows: stale.sort((a, b) => touched(a) - touched(b) || a.id.localeCompare(b.id)),
      stale: true,
    })
    add('Completed', done.filter(matches))
  }
  return groups
}

// The number beside each main view: its open tasks. Today counts what is dated or waits on you, because a
// list's next tasks are counted on the list. Goals counts the active ones.
export function taskCounts(list: TaskList, dates: ReturnType<typeof taskDates>, now = Date.now()) {
  const open = (view: TaskView) => taskGroups(list, view, '', dates, (id) => id, '', now)
    .filter((group) => !group.view)
    .reduce((n, group) => n + group.rows.filter((t) => t.status !== 'done').length, 0)
  return {
    today: open('today'),
    upcoming: open('upcoming'),
    inbox: open('inbox'),
    bots: open('bots'),
    goals: list.goals?.filter((goal) => goal.status === 'active').length ?? 0,
  }
}

// Count the displayed rows before focusing on requests. Dated requests
// already live under Today or Overdue and must be included exactly once.
export function taskSummary(groups: Group[]) {
  const rows = groups.flatMap((group) => group.rows)
  return {
    total: rows.length,
    done: rows.filter((t) => t.status === 'done').length,
    waiting: rows.filter(waiting),
  }
}
