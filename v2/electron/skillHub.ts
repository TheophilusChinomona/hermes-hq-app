import { setTimeout as pause } from 'node:timers/promises'
import { record, string } from '../src/shared/identity'
import { maskSecrets } from '../src/shared/maskSecrets'
import { validProfile } from './connection'
import { GatewayHttpError, type GatewayHttp } from './gatewayHttp'

export type SkillUpdate = { name: string; id: string; source: string }
export type SkillHubRequest = { profile: string } & (
  | { action: 'installed' }
  | { action: 'updates' }
  | { action: 'update' }
  | { action: 'uninstall'; name: string }
)
/** installed: names of skills that came from the Skills Hub, the only ones Hermes can uninstall. */
export type SkillHubResult = { installed?: string[]; updates?: SkillUpdate[] }

const rows = (value: unknown) => (Array.isArray(value) ? value : []).slice(0, 2000).map(record)
const words = (value: unknown, limit = 256) =>
  string(value)
    .replace(/[\x00-\x1f\x7f]/g, ' ')
    .trim()
    .slice(0, limit)

/** Uninstalls and updates skills through the gateway, so it works the same on remote and cloud gateways. */
export function skillHub(http: GatewayHttp, wait: (ms: number) => Promise<unknown> = pause) {
  const busy = new Set<string>()
  const hub = async (profile: string) => {
    const data = await http({ profile, path: '/api/skills', includeDefaultProfile: true })
    return rows(data.items ?? data.skills)
      .filter((skill) => skill.provenance === 'hub')
      .map((skill) => string(skill.name))
      .filter(Boolean)
  }
  async function finish(profile: string, started: Record<string, unknown>, failed: string) {
    const name = string(started.name)
    if (!/^[\w][\w.:-]{0,199}$/.test(name)) throw Error(failed)
    // Long updates keep going on the gateway even when this wait gives up.
    for (const end = Date.now() + 15 * 60_000; ;) {
      const status = await http({
        profile,
        path: '/api/actions/' + encodeURIComponent(name) + '/status',
        query: { lines: '200' },
        includeDefaultProfile: true,
      })
      if (status.running !== true) {
        if (status.exit_code === 0) return
        const tail = (Array.isArray(status.lines) ? status.lines : [])
          .map((line) => words(line, 400))
          .filter(Boolean)
          .slice(-3)
        throw Error(tail.length ? maskSecrets(tail.join('\n')) : failed)
      }
      if (Date.now() > end)
        throw Error('Hermes is still working on this. Check your skills again in a few minutes.')
      await wait(1200)
    }
  }
  return async (q: SkillHubRequest): Promise<SkillHubResult> => {
    const { profile } = q
    if (!validProfile(profile)) throw Error('Choose an available Bot.')
    if (q.action === 'installed') return { installed: await hub(profile) }
    if (q.action === 'updates') {
      try {
        const data = await http({
          profile,
          path: '/api/skills/hub/updates',
          timeout: 120000,
          includeDefaultProfile: true,
        })
        const found = new Map<string, SkillUpdate>()
        for (const row of rows(data.updates)) {
          const name = words(row.name),
            id = words(row.identifier) || name
          if (name && !found.has(id)) found.set(id, { name, id, source: words(row.source, 80) })
        }
        return { updates: [...found.values()] }
      } catch (e) {
        if (e instanceof GatewayHttpError && (e.status === 404 || e.status === 405))
          throw Error('This Hermes gateway doesn’t support checking for skill updates yet.')
        throw e
      }
    }
    if (q.action !== 'update' && q.action !== 'uninstall') throw Error('Choose a skill action.')
    if (busy.has(profile)) throw Error('Wait for the other skill change to finish.')
    busy.add(profile)
    try {
      if (q.action === 'update') {
        await finish(
          profile,
          await http({
            profile,
            path: '/api/skills/hub/update',
            method: 'POST',
            body: {},
            includeDefaultProfile: true,
          }),
          'The skill update didn’t finish.',
        )
        return {}
      }
      const { name } = q
      if (typeof name !== 'string' || !name || name.length > 256) throw Error('Select a skill.')
      if (!(await hub(profile)).includes(name))
        throw Error('Only skills installed from the Skills Hub can be uninstalled.')
      await finish(
        profile,
        await http({
          profile,
          path: '/api/skills/hub/uninstall',
          method: 'POST',
          body: { name },
          includeDefaultProfile: true,
        }),
        'The uninstall didn’t finish.',
      )
      return {}
    } finally {
      busy.delete(profile)
    }
  }
}
