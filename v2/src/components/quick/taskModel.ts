import { taskPosition, type TaskFilter } from '../../shared/taskViews'
import type { HQTask, TaskFields, TaskList } from '../../shared/tasks'
import type { HQGoal } from '../../shared/taskActions'
import type { Calendar } from '../../shared/taskSchedule'
import type { QuickAction } from '../../shared/quickActions'

export const taskFilters: [TaskFilter, string][] = [
  ['today', 'Today'],
  ['upcoming', 'Upcoming'],
  ['inbox', 'Inbox'],
  ['bots', 'Bots’ tasks'],
  ['open', 'Open tasks'],
  ['mine', 'Assigned to me'],
  ['all', 'All tasks'],
  ['logbook', 'Logbook'],
]
export function taskChoices(list?: TaskList): [TaskFilter, string][] {
  return [
    ...taskFilters,
    ...(list?.sections || []).map((s) => ['list:' + s.id, s.name] as [TaskFilter, string]),
  ]
}

export function taskTarget(a: QuickAction, list: TaskList) {
  const key = a.taskView || (a.kind === 'tasks' ? 'today' : 'all')
  const choices = taskChoices(list).filter(([id]) => id === key)
  if (choices.length !== 1 || key === 'list:') return
  const [view, label] = choices[0]
  return { view, label, section: view.startsWith('list:') ? view.slice(5) : '' }
}

export function quickTaskFields(
  title: string,
  bot: string,
  section: string,
  view: TaskFilter,
  list: TaskList,
  profiles: string[],
  dates: Calendar,
  together = false,
): TaskFields {
  if (!title.trim()) throw Error('Enter a task title.')
  if (list.enabled === false || view === 'logbook')
    throw Error('Open an available task list before adding a task.')
  if (section && list.sections?.filter((s) => s.id === section).length !== 1)
    throw Error('This list is unavailable. Choose another list.')
  if ((bot && !profiles.includes(bot)) || (view === 'bots' && !bot) || (view === 'mine' && bot))
    throw Error('Choose an available assignee for this view.')
  return {
    title: title.trim(),
    who: bot ? (together ? 'together' : 'bot') : 'me',
    ...(bot ? { bot } : {}),
    ...(section ? { section } : {}),
    ...(view === 'today' ? { due: dates.today } : view === 'upcoming' ? { due: dates.tomorrow } : {}),
  }
}

const dayLength = 86400000
const clamp = (n: number) => Math.min(1, Math.max(0, n))
const days = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / dayLength

// Match GoalViews in the native client. Calendar days are independent of the
// device offset and daylight saving. A stall needs 14 full days with no move.
export function goalProgress(goal: HQGoal, list: TaskList, dates: Calendar, now = Date.now()) {
  const tasks = list.tasks
    .filter((t) => t.goal === goal.id)
    .sort((a, b) => taskPosition(a) - taskPosition(b) || a.id.localeCompare(b.id))
  const open = tasks.filter((t) => t.status !== 'done')
  const { milestones, measure } = goal
  const current = milestones.find((m) => !m.done)
  const next =
    (current && open.find((t) => t.milestone === current.id)) ||
    open.find((t) => !t.milestone || !milestones.some((m) => m.id === t.milestone))
  const active = goal.status === 'active'
  const plan =
    active &&
    list.offers?.find((o) => o.goal === goal.id && o.kind === 'plan' && o.state === 'new' && !o.held)
  let fraction: number | undefined,
    line = 'No plan yet'
  if (measure) {
    const { start, now: value, target, unit } = measure
    const format = (n: number) =>
      (unit === '$' ? '$' : '') + n.toLocaleString('en-US', { maximumFractionDigits: 2 })
    fraction = target === start ? Number(value === target) : clamp((value - start) / (target - start))
    line =
      format(value) +
      (target < start ? ', down to ' : ' of ') +
      format(target) +
      (unit && unit !== '$' ? ' ' + unit : '')
  } else if (milestones.length || tasks.length) {
    const total = milestones.length || tasks.length
    const done = milestones.length ? milestones.filter((m) => m.done).length : tasks.length - open.length
    fraction = done / total
    line = done + ' of ' + total + (milestones.length ? ' milestone' + (total === 1 ? '' : 's') : ' complete')
  }
  const due = dates.day(goal.due)
  let pace = ''
  if (active && due) {
    const created = dates.day(goal.created_at) || due
    const span = days(created, due)
    const late = days(due, dates.today)
    if (late > 0) pace = late + (late === 1 ? ' day late' : ' days late')
    else if (fraction !== undefined) {
      const even = span > 0 ? clamp(days(created, dates.today) / span) : Number(dates.today >= due)
      const gap = even - fraction
      const behind = Math.max(1, Math.round(gap * Math.max(1, span)))
      pace =
        Math.abs(gap) <= 0.05
          ? 'on pace'
          : gap < 0
            ? 'ahead'
            : behind === 1
              ? '1 day behind'
              : behind < 7
                ? behind + ' days behind'
                : behind < 14
                  ? 'a week behind'
                  : Math.floor(behind / 7) + ' weeks behind'
    }
  }
  const movement = [
    goal.created_at,
    goal.status_at,
    goal.kept_at,
    measure?.at,
    ...milestones.map((m) => m.done_at),
    ...tasks.filter((t) => t.status === 'done').map((t) => t.done_at),
  ]
  const last = movement.reduce<number>((max, at) => {
    const stamp = Date.parse(at || '')
    return Number.isFinite(stamp) ? Math.max(max, stamp) : max
  }, -Infinity)
  const stalled = active && open.length && Number.isFinite(last) && now - last >= 14 * dayLength
  const stall = stalled
    ? 'Nothing has moved in ' +
      Math.max(14, days(dates.day(new Date(last).toISOString()), dates.today)) +
      ' days'
    : ''
  return { next, plan, line, fraction, pace, stall, due }
}

export function waitingOnYou(t: HQTask) {
  return t.status === 'needs_you' || t.status === 'ready'
}
