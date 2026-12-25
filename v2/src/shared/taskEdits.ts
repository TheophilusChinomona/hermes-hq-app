import type { TaskStatus, HQTask, TaskFields, TaskList } from './tasks'
import { taskPosition } from './taskViews'

// One-step edits from a task row. Each returns only the fields that change, so
// a menu choice never rewrites notes, steps or a schedule it did not touch.

export function assignFields(
  task: HQTask,
  who: 'me' | 'together' | 'bot',
  bot: string | null,
  fields = false,
): TaskFields | undefined {
  const helper = who === 'me' ? null : bot || 'default'
  if (task.who === who && (who === 'me' || (task.bot || 'default') === helper)) return
  return {
    who,
    bot: helper,
    // A Bot's own task never repeats. An older store keeps repeats on personal tasks only.
    ...((who === 'bot' || (who === 'together' && !fields)) && task.repeat ? { repeat: null } : {}),
    ...(who === 'me' && task.steps?.some((step) => step.who === 'bot')
      ? { steps: task.steps.map((step) => ({ ...step, who: 'me' as const })) }
      : {}),
  }
}

// A Bot that was not on the task before is asked at once, unless its chat is already linked.
export function assignmentAsks(task: HQTask, change: TaskFields) {
  if (!change.bot || !change.who || change.who === 'me') return false
  const before = task.who === 'me' ? undefined : task.bot || 'default'
  return before !== change.bot && task.chat?.profile !== change.bot
}

export function moveFields(
  task: HQTask,
  section: string | null,
  tasks: HQTask[],
  now = Date.now(),
): TaskFields | undefined {
  if ((task.section || null) === section) return
  const others = tasks.filter((item) => item.id !== task.id && (item.section || null) === section)
  const last = others.length ? Math.max(...others.map(taskPosition)) : now / 1000
  return { section, position: last + 1 }
}

export function goalFields(
  task: HQTask,
  goal: string | null,
  milestone: string | null,
  goals: TaskList['goals'] = [],
): TaskFields | undefined {
  const target = goals.find((item) => item.id === goal)
  if (goal && !target) return
  const step = target?.milestones.some((item) => item.id === milestone) ? milestone : null
  if ((task.goal || null) === goal && (task.milestone || null) === step) return
  return { goal, milestone: step }
}

export function clearDue(task: HQTask): TaskFields {
  return { due: null, ...(task.alert != null ? { alert: null } : {}) }
}

export function duplicateFields(
  task: HQTask,
  support: { fields?: boolean; goals?: boolean },
  id: () => string = () => crypto.randomUUID(),
): TaskFields {
  const who = task.who || 'me'
  const repeats = who === 'me' || (who === 'together' && support.fields)
  return {
    title: task.title,
    who,
    bot: who === 'me' ? null : task.bot || 'default',
    ...(task.notes ? { notes: task.notes } : {}),
    ...(task.due ? { due: task.due } : {}),
    ...(task.repeat && repeats ? { repeat: task.repeat } : {}),
    ...(task.section ? { section: task.section } : {}),
    ...(task.steps?.length ? { steps: task.steps.map((step) => ({ ...step, id: id(), done: false })) } : {}),
    ...(support.goals && task.goal ? { goal: task.goal, milestone: task.milestone || null } : {}),
    ...(support.fields
      ? {
          ...(task.priority ? { priority: task.priority } : {}),
          ...(task.tags?.length ? { tags: task.tags } : {}),
          ...(task.starts ? { starts: task.starts } : {}),
          ...(task.alert != null ? { alert: task.alert } : {}),
        }
      : {}),
  }
}

// Steps read the same way on every device: what is left first, then what is done.
export function stepOwnerShown(owner: TaskFields['who'], who: 'me' | 'bot') {
  return (owner || 'me') !== 'me' || who === 'bot'
}

// The gateway keeps one Tasks order for every device. Title and manual order
// exist only on desktop, so they stay on this device.
const synced: Record<string, string> = { default: 'smart', due: 'due', priority: 'priority', added: 'added' }
export const localSorts = ['title', 'position']

export function gatewaySort(sort: string): string | undefined {
  return Object.hasOwn(synced, sort) ? synced[sort] : undefined
}

export function shownSort(gateway: string | undefined, local: string | undefined): string {
  if (local && (localSorts.includes(local) || (!gateway && gatewaySort(local)))) return local
  return Object.keys(synced).find((key) => synced[key] === gateway) ?? 'default'
}

/** What choosing a status does. Done, and coming back from it, are the circle's own click, with its Undo. */
export function statusChange(task: Pick<HQTask, 'status'>, status: TaskStatus) {
  if (status === task.status) return
  return status === 'done' || (task.status === 'done' && status === 'open') ? ('toggle' as const) : { status }
}
