import type { GatewayHttp } from './gatewayHttp'
import { GatewayHttpError } from './gatewayHttp'
import { record, string } from '../src/shared/identity'
import { maskSecrets } from '../src/shared/maskSecrets'
import { toolOptions } from './serviceSettings'

export type ToolJob = 'tools-post-setup' | 'computer-use-grant'
const clean = (value: unknown, max = 300) => maskSecrets(string(value)).replace(/[\x00-\x1f\x7f]+/g, ' ').trim().slice(0, max)
const process = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined
const missing = (error: unknown) => error instanceof GatewayHttpError && [404, 405, 501].includes(error.status)

async function start(http: GatewayHttp, profile: string, path: string, job: ToolJob, body: object) {
  const r = await http({ profile, path, method: 'POST', body, timeout: 30_000 })
  if (r.ok === false || (r.name !== undefined && r.name !== job)) throw Error('The gateway did not confirm this. Try again.')
  return { job, pid: process(r.pid) }
}
/** Installs what a provider needs on the computer that runs Hermes. */
export async function installTool(http: GatewayHttp, q: { profile: string; name: string; provider: string }) {
  const provider = (await toolOptions(http, q)).find((p) => p.name === q.provider)
  if (!provider?.setup) throw Error('This provider has nothing to install.')
  return start(http, q.profile, '/api/tools/toolsets/' + encodeURIComponent(q.name) + '/post-setup', 'tools-post-setup', { key: provider.setup })
}
export async function toolJob(http: GatewayHttp, { profile, job, pid }: { profile: string; job: ToolJob; pid?: number }) {
  if (job !== 'tools-post-setup' && job !== 'computer-use-grant') throw Error('Choose a setup step.')
  const r = await http({ profile, path: '/api/actions/' + job + '/status', query: { lines: '30' }, timeout: 10_000 })
  // Hermes keeps one slot per kind of job. A later run is not this one.
  if (pid && process(r.pid) && process(r.pid) !== pid) throw Error('Another setup started. Check again when it finishes.')
  const lines: unknown[] = Array.isArray(r.lines) ? r.lines : []
  const begin = lines.findLastIndex((line) => string(line).startsWith('=== ' + job + ' started '))
  const running = r.running === true
  const code = typeof r.exit_code === 'number' ? r.exit_code : undefined
  return { running, ok: !running && code === 0, line: lines.slice(begin + 1).map((line) => clean(line)).findLast(Boolean) ?? '' }
}
const answer = (value: unknown) => typeof value === 'boolean' ? value : undefined
/** Whether the computer that runs Hermes can be controlled. Undefined on a gateway that cannot say. */
export async function computerUse(http: GatewayHttp, { profile }: { profile: string }) {
  let r
  try {
    r = await http({ profile, path: '/api/tools/computer-use/status', timeout: 45_000 })
  } catch (error) {
    if (missing(error)) return
    throw error
  }
  if (typeof r.platform !== 'string' || typeof r.installed !== 'boolean') return
  return {
    mac: r.platform === 'darwin',
    supported: r.platform_supported !== false,
    installed: r.installed,
    version: clean(r.version, 100),
    ready: answer(r.ready),
    accessibility: answer(r.accessibility),
    screenRecording: answer(r.screen_recording),
    canGrant: r.can_grant === true && r.installed,
    error: clean(r.error),
    problems: (Array.isArray(r.checks) ? r.checks : []).map(record)
      .filter((c) => c.label && !/^(?:ok|pass|passed|skip|skipped)$/i.test(string(c.status)))
      .slice(0, 8).map((c) => [clean(c.label, 80), clean(c.message, 200)].filter(Boolean).join(': ')),
  }
}
export async function grantComputerUse(http: GatewayHttp, { profile }: { profile: string }) {
  const status = await computerUse(http, { profile })
  if (!status?.canGrant) throw Error('This gateway cannot ask for these permissions.')
  return start(http, profile, '/api/tools/computer-use/permissions/grant', 'computer-use-grant', {})
}
/** Whether this Bot can make videos: ready, off or missing a key, or not something this gateway knows. */
export async function videoReady(http: GatewayHttp, { profile }: { profile: string }): Promise<'ready' | 'setup' | undefined> {
  let r
  try {
    r = await http({ profile, path: '/api/tools/toolsets' })
  } catch (error) {
    if (missing(error)) return
    throw error
  }
  const rows: unknown[] = Array.isArray(r) ? r : [r.items, r.toolsets].find(Array.isArray) ?? []
  const row = rows.map(record).find((t) => t.name === 'video_gen')
  return row && (row.enabled === true && row.configured === true ? 'ready' : 'setup')
}
