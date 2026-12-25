import { goalKept } from '../goalMemory'
import { leadDone } from '../shared/goalCare'
import { goalTasks } from '../shared/goalChat'
import { uiText } from '../shared/localization'
import type { HQTask, ListedGoal, TaskList } from '../shared/tasks'
import type { Calendar } from '../shared/taskSchedule'
import { goalProgress } from './quick/taskModel'

// What a goal says on its card, on Today's shelf and under its page's heading. The same rules and words as the iPhone.

const dayLength = 86_400_000
const days = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / dayLength)
export const fillWords = (key: string, ...values: (string | number)[]) =>
  uiText(key).replace(/%(?:(\d)\$)?@/g, (_, at) => String(values[at ? Number(at) - 1 : 0] ?? ''))
/** A sentence with a number in it, looked up with the number taken out. */
const counted = (text: string) => {
  const n = /\d+/.exec(text)?.[0]
  return n ? fillWords(text.replace(n, '%@'), n) : uiText(text)
}

/** Smallest first. A goal without a place goes by when it was added. */
export const goalPlace = (goal: Pick<ListedGoal, 'position' | 'created_at'>) =>
  goal.position || Date.parse(goal.created_at || '') / 1000 || 0

const byPlace = (a: ListedGoal, b: ListedGoal) => goalPlace(a) - goalPlace(b) || (a.id < b.id ? -1 : 1)
const settled = (goal: ListedGoal) => Date.parse(goal.status_at || '') || 0
const latest = (a: ListedGoal, b: ListedGoal) => settled(b) - settled(a) || (a.id < b.id ? 1 : -1)

/** Active and Someday in your order, then Achieved and Let Go, the latest first. */
export function goalSections(goals: ListedGoal[]) {
  const of = (status: ListedGoal['status']) => goals.filter((goal) => goal.status === status)
  return [
    { id: 'active' as const, title: 'Active', goals: of('active').sort(byPlace), folds: false },
    { id: 'paused' as const, title: 'Someday', goals: of('paused').sort(byPlace), folds: false },
    { id: 'achieved' as const, title: 'Achieved', goals: of('achieved').sort(latest), folds: true },
    { id: 'let_go' as const, title: 'Let Go', goals: of('let_go').sort(latest), folds: true },
  ].filter((section) => section.goals.length)
}

/** "Jan 31", with the year when it is another one. */
export function monthDay(
  day: string,
  today: string,
  language = '',
  year = day.slice(0, 4) !== today.slice(0, 4),
) {
  return new Intl.DateTimeFormat(language || undefined, {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
    ...(year && { year: 'numeric' }),
  }).format(new Date(day))
}
/** A small row has no room for a year, so a date within about a year goes without one, even across New Year. */
function shortDay(day: string, today: string, language: string) {
  const [a, b] = [today, day].map((d) => d.split('-').map(Number))
  let months = (b[0] - a[0]) * 12 + b[1] - a[1]
  if (months > 0 && b[2] < a[2]) months--
  else if (months < 0 && b[2] > a[2]) months++
  return monthDay(day, today, language, months < -1 || months > 10)
}

function amount(value: number, unit: string) {
  return (unit === '$' ? '$' : '') + value.toLocaleString('en-US', { maximumFractionDigits: 2 })
}
function countLine(goal: ListedGoal, tasks: HQTask[]) {
  const { milestones, measure } = goal
  if (measure)
    return fillWords(
      measure.target < measure.start ? '%1$@, down to %2$@' : '%1$@ of %2$@',
      amount(measure.now, measure.unit),
      amount(measure.target, measure.unit),
    )
  const steps = milestones.length ? milestones.map((m) => m.done) : tasks.map((t) => t.status === 'done')
  if (!steps.length) return uiText('No plan yet')
  const noun = (milestones.length ? 'milestone' : 'task') + (steps.length === 1 ? '' : 's')
  return fillWords('%1$@ of %2$@ ' + noun, steps.filter(Boolean).length, steps.length)
}
const states = { paused: 'Paused', achieved: 'Achieved', let_go: 'Let go' }
function statusLine(goal: ListedGoal, dates: Calendar, language: string) {
  if (goal.status === 'active') return ''
  const day = dates.day(goal.status_at) || dates.day(goal.updated_at)
  return day
    ? fillWords(states[goal.status] + ' %@', monthDay(day, dates.today, language))
    : uiText(states[goal.status])
}

export type GoalNext = { task?: HQTask; words: string; plan?: boolean }
export type GoalCard = {
  goal: ListedGoal
  title: string
  fraction?: number
  /** "340 of 1,000 · by Jan 31", or "Paused Nov 30". */
  line: string
  /** "340 · by Jan 31", for the shelf. */
  short: string
  pace?: { words: string; tone: 'good' | 'behind' | 'late' }
  /** "Nothing has moved in 16 days". */
  stall: string
  next: GoalNext
  /** The Bots on it, the lead first. */
  team: string[]
  /** Something from the lead waits for your answer. */
  waits: boolean
  quiet: boolean
}

/** Everything one goal's card says. `kept`: when Keep Going was chosen on this device. */
export function goalCard(
  goal: ListedGoal,
  list: TaskList,
  dates: Calendar,
  language = '',
  kept = goalKept()[goal.id],
  now = Date.now(),
): GoalCard {
  const tasks = goalTasks(list.tasks, goal.id)
  const { next, plan, fraction, pace, stall, due } = goalProgress(goal, list, dates, now, kept)
  const active = goal.status === 'active'
  const by = (day: string) => fillWords('by %@', day)
  const { measure, milestones } = goal
  const steps = milestones.length ? milestones.map((m) => m.done) : tasks.map((t) => t.status === 'done')
  const short = measure
    ? amount(measure.now, measure.unit)
    : steps.length
      ? fillWords('%1$@ of %2$@', steps.filter(Boolean).length, steps.length)
      : ''
  return {
    goal,
    title: goal.title || uiText('Untitled Goal'),
    fraction,
    line: active
      ? [countLine(goal, tasks), due && by(monthDay(due, dates.today, language))].filter(Boolean).join(' · ')
      : statusLine(goal, dates, language),
    short: [short, due && by(shortDay(due, dates.today, language))].filter(Boolean).join(' · '),
    ...(pace && {
      pace: {
        words: counted(pace),
        tone: pace.endsWith('late')
          ? ('late' as const)
          : pace.endsWith('behind')
            ? ('behind' as const)
            : ('good' as const),
      },
    }),
    stall: stall && counted(stall),
    // A waiting plan never hides a task you could do now.
    next:
      active && next
        ? { task: next, words: fillWords('Next: %@', next.title || uiText('Untitled Task')) }
        : plan && list.teams
          ? { words: uiText('Plan to look at'), plan: true }
          : { words: fraction === undefined ? uiText('No plan yet') : uiText('Nothing next') },
    team: list.teams ? [...new Set([goal.lead, ...goal.helpers].filter((id): id is string => !!id))] : [],
    waits:
      !!list.teams &&
      (!!leadDone(goal) ||
        !!list.offers?.some((o) => o.goal === goal.id && o.kind !== 'list' && o.state === 'new' && !o.held)),
    quiet: !active,
  }
}

/** "Led by Ivy, with Wren. Waiting for your answer." */
export function teamWords(
  { goal, team, waits }: Pick<GoalCard, 'goal' | 'team' | 'waits'>,
  name: (bot: string) => string,
  language = '',
) {
  if (!team.length) return ''
  const list = (ids: string[]) => new Intl.ListFormat(language || undefined).format(ids.map(name))
  const who = !goal.lead
    ? fillWords('Helped by %@', list(team))
    : team.length > 1
      ? fillWords('Led by %1$@, with %2$@', name(team[0]), list(team.slice(1)))
      : fillWords('Led by %@', name(team[0]))
  return who + '. ' + (waits ? uiText('Waiting for your answer.') : '')
}

/** The line under a goal's heading: "25% · an even pace would be 35% today", then how long is left. */
export function goalBar(goal: ListedGoal, list: TaskList, dates: Calendar, now = Date.now()) {
  const { fraction, pace, due } = goalProgress(goal, list, dates, now)
  const parts: string[] = []
  if (fraction === undefined) parts.push(uiText('No plan yet'))
  else {
    parts.push(
      goal.measure ? Math.floor(fraction * 100) + '%' : countLine(goal, goalTasks(list.tasks, goal.id)),
    )
    if (pace.endsWith('behind')) {
      const created = dates.day(goal.created_at) || due
      const span = days(created, due)
      const even =
        span > 0 ? Math.min(1, Math.max(0, days(created, dates.today) / span)) : Number(dates.today >= due)
      parts.push(fillWords('an even pace would be %@ today', Math.floor(even * 100) + '%'))
    } else if (pace && !pace.endsWith('late')) parts.push(counted(pace))
  }
  const left =
    due && (goal.status === 'active' || goal.status === 'paused') ? days(dates.today, due) : undefined
  if (left !== undefined)
    parts.push(
      left === 0
        ? uiText('Due today')
        : left < 0
          ? counted(-left + (left === -1 ? ' day late' : ' days late'))
          : left === 1
            ? counted('1 day left')
            : left <= 60
              ? counted(left + ' days left')
              : counted(Math.floor(left / 7) + ' weeks left'),
    )
  return parts.join(' · ')
}

/** Today leads with your active goals. Hidden in a search and while one Bot is picked. */
export function shelfGoals(
  list: TaskList,
  { today, searching, bot }: { today: boolean; searching: boolean; bot: string },
) {
  if (!today || searching || (bot && bot !== '@me') || !list.settings?.goals || !list.goals) return []
  return list.goals.filter((goal) => goal.status === 'active').sort(byPlace)
}
