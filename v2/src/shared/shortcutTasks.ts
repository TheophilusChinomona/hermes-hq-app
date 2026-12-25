import { string } from './identity'
import { serializeTaskFields, type HQTask, type TaskList } from './tasks'
import type { ShortcutTask } from './macShortcuts'
import { taskGroups, type TaskView } from './taskViews'
import { taskCalendar } from './taskSchedule'

export function taskFromShortcut(list: TaskList, args: Record<string, unknown>, bot?: string) {
  const title = string(args.title).trim()
  const name = string(args.list).trim()
  if (!title) throw Error('Give the task a title.')
  const who = bot && args.who !== 'me' ? (args.who === 'bot' ? 'bot' : 'together') : 'me'
  const fields: Record<string, unknown> = { title, who }
  if (who !== 'me') fields.bot = bot
  if (name) {
    const rows = (list.sections ?? []).filter(
      (s) => s.id === name || s.name.toLocaleLowerCase() === name.toLocaleLowerCase(),
    )
    if (rows.length !== 1) throw Error('Choose a single existing task list.')
    fields.section = rows[0].id
  }
  if (args.repeat && (!list.repeats?.includes(string(args.repeat)) || !args.due))
    throw Error('Choose a supported repeat interval and a due date.')
  for (const key of ['due', 'starts', 'notes', 'tags', 'priority', 'repeat']) {
    if (args[key] !== undefined) fields[key] = args[key]
  }
  return serializeTaskFields(fields)
}

/** Your own lists, for Siri to file a task in. */
export function taskListChoices(list: TaskList) {
  return (list.sections ?? []).slice(0, 200).map(({ id, name }) => ({ id, name, detail: '' }))
}
export function shortcutTask(task: HQTask): ShortcutTask {
  return {
    id: task.id,
    title: task.title,
    notes: task.notes ?? '',
    tags: task.tags ?? [],
    done: task.status === 'done',
    flagged: task.priority === 1,
    ...(task.due && { due: task.due }),
    ...(task.created_at && { created: task.created_at }),
    ...(task.done_at && { finished: task.done_at }),
  }
}

export function taskToComplete(list: TaskList, query: string) {
  const q = query.trim().toLocaleLowerCase()
  if (!q) throw Error('Give the task name or ID.')
  const open = list.tasks.filter((t) => t.status !== 'done')
  const byId = open.find((t) => t.id === query.trim())
  if (byId) return byId
  const exact = open.filter((t) => t.title.toLocaleLowerCase() === q)
  const found = exact.length ? exact : open.filter((t) => t.title.toLocaleLowerCase().includes(q))
  if (found.length > 1) throw Error('More than one task matches. Use a unique title or task ID.')
  if (!found.length) throw Error('No matching open task.')
  return found[0]
}

export function taskTitles(
  list: TaskList,
  view: string,
  query: string,
  prefs: { language: string; timezone: string },
  botName: (id: string) => string,
  now?: Date,
) {
  if (!['all', 'inbox', 'today', 'upcoming'].includes(view)) throw Error('Choose a task view.')
  const dates = taskCalendar(prefs.language, prefs.timezone, now)
  const tasks = list.tasks.filter((t) => t.status !== 'done')
  const matches = query.trim()
    ? taskGroups({ ...list, tasks }, 'all', query, dates, botName).flatMap((g) => g.rows)
    : tasks
  return taskGroups({ ...list, tasks: matches }, view as TaskView, '', dates, botName).flatMap((g) =>
    g.rows.map((t) => t.title),
  )
}
