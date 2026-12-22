// Persist the sample link across relaunches in the disposable fixture home.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { agentOperations as operations } from '../../electron/agent'
import { normalizeTask, normalizeTaskList, type TaskOps } from '../../src/shared/tasks'
import type { StoreChatLink } from '../../electron/taskChat'

export * from '../../electron/agent'

const linkFile = () => join(process.env.HQ_BOT_TEST_HOME!, 'fixture-task-chat')
let saved: ReturnType<typeof normalizeTaskList> | undefined
function tasks() {
  return (saved ??= normalizeTaskList({
    rev: 1,
    goals: [],
    suggestions: [],
    settings: {},
    sections: [{ id: 'design', name: 'Design', color: 'purple' }],
    tasks: [
      ...(process.env.HQ_FIXTURE_LARGE_LIST === '1'
        ? Array.from({ length: 1200 }, (_, i) => ({
            id: 'archive-' + i,
            rev: 1,
            title: 'Archived fixture ' + i,
            status: 'done',
            done_at: '2020-01-01',
          }))
        : []),
      { id: '1', rev: 1, title: 'Print the review drawings', section: 'design', priority: 2 },
      {
        id: '2',
        rev: existsSync(linkFile()) ? 2 : 1,
        chat: existsSync(linkFile()) ? { profile: 'jasper', session_id: readFileSync(linkFile(), 'utf8') } : undefined,
        title: 'Choose the finish for the prototype',
        status: 'needs_you',
        who: 'together',
        bot: 'jasper',
        status_note: 'Brushed or satin brass?',
      },
      { id: '3', rev: 1, title: 'Pick up the samples', section: 'design' },
      { id: '4', rev: 1, title: 'Confirm the delivery date', who: 'bot', bot: 'atlas' },
      {
        id: '5',
        rev: 1,
        title: 'Review the lighting plan',
        status: 'done',
        done_at: new Date().toISOString(),
      },
    ],
  }))
}

function update(id: string, rev: number, fields: object) {
  const list = tasks()
  const row = list.tasks.find((t) => t.id === id)
  if (!row || row.rev !== rev) throw Error('Task changed in HQ.')
  Object.assign(row, fields, { rev: rev + 1 })
  list.rev++
  return row
}

export function chatLinkStore() {
  return async ({ id, rev, bot, session_id }: StoreChatLink) => {
    const result = update(id, rev, { chat: { profile: bot, session_id } })
    if (id === '2' && bot === 'jasper') writeFileSync(linkFile(), session_id)
    return result
  }
}

export function agentOperations(...args: Parameters<typeof operations>) {
  return {
    ...operations(...args),
    tasks: async () => structuredClone(tasks()),
    taskCreate: async ({ fields }: TaskOps['taskCreate'][0]) => {
      const list = tasks()
      const task = normalizeTask({ ...fields, id: 'sample-' + ++list.rev, rev: 1 })
      list.tasks.push(task)
      return task
    },
    taskUpdate: async ({ id, rev, fields }: TaskOps['taskUpdate'][0]) => update(id, rev, fields),
  }
}
