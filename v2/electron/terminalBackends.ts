import { record, string } from '../src/shared/identity'
import { maskSecrets } from '../src/shared/maskSecrets'
import { GatewayHttpError, type GatewayHttp } from './gatewayHttp'
import type { TerminalBackend } from '../src/shared/terminalBackends'

const text = (value: unknown, size = 500) =>
  maskSecrets(string(value))
    .replace(/[\x00-\x1f\x7f‪-‮⁦-⁩]/g, ' ')
    .trim()
    .slice(0, size)
const named = (name: unknown): name is string => typeof name === 'string' && /^[\w][\w.:-]{0,127}$/.test(name)

/** Where this Bot's terminal commands can run, and which of them are set up. Undefined on a gateway without the list. */
export async function terminalBackends(
  http: GatewayHttp,
  { profile }: { profile: string },
): Promise<{ backends?: TerminalBackend[] }> {
  let raw: Record<string, unknown>
  try {
    raw = await http({ profile, path: '/api/tools/terminal/backends', includeDefaultProfile: true })
  } catch (e) {
    if (e instanceof GatewayHttpError && e.status === 404) return {}
    throw e
  }
  if (!Array.isArray(raw.backends)) throw Error('Couldn’t load terminal backends')
  const active = string(raw.active).trim()
  const seen = new Set<string>()
  return {
    backends: raw.backends
      .slice(0, 100)
      .map(record)
      .flatMap((row) => {
        const name = string(row.name).trim()
        if (!named(name) || seen.has(name)) return []
        seen.add(name)
        return [
          {
            name,
            label: text(row.label, 120) || name,
            description: text(row.description),
            active: typeof row.active === 'boolean' ? row.active : name === active,
            status: string(row.status).trim() || 'ready',
            detail: text(row.detail),
          },
        ]
      }),
  }
}

/** The caller says what it saw. A choice that stopped being ready since then is asked about again. */
export async function setTerminalBackend(
  http: GatewayHttp,
  { profile, name, ready }: { profile: string; name: string; ready: boolean },
) {
  if (!named(name) || typeof ready !== 'boolean') throw Error('Choose a listed backend.')
  const choice = (await terminalBackends(http, { profile })).backends?.find((b) => b.name === name)
  if (!choice) throw Error('Choose a listed backend.')
  if (ready && choice.status !== 'ready') throw Error('This backend needs setup now. Review it again.')
  const reply = await http({
    profile,
    path: '/api/tools/terminal/backend',
    method: 'PUT',
    body: { backend: name },
    includeDefaultProfile: true,
  })
  if (reply.ok === false) throw Error('The gateway could not confirm this setting.')
}
export type TerminalBackendOps = {
  terminalBackends: [{ profile: string }, { backends?: TerminalBackend[] }]
  setTerminalBackend: [{ profile: string; name: string; ready: boolean }, void]
}
