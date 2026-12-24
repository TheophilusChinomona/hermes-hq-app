import { GatewayHttpError, responseJSON } from './gatewayHttp'
import type { AuthenticatedFetch } from './remoteTransport'
import { record, string } from '../src/shared/identity'
import type { GatewayVersion } from '../src/shared/gatewayVersions'

const label = (value: unknown) => {
  const text = string(value).trim()
  return /^v?\d[\w.+-]{0,63}$/.test(text) ? text.replace(/^v/, '') : undefined
}
const unsupported = (error: unknown) => error instanceof GatewayHttpError && [404, 405].includes(error.status)

async function read(fetch: AuthenticatedFetch, path: string, timeout: number) {
  return responseJSON(await fetch(path, { method: 'GET', redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(timeout) }))
}

export async function readGatewayVersion(id: string, fetch: AuthenticatedFetch, timeout = 20000): Promise<GatewayVersion> {
  const [status, check] = await Promise.allSettled([
    read(fetch, '/api/status', timeout),
    read(fetch, '/api/hermes/update/check', timeout),
  ])
  const reported = status.status === 'fulfilled' ? label(status.value.version) : undefined
  if (check.status === 'rejected') {
    // A gateway without the update check still says which version it runs.
    if (reported) return { id, version: reported }
    if (unsupported(check.reason)) return { id }
    return { id, problem: 'Could not read this gateway’s version.' }
  }
  const row = record(check.value)
  const available = row.update_available === true ||
    (row.update_available === undefined && typeof row.behind === 'number' && row.behind !== 0)
  return {
    id,
    version: reported ?? label(row.current_version),
    available,
    canApply: available && row.can_apply === true,
    ...(available && label(row.source_version) ? { target: label(row.source_version) } : {}),
  }
}

/** Each gateway is read once per app run, unless it is refreshed or signs in again. */
export class GatewayVersions {
  private saved = new Map<string, { grant: string; row: Promise<GatewayVersion> }>()
  constructor(
    private sources: () => { id: string; grant: string; fetch: () => AuthenticatedFetch }[],
    private timeout = 20000,
  ) {}
  async list(refresh = false) {
    const sources = this.sources()
    const ids = new Set(sources.map((source) => source.id))
    for (const id of this.saved.keys()) if (refresh || !ids.has(id)) this.saved.delete(id)
    const queue = [...sources]
    const next = async (): Promise<void> => {
      const source = queue.shift()
      if (!source) return
      let entry = this.saved.get(source.id)
      if (!entry || entry.grant !== source.grant) {
        entry = {
          grant: source.grant,
          row: Promise.resolve()
            .then(() => readGatewayVersion(source.id, source.fetch(), this.timeout))
            .catch(() => ({ id: source.id, problem: 'Could not read this gateway’s version.' })),
        }
        this.saved.set(source.id, entry)
      }
      await entry.row
      return next()
    }
    await Promise.all(Array.from({ length: 4 }, next))
    // A sign-in that changed meanwhile must not show another account's result.
    const current = new Map(this.sources().map((source) => [source.id, source.grant]))
    const rows = await Promise.all(sources.map(async ({ id, grant }) => {
      const entry = this.saved.get(id)
      return entry?.grant === grant && current.get(id) === grant ? entry.row : undefined
    }))
    return rows.filter((row): row is GatewayVersion => !!row)
  }
}
