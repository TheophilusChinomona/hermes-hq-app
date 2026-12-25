import { record } from '../src/shared/identity'
import type { TaskOps } from '../src/shared/tasks'
import type { GatewayBytes } from './gatewayHttp'
import { pageNames } from './taskPageNames'

type Read = (request: TaskOps['taskPage'][0]) => Promise<TaskOps['taskPage'][1]>

// On this Mac the add-on's gateway draws a goal's page, as it does for the iPhone. Its words come from the store,
// so an older add-on or a stopped gateway still has something to read.
export function localGoalPage(
  read: Read,
  bytes: GatewayBytes,
  known: (id: string) => boolean,
  scope: () => string | undefined,
): Read {
  return async (request) => {
    const page = await read(request)
    if (!request.id.startsWith('goal:')) return page
    const identity = scope()
    const current = () => !!identity && scope() === identity
    if (!current()) return page
    const html = await bytes(
      {
        profile: 'default',
        includeDefaultProfile: true,
        current,
        timeout: 15_000,
        path: '/api/plugins/hermes-hq-push/goals/' + encodeURIComponent(request.id.slice(5)) + '/page',
        query: { names: JSON.stringify(pageNames(record(request.names), known)) },
      },
      2 * 1024 * 1024,
    ).catch(() => undefined)
    if (!current()) throw Error('The connection changed. Reopen this goal.')
    return html ? { ...page, html: html.toString('utf8') } : page
  }
}
