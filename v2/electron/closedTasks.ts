import type { Profiles } from './profiles'
import type { Hermes } from './gateway'
import { gatewayHttp } from './gatewayHttp'
import { remoteTasks } from './remoteTasks'
import type { AuthenticatedFetch } from './remoteTransport'
import type { HQTask, TaskOps } from '../src/shared/tasks'
import type { TasksSource } from './tasksWidget'

/** A ticked circle, as Tasks saves it. */
export const finished = (task: HQTask, timezone: string): TaskOps['taskUpdate'][0] => ({
  profile: 'default',
  id: task.id,
  rev: task.rev,
  fields: { status: 'done' },
  timezone,
})

/** Tasks on a saved gateway whose window is closed: read, and one task finished. It opens no chat connection. */
export function closedTasks(
  fetch: AuthenticatedFetch,
  current: () => boolean,
  writable: () => boolean,
): TasksSource {
  const http = gatewayHttp({ peekClient: () => undefined } as unknown as Hermes, fetch)
  const profiles: Pick<Profiles, 'known'> = { known: () => true }
  const { ops, readSnapshot } = remoteTasks(http, profiles, () => (current() ? 'closed' : undefined))
  return {
    current,
    writable,
    read: readSnapshot,
    finish: (task, timezone) => ops.taskUpdate(finished(task, timezone)),
  }
}
