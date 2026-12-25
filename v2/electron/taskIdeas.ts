import { record, string } from '../src/shared/identity'
import type { IdeasLook } from '../src/shared/tasks'
import { GatewayHttpError, type GatewayHttp } from './gatewayHttp'

const root = '/api/plugins/hermes-hq-push/tasks/ideas'
const changed = 'The connection changed. Refresh Tasks and try again.'

// The iPhone's own routes for ideas. The add-on answers them on this Mac's gateway and on a remote one.
export function taskIdeas(
  http: GatewayHttp,
  scope: (write: boolean) => string | undefined,
  wrote = () => {},
) {
  async function request(path: string, method: 'GET' | 'POST') {
    const identity = scope(method === 'POST')
    if (!identity) throw Error('Reconnect to this gateway before opening Tasks.')
    const current = () => scope(method === 'POST') === identity
    try {
      const answer = await http({
        profile: 'default',
        path: root + path,
        method,
        includeDefaultProfile: true,
        current,
        timeout: 30_000,
        ...(method === 'POST' && { body: {} }),
      })
      if (!current()) throw Error(changed)
      return answer
    } catch (error) {
      if (!current()) throw Error(changed)
      if (error instanceof GatewayHttpError && error.status === 404)
        throw Error('Update the HQ Tasks add-on to use this feature.')
      throw error
    } finally {
      if (method === 'POST') wrote()
    }
  }
  return {
    taskIdeas: async (): Promise<IdeasLook> => {
      const page = await request('', 'GET')
      const at = string(page.at)
      return {
        on: page.on === true,
        at: /^([01]\d|2[0-3]):[0-5]\d$/.test(at) ? at : '07:30',
        ranAt: Number.isFinite(Date.parse(string(page.ran_at))) ? string(page.ran_at) : '',
        looking: page.looking === true,
      }
    },
    // False when one was already asked for in the last 15 minutes. That look still answers.
    taskIdeasLook: async () => ({ started: (await request('/run', 'POST')).started === true }),
    taskIdeaRestore: async ({ id }: { id: string }) => {
      if (typeof id !== 'string' || !id || id.length > 128 || /[\x00-\x1f/\\]/.test(id))
        throw Error('Refresh Tasks and check the changes.')
      try {
        await request('/' + encodeURIComponent(id) + '/restore', 'POST')
      } catch (error) {
        if (error instanceof GatewayHttpError && error.status === 409)
          throw Error('This suggestion changed in HQ. Refresh before trying again.')
        throw error
      }
    },
  }
}

// The gateway's answer to a goal's own chat link. Only a chat made by goalChats reaches this.
export function goalLinkStore(http: GatewayHttp, scope: () => string | undefined, wrote = () => {}) {
  return async (link: { id: string; rev: number; bot: string; session_id: string }) => {
    const identity = scope()
    const current = () => !!identity && scope() === identity
    if (!current()) throw Error(changed)
    try {
      const answer = await http({
        profile: 'default',
        path: '/api/plugins/hermes-hq-push/goals/' + encodeURIComponent(link.id),
        method: 'PATCH',
        includeDefaultProfile: true,
        current,
        body: { rev: link.rev, chat: { profile: link.bot, session_id: link.session_id } },
      })
      if (!current()) throw Error(changed)
      return record(answer.goal ?? answer)
    } catch (error) {
      if (error instanceof GatewayHttpError && error.status === 409)
        throw Error('This task or goal changed in HQ. Refresh and review it before saving.')
      throw error
    } finally {
      wrote()
    }
  }
}
