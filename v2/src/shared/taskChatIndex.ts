import type { CanonicalSessionListRow } from '../../vendor/hermes/gateway-contract.generated'
import { ordinaryChat } from './sessionVisibility'
import type { TaskList } from './tasks'

// Only a current Tasks link can make a hidden conversation discoverable.
// Never list other hidden sessions or infer ownership from a chat title.
export type TaskChatRow = CanonicalSessionListRow & { task_id: string; done: boolean }
export function taskChatIndex(list: TaskList) {
  const groups = new Map<string, TaskChatRow[]>()
  const seen = new Set<string>()
  if (list.enabled === false) return groups
  for (const task of list.tasks) {
    if (!task.chat || task.queued) continue
    const { profile, session_id: id } = task.chat
    if (!profile || !id || id === 'draft-new' || (task.who !== 'me' && task.bot !== profile)) continue
    const key = JSON.stringify([profile, id])
    if (!ordinaryChat({ id }) || seen.has(key)) continue
    seen.add(key)
    const rows = groups.get(profile) ?? []
    const started = Date.parse(task.created_at || '')
    rows.push({
      id, session_id: id, task_id: task.id, title: 'Task: ' + task.title,
      source: 'gui', started_at: Number.isFinite(started) ? started : null,
      message_count: 0, running: false, done: task.status === 'done',
    })
    groups.set(profile, rows)
  }
  return groups
}

// Task-owned rows can be opened and searched. Session mutations stay in Tasks.
export function isTaskRow(row: CanonicalSessionListRow): row is TaskChatRow {
  return 'task_id' in row && typeof row.task_id === 'string'
}
