import type { TaskMeasure } from './taskActions'
import type { Calendar } from './taskSchedule'
import type { HQTask, ListedGoal, TaskList } from './tasks'
import { goalTasks } from './goalChat'

// When HQ speaks up about a goal: nothing has moved for two weeks, or it looks finished. The same rules as the iPhone.

const day = 86_400_000
type Goal = Pick<
  ListedGoal,
  'id' | 'status' | 'milestones' | 'measure' | 'created_at' | 'status_at' | 'kept_at'
>

/** The first open task of the milestone the goal is on, or the first open one under no milestone. */
export function goalNextTask(goal: Pick<Goal, 'id' | 'milestones'>, tasks: HQTask[]) {
  const open = goalTasks(tasks, goal.id).filter((t) => t.status !== 'done')
  const current = goal.milestones.find((m) => !m.done)
  return (
    (current && open.find((t) => t.milestone === current.id)) ||
    open.find((t) => !t.milestone || !goal.milestones.some((m) => m.id === t.milestone))
  )
}

export type GoalStall = { days: number; task: HQTask; since: string }
/** An active goal with open tasks and no sign of life for 14 full days. `kept`: Keep Going on this device. */
export function goalStall(
  goal: Goal,
  tasks: HQTask[],
  dates: Pick<Calendar, 'day' | 'today'>,
  now = Date.now(),
  kept = 0,
): GoalStall | undefined {
  const mine = goalTasks(tasks, goal.id)
  const open = mine.filter((t) => t.status !== 'done')
  if (goal.status !== 'active' || !open.length) return
  const moved = [
    goal.created_at,
    goal.status_at,
    goal.kept_at,
    goal.measure?.at,
    ...goal.milestones.map((m) => m.done_at),
    ...mine.filter((t) => t.status === 'done').map((t) => t.done_at),
  ]
    .map((at) => Date.parse(at || ''))
    .filter(Number.isFinite)
  if (kept) moved.push(kept)
  if (!moved.length) return
  const last = Math.max(...moved)
  if (now - last < 14 * day) return
  const from = new Date(last).toISOString()
  const task = goalNextTask(goal, tasks) ?? open[0]
  return {
    days: Math.max(14, Math.round((Date.parse(dates.today) - Date.parse(dates.day(from))) / day)),
    task,
    since: Number.isFinite(Date.parse(task.created_at || '')) ? task.created_at! : from,
  }
}

export type GoalOffer = { key: string; signature: string; milestone?: { id: string; title: string } }
/** A milestone whose tasks are all done, else a goal whose milestones are. `notYet` holds until something under it changes. */
export function goalOffer(
  goal: Pick<Goal, 'id' | 'status' | 'milestones'>,
  tasks: HQTask[],
  notYet: Record<string, string> = {},
): GoalOffer | undefined {
  if (goal.status !== 'active') return
  const mine = goalTasks(tasks, goal.id)
  for (const { id, title, done } of goal.milestones) {
    const under = mine.filter((t) => t.milestone === id)
    if (done || !under.length || under.some((t) => t.status !== 'done')) continue
    const key = 'milestone:' + id
    const signature = under.map((t) => t.id + '=1').join(',')
    if (notYet[key] !== signature) return { key, signature, milestone: { id, title } }
  }
  if (!goal.milestones.length || goal.milestones.some((m) => !m.done)) return
  const key = 'goal:' + goal.id
  const signature = goal.milestones.map((m) => m.id + '=1').join(',')
  if (notYet[key] !== signature) return { key, signature }
}

/** The lead says a milestone, or the goal itself, looks done. It never ticks it on its own. */
export function leadDone(goal: Pick<ListedGoal, 'status' | 'milestones' | 'done'>) {
  const { done } = goal
  if (goal.status !== 'active' || !done) return
  if (done.what === 'goal') return { ...done, milestone: undefined }
  const milestone = goal.milestones.find((m) => m.id === done.what && !m.done)
  return milestone && { ...done, milestone }
}

/** Where a Bot reads the number and when it last looked: "TestFlight · 8:02 AM". Nothing when the number is yours. */
export function sourceWords(
  measure: TaskMeasure,
  dates: Pick<Calendar, 'day' | 'today' | 'label' | 'timeLabel'>,
  name: (bot: string) => string,
) {
  const { source } = measure
  if (!source || source === 'you') return ''
  const at = [measure.checked_at, measure.at].find((value) => value && dates.day(value))
  const when = at && (dates.day(at) === dates.today ? dates.timeLabel(at) : dates.label(dates.day(at)))
  return [source.what.trim() || name(source.bot), when].filter(Boolean).join(' · ')
}

type Told = Record<string, number>
const kept = 200
/** Whether taking this plan is news to the goal's lead. The answer has to come from the gateway, for a tap made here. */
export function planToTell(list: Pick<TaskList, 'offers' | 'goals' | 'teams'>, id: string, told: Told) {
  const offer = list.offers?.find((o) => o.id === id)
  const goal = list.goals?.find((g) => g.id === offer?.goal)
  if (
    !list.teams ||
    offer?.kind !== 'plan' ||
    offer.state !== 'accepted' ||
    told[id] ||
    !goal?.lead ||
    goal.status !== 'active'
  )
    return
  return { offer, goal }
}
/** Notes it as told. Only the newest 200 within 30 days are kept. */
export function markTold(told: Told, id: string, now = Date.now()): Told {
  return Object.fromEntries(
    Object.entries({ ...told, [id]: now })
      .filter(([, at]) => now - at < 30 * day)
      .sort((a, b) => b[1] - a[1])
      .slice(0, kept),
  )
}
