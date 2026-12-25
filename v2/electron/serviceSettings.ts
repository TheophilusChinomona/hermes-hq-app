import { record, string } from '../src/shared/identity'
import { randomUUID } from 'node:crypto'
import { maskSecrets } from '../src/shared/maskSecrets'
import type { SkillDetail } from '../src/shared/skillList'
import { keyPage } from './environment'
import { GatewayHttpError, type GatewayHttp } from './gatewayHttp'
type Named = { profile: string; name: string }
type Filter = { include?: string[]; exclude?: string[] }
const values = (v: unknown) => (Array.isArray(v) ? v.slice(0, 2000).map(record) : [])
function segment(v: string) {
  if (typeof v !== 'string' || !/^[@a-zA-Z0-9_][@a-zA-Z0-9._:-]{0,199}$/.test(v))
    throw Error('Choose a listed service.')
  return encodeURIComponent(v)
}
function credential(v: string) {
  if (typeof v !== 'string' || !v.trim() || v.length > 16000 || /[\x00-\x1f]/.test(v))
    throw Error('Enter a valid credential.')
  return v.trim()
}
export async function skillInfo(http: GatewayHttp, { profile, name }: Named) {
  if (typeof name !== 'string' || !name || name.length > 256) throw Error('Select a skill.')
  const r = await http({ profile, path: '/api/skills' })
  const rows = values(r.items ?? r.skills).filter((s) => s.name === name)
  if (rows.length !== 1 || typeof rows[0].locked !== 'boolean')
    throw Error('This gateway does not report skill protection.')
  const s = rows[0]
  return {
    locked: s.locked === true,
    source: string(s.provenance),
    usage: typeof s.usage === 'number' ? s.usage : undefined,
  }
}
/** What each installed skill is for and how often it ran. */
export async function skillList(http: GatewayHttp, { profile }: { profile: string }): Promise<SkillDetail[]> {
  const r = await http({ profile, path: '/api/skills' })
  return values(r.items ?? r.skills)
    .filter((s) => string(s.name))
    .map((s) => ({
      name: string(s.name),
      description: string(s.description).replace(/\s+/g, ' ').trim().slice(0, 600),
      category: string(s.category).slice(0, 80),
      usage:
        typeof s.usage === 'number' && Number.isFinite(s.usage)
          ? Math.max(0, Math.trunc(s.usage))
          : undefined,
      locked: s.locked === true,
    }))
}
export async function lockSkill(http: GatewayHttp, q: Named & { locked: boolean }) {
  const { profile, name, locked } = q
  if (typeof locked !== 'boolean') throw Error('Choose a protection setting.')
  if ((await skillInfo(http, q)).locked === locked) return
  const r = await http({ profile, path: '/api/skills/lock', method: 'PUT', body: { name, locked } })
  if (r.ok !== true || r.name !== name || r.locked !== locked) throw Error('Check skill protection again.')
}
function filters(input: unknown): Filter {
  const data = record(input),
    result: Filter = {}
  if (
    input != null &&
    (Array.isArray(input) ||
      typeof input !== 'object' ||
      Object.keys(data).some((k) => k !== 'include' && k !== 'exclude'))
  )
    throw Error('This server has additional tool rules. Choose Tool permissions to review individual tools.')
  for (const key of ['include', 'exclude'] as const) {
    const names = data[key]
    if (names === undefined) continue
    if (
      !Array.isArray(names) ||
      names.length > 500 ||
      names.some((v) => typeof v !== 'string' || !v.trim() || v.length > 256 || /[\x00-\x1f,]/.test(v))
    )
      throw Error('Check tool names.')
    result[key] = [...new Set(names.map((v) => v.trim()))]
  }
  return result
}
export async function serverFilters(http: GatewayHttp, q: Named) {
  segment(q.name)
  const r = await http({ profile: q.profile, path: '/api/mcp/servers' })
  const server = values(r.servers).find((s) => s.name === q.name)
  if (!server) throw Error('The server is no longer installed.')
  return filters(server.tools)
}
export async function saveFilters(http: GatewayHttp, q: Named & { before: Filter; next: Filter }) {
  const before = await serverFilters(http, q)
  if (!q.before || !q.next || JSON.stringify(before) !== JSON.stringify(filters(q.before)))
    throw Error('The tool rules changed. Review them again.')
  const next = filters(q.next)
  if (next.include?.some((tool) => next.exclude?.includes(tool)))
    throw Error('A tool cannot be both included and excluded.')
  const r = await http({
    profile: q.profile,
    path: '/api/mcp/servers/' + segment(q.name) + '/tools',
    method: 'PUT',
    body: next,
  })
  if (r.ok !== true || r.name !== q.name) throw Error('Check the saved tool access rules.')
}
const toolRoot = (name: string) => '/api/tools/toolsets/' + segment(name)
export async function toolOptions(http: GatewayHttp, { profile, name }: Named) {
  const r = await http({ profile, path: toolRoot(name) + '/config' }).catch((e) => {
    // Older gateways set up no toolset here. The page still offers the switches and notes it has.
    if (e instanceof GatewayHttpError && e.status === 404)
      return { name, providers: [], absent: true } as Record<string, unknown>
    throw e
  })
  if (r.name !== name || !Array.isArray(r.providers)) throw Error('Toolset settings are unavailable.')
  const label = (v: unknown) =>
    string(v)
      .replace(/[\x00-\x1f\x7f]/g, ' ')
      .trim()
      .slice(0, 300)
  const search = label(r.active_search_backend),
    extract = label(r.active_extract_backend)
  const providers = values(r.providers)
    .filter((p) => string(p.name))
    .map((p) => {
      const backend = label(p.web_backend)
      const can = (Array.isArray(p.capabilities) ? p.capabilities : []).filter(
        (c): c is Capability => c === 'search' || c === 'extract',
      )
      return {
        name: string(p.name),
        active: p.is_active === true,
        status: string(p.status),
        badge: label(p.badge),
        tag: label(p.tag),
        /** The name of this backend's one-time install, when it has one. */
        setup: /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}$/.test(string(p.post_setup)) ? string(p.post_setup) : '',
        nous: p.requires_nous_auth === true || !!p.managed_nous_feature,
        /** Signed in to Nous, but the plan leaves this out. */
        notInPlan: p.auth_detail === 'not_entitled',
        can,
        uses: can.filter((c) => !!backend && backend === (c === 'search' ? search : extract)),
        keys: values(p.env_vars)
          .filter((k) => /^[A-Z][A-Z0-9_]{0,127}$/.test(string(k.key)))
          .map((k) => ({
            name: string(k.key),
            set: k.is_set === true,
            prompt: label(k.prompt),
            url: keyPage(k.url) ?? '',
            // A default that looks like a credential is never shown, even as a hint.
            hint: maskSecrets(label(k.default)) === label(k.default) ? label(k.default) : '',
          })),
      }
    })
  return { providers, search, extract, options: r.has_category === true || r.absent === true }
}
type Capability = 'search' | 'extract'
export async function toolModels(
  http: GatewayHttp,
  { profile, name, provider }: Named & { provider: string },
) {
  if (!provider || typeof provider !== 'string' || provider.length > 256) throw Error('Select a provider.')
  const r = await http({ profile, path: toolRoot(name) + '/models', query: { provider } })
  if (r.provider && r.provider !== provider) throw Error('The provider changed.')
  return {
    current: string(r.current),
    standard: string(r.default),
    models: values(r.models)
      .filter((m) => string(m.id))
      .map((m) => ({
        id: string(m.id),
        name: string(m.display) || string(m.id),
        about: [m.speed, m.strengths, m.price]
          .map((v) => string(v).trim().slice(0, 160))
          .filter(Boolean)
          .join(' · '),
      })),
  }
}
export async function changeTool(
  http: GatewayHttp,
  q: Named & { provider: string; active: string } & (
      | { kind: 'provider'; capability?: Capability }
      | { kind: 'model'; model: string }
      | { kind: 'env'; key: string; value: string }
      | { kind: 'unset'; key: string }
    ),
) {
  const { profile, name, provider, kind } = q
  const { providers } = await toolOptions(http, q)
  const entry = providers.find((p) => p.name === provider)
  if (!entry || (providers.find((p) => p.active)?.name || '') !== q.active)
    throw Error('The backend changed. Review settings again.')
  if (kind === 'unset') {
    if (!entry.keys.some((k) => k.name === q.key && k.set)) throw Error('Choose a saved key.')
    try {
      const r = await http({
        profile,
        path: '/api/env',
        method: 'DELETE',
        body: { key: q.key },
        includeDefaultProfile: true,
      })
      if (r.ok === false) throw Error('The gateway could not confirm this setting.')
    } catch (e) {
      // Already gone counts as removed.
      if (!(e instanceof GatewayHttpError && e.status === 404)) throw e
    }
    return { message: 'Removed for @' + profile }
  }
  let body: object
  if (kind === 'env' && entry.keys.some((k) => k.name === q.key))
    body = { env: { [q.key]: credential(q.value) } }
  else if (kind === 'provider' && (q.capability === undefined || entry.can.includes(q.capability)))
    body = { provider, ...(q.capability ? { capability: q.capability } : {}) }
  else if (
    kind === 'model' &&
    entry.active &&
    (await toolModels(http, q)).models.some((m) => m.id === q.model)
  )
    body = { provider, model: q.model }
  else throw Error('Choose an available provider, model or key.')
  const r = await http({ profile, path: toolRoot(name) + '/' + kind, method: 'PUT', body })
  if (
    r.ok !== true ||
    r.name !== name ||
    (kind === 'env' && (!Array.isArray(r.saved) || !r.saved.includes(q.key)))
  )
    throw Error('The gateway could not confirm this setting.')
  return r.needs_nous_auth
    ? { message: 'Saved. Sign in to Nous to use this provider.', needsNous: true }
    : { message: 'Saved for @' + profile }
}
// Installs this process started. The gateway's action name stays here, so a page can only watch its own.
const setups = new Map<string, { http: GatewayHttp; profile: string; action: string; pid?: number }>()
const processId = (v: unknown) => (typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? v : undefined)
export async function startToolSetup(http: GatewayHttp, q: Named & { provider: string; setup: string }) {
  const { profile, name, provider, setup } = q
  const entry = (await toolOptions(http, q)).providers.find((p) => p.name === provider)
  if (!entry?.setup || entry.setup !== setup) throw Error('The backend changed. Review settings again.')
  const r = await http({
    profile,
    path: toolRoot(name) + '/post-setup',
    method: 'POST',
    body: { key: setup },
    includeDefaultProfile: true,
  })
  const action = string(r.name) || 'tools-post-setup'
  if (r.ok === false || !/^[\w][\w.:-]{0,199}$/.test(action)) throw Error('Setup did not start. Try again.')
  if (setups.size >= 50) setups.delete(setups.keys().next().value!)
  const ticket = randomUUID()
  setups.set(ticket, { http, profile, action, pid: processId(r.pid) })
  return { ticket }
}
export async function toolSetupStatus(
  http: GatewayHttp,
  { profile, ticket }: { profile: string; ticket: string },
) {
  const job = setups.get(ticket)
  if (!job || job.http !== http || job.profile !== profile)
    throw Error('Open this toolset again to check its setup.')
  const r = await http({
    profile,
    path: '/api/actions/' + encodeURIComponent(job.action) + '/status',
    query: { lines: '300' },
    includeDefaultProfile: true,
  })
  // Hermes keeps one slot per kind of job. A later run is not this one.
  if (job.pid && processId(r.pid) && processId(r.pid) !== job.pid) {
    setups.delete(ticket)
    throw Error('Another setup started. Check again when it finishes.')
  }
  const log = (Array.isArray(r.lines) ? r.lines : []).map(string)
  const begin = log.findLastIndex((v) => v.startsWith('=== ' + job.action + ' started '))
  const line =
    log
      .slice(begin + 1)
      .map((v) =>
        string(v)
          .replace(/[\x00-\x1f\x7f]/g, ' ')
          .trim(),
      )
      .filter(Boolean)
      .at(-1) ?? ''
  const running = r.running === true
  if (!running) setups.delete(ticket)
  return { running, done: !running && r.exit_code === 0, line: maskSecrets(line).slice(0, 300) }
}
export { toolJob, computerUse, grantComputerUse, videoReady } from './toolSetup'
export { endpoints, editEndpoint, changeEndpoint, type Endpoint, type EndpointDraft } from './customEndpoints'

type Methods = Pick<
  typeof import('./serviceSettings'),
  | 'skillInfo'
  | 'lockSkill'
  | 'skillList'
  | 'startToolSetup'
  | 'toolSetupStatus'
  | 'serverFilters'
  | 'saveFilters'
  | 'toolOptions'
  | 'toolModels'
  | 'changeTool'
  | 'toolJob'
  | 'computerUse'
  | 'grantComputerUse'
  | 'videoReady'
  | 'endpoints'
  | 'editEndpoint'
  | 'changeEndpoint'
>
export type ServiceOps = {
  [K in keyof Methods]: [Parameters<Methods[K]>[1], Awaited<ReturnType<Methods[K]>>]
}

// Match the selected profile on both reads. Older gateways may expose only
// profile metadata, in which case the picker remains usable by name.
export async function toolsetUsage(http: GatewayHttp, { profile }: { profile: string }) {
  const [catalog, metrics] = await Promise.all([
    http({ profile, path: '/api/tools/toolsets' }),
    http({ profile, path: '/api/analytics/usage', query: { days: '365' } }),
  ])
  const toolsets = catalog.items ?? catalog.toolsets
  if (!Array.isArray(toolsets) || !Array.isArray(metrics.tools)) return []
  const counts = new Map<string, number>()
  for (const item of values(metrics.tools)) {
    const key = string(item.tool).trim()
    const calls = Number(item.count)
    if (key && Number.isSafeInteger(calls) && calls >= 0) counts.set(key, calls)
  }
  return values(toolsets).flatMap((row) => {
    const name = string(row.name || row.key).trim()
    if (!name || !Array.isArray(row.tools)) return []
    const tools = [
      ...new Set<string>(
        row.tools
          .slice(0, 2000)
          .map((v) => string(v).trim())
          .filter(Boolean),
      ),
    ]
    return [{ name, tools: tools.map((tool) => ({ tool, calls: counts.get(tool) ?? 0 })) }]
  })
}
