import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { remoteJob } from './remoteJobs'
import type { GatewayHttp } from './gatewayHttp'
import { localProfile } from './agent'
import { localCommand } from './connection'
import type { Profiles } from './profiles'
import type { JobRequest, JobResponse } from '../src/shared/jobs'

const source = readFileSync(
  join(typeof __dirname === 'string' ? __dirname : resolve('electron'), 'jobs.py'),
  'utf8',
)

export function jobOperations(profiles: Profiles,remote?:GatewayHttp) {
  const writes = new Map<string, Promise<unknown>>()
  async function perform(request: JobRequest): Promise<JobResponse> {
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
