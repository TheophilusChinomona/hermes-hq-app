import { record, string } from '../src/shared/identity'
import type { JobExtrasReply, JobExtrasRequest } from '../src/shared/jobExtras'
import { validProfile } from './connection'
import { GatewayHttpError, type GatewayHttp } from './gatewayHttp'
import { cleanJob } from './remoteJobs'

export type JobExtrasOps = { jobExtras: [JobExtrasRequest, JobExtrasReply] }
type Row = Record<string, unknown>

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const jobID = (id: unknown): id is string =>
  typeof id === 'string' && /^[\w.-]{1,150}$/.test(id) && !['unknown', '.', '..'].includes(id)
const invalid = 'Select a valid job for this Bot.'
const unsupported = 'This gateway cannot save a paused job.'

/** Job features that came with Hermes 1.1. The same service serves this Mac and remote gateways. */
export function jobExtras(http: GatewayHttp, owner: (profile: string) => string | undefined) {
  const saving = new Set<string>()
  return async (q: JobExtrasRequest): Promise<JobExtrasReply> => {
    const { profile } = q
    const target = owner(profile)
    if (!target || !validProfile(profile) || profile.toLowerCase() === 'all') throw Error(invalid)
    const send = (path: string, rest: { method?: 'POST' | 'PUT' | 'DELETE'; body?: unknown; query?: Record<string, string> } = {}) => {
      if (owner(profile) !== target) throw Error('The gateway changed. Reopen Jobs before trying again.')
      return http({ profile, path: '/api/cron/' + path, includeDefaultProfile: true, ...(rest.method ? { timeout: 90000 } : {}), ...rest })
    }
    // Hermes can also match a job by its name, or in another profile. Only an exact row in this Bot’s own list counts.
    const find = async (id: string): Promise<Row | undefined> => {
      if (!jobID(id)) throw Error(invalid)
      const list = await send('jobs')
      const rows = list.items ?? list.jobs
      if (!Array.isArray(rows)) throw Error('Hermes could not list the jobs. Try again.')
      const found = rows.map(record).filter((row) => row.id === id && row.profile === profile)
      if (found.length > 1) throw Error(invalid)
      return found[0]
    }
    const pausedTarget = async (draft: string) => {
      if (!uuid.test(draft)) throw Error(invalid)
      const reply = await send('jobs/paused/' + draft)
      const name = string(reply.profile), install = string(reply.install_id)
      if (!name || !install || name.length > 200 || install.length > 400) throw Error(unsupported)
      return { expected_profile: name, expected_install: install }
    }
    if (q.action === 'support') {
      const paused = await pausedTarget(q.draft).then(() => true, () => false)
      // Hermes 1.1 lets a Bot or its command line set this, and refuses it from an app.
      const delay = paused && q.id ? Number((await find(q.id))?.jitter_seconds ?? 0) : 0
      return { paused, delay: Number.isSafeInteger(delay) && delay > 0 ? delay : 0 }
    }
    if (q.action === 'exists') return { exists: !!(await find(q.id)) }
    if (q.action === 'undo') {
      if (typeof q.session !== 'string' || !/^[\x21-\x7e]{1,300}$/.test(q.session)) throw Error(invalid)
      if (!(await find(q.id))) return { exists: false }
      try {
        const reply = await send('jobs/' + encodeURIComponent(q.id), { method: 'DELETE', query: { undo_session: q.session } })
        if (reply.ok !== true) throw Error('Could not confirm the job was removed. Check Jobs.')
      } catch (error) {
        if (!(error instanceof GatewayHttpError) || error.status !== 404) throw error
      }
      return { exists: false }
    }
    if (q.action !== 'createPaused') throw Error(invalid)
    const body = { ...cleanJob(q.fields, q.skills), paused: true }
    if (saving.has(q.draft)) throw Error('This job is already being saved.')
    saving.add(q.draft)
    try {
      const query = await pausedTarget(q.draft)
      // An older gateway would start the job from the ordinary route, so there is no second way to save this.
      const reply = await send('jobs/paused/' + q.draft, { method: 'POST', body, query }).catch((error) => {
        if (error instanceof GatewayHttpError && error.status === 409)
          throw Error('This job was already saved, or the gateway changed. Check Jobs before trying again.')
        throw error
      })
      if (!jobID(reply.id) || (reply.profile != null && reply.profile !== profile) || reply.enabled !== false || reply.state !== 'paused')
        throw Error('Could not confirm the job is paused. Check it in Jobs now.')
      return { id: reply.id }
    } finally {
      saving.delete(q.draft)
    }
  }
}
