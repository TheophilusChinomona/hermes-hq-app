import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { remoteJob } from './remoteJobs'
import { GatewayHttpError, type GatewayHttp } from './gatewayHttp'
import { localProfile } from './agent'
import { localCommand, validProfile } from './connection'
import { record, string } from '../src/shared/identity'
import type { Profiles } from './profiles'
import type { JobRequest, JobResponse } from '../src/shared/jobs'

const source = readFileSync(
  join(typeof __dirname === 'string' ? __dirname : resolve('electron'), 'jobs.py'),
  'utf8',
)

/** Which jobs' output a Bot is still working on, as the HQ add-on tells it. A run ends when it hands its result over. */
export async function workingJobs(http: GatewayHttp): Promise<JobResponse> {
  try {
    const { jobs } = await http({ profile: 'default', path: '/api/plugins/hermes-hq-push/cron/working', includeDefaultProfile: true, timeout: 60_000 })
    return { working: (Array.isArray(jobs) ? jobs : []).slice(0, 1000).map(record).flatMap((job) => {
      const id = string(job.id), profile = string(job.profile) || 'default'
      return id && id.length <= 150 && validProfile(profile) ? [{ profile, id }] : []
    }) }
  } catch (error) {
    if (error instanceof GatewayHttpError && error.status === 404) return {}
    throw error
  }
}

export function jobOperations(profiles: Profiles,remote?:GatewayHttp,addon:GatewayHttp|undefined=remote) {
  const writes = new Map<string, Promise<unknown>>()
  async function perform(request: JobRequest): Promise<JobResponse> {
    if (request.action === 'working') return addon ? workingJobs(addon) : {}
    const payload = JSON.stringify(request)
    if (Buffer.byteLength(payload) > 256 * 1024) throw new Error('This job is too large to save here.')
    if(remote) {
      if(!profiles.rows.has(request.profile)) throw Error('Select the job’s original Bot.')
      return remoteJob(request,remote)
    }
    const { python, root, home } = localProfile(profiles, request.profile)
    const { env, cwd } = localCommand()
    // Load the installed Hermes dependency environment before the helper
    // pins the operation to this profile. A profile is never an install root.
    delete (env as NodeJS.ProcessEnv).HERMES_HOME
    return new Promise((done, fail) => {
      const child = execFile(
        python,
        ['-I', ...(process.platform === 'win32' ? ['-X', 'utf8'] : []), '-c', source, root, home],
        {
          cwd,
          env: { ...env, HERMES_DISABLE_LAZY_INSTALLS: '1' },
          // Plugin discovery and blueprint validation can load the full
          // Hermes install. Leave the shorter bound on ordinary job reads.
          timeout: ['catalog','blueprint'].includes(request.action)||request.action==='create'&&request.review ? 90000 : 42000,
          maxBuffer: 2 * 1024 * 1024,
        },
        (error, stdout) => {
          if (error)
            return fail(new Error('Could not reach the local scheduler. Refresh Jobs before trying again.'))
          try {
            const response = JSON.parse(stdout)
            if (!response.ok) fail(new Error(response.reason || 'Hermes could not complete the job request.'))
            else done(response.value)
          } catch {
            fail(new Error('The scheduler returned an unreadable result.'))
          }
        },
      )
      child.stdin?.on('error', () => {})
      child.stdin?.end(payload)
    })
  }
  return {
    async jobDetails(request: JobRequest) {
      if (!['update', 'run', 'create','instantiate'].includes(request.action)) return perform(request)
      const profile = request.profile
      const prior = writes.get(profile) ?? Promise.resolve()
      const work = prior.catch(() => {}).then(() => perform(request))
      writes.set(profile, work)
      try {
        return await work
      } finally {
        if (writes.get(profile) === work) writes.delete(profile)
      }
    },
  }
}
