import { record, string } from '../src/shared/identity'
import type { GatewayHttp } from './gatewayHttp'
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
function keyPage(value: unknown) {
  try {
    const url = new URL(string(value))
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : ''
  } catch {
    return ''
  }
}
const toolRoot = (name: string) => '/api/tools/toolsets/' + segment(name)
export async function toolOptions(http: GatewayHttp, { profile, name }: Named) {
  const r = await http({ profile, path: toolRoot(name) + '/config' })
  if (r.name !== name || !Array.isArray(r.providers)) throw Error('Toolset settings are unavailable.')
  return values(r.providers)
    .filter((p) => string(p.name))
    .map((p) => ({
      name: string(p.name),
      active: p.is_active === true,
      status: string(p.status),
      badge: string(p.badge).slice(0, 60),
      about: string(p.tag).slice(0, 300),
      nous: p.requires_nous_auth === true || !!p.managed_nous_feature,
      notInPlan: p.auth_detail === 'not_entitled',
      setup: /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}$/.test(string(p.post_setup)) ? string(p.post_setup) : '',
      keys: values(p.env_vars)
        .filter((k) => /^[A-Z][A-Z0-9_]{0,127}$/.test(string(k.key)))
        .map((k) => ({
          name: string(k.key),
          set: k.is_set === true,
          label: string(k.prompt).slice(0, 120) || string(k.key),
          url: keyPage(k.url),
        })),
    }))
}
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
        about: [m.speed, m.strengths, m.price].map((v) => string(v).trim().slice(0, 160)).filter(Boolean).join(' · '),
      })),
  }
}
export async function changeTool(
  http: GatewayHttp,
  q: Named & { provider: string; active: string } & (
      { kind: 'provider' } | { kind: 'model'; model: string } | { kind: 'env'; key: string; value: string }
    ),
) {
  const { profile, name, provider, kind } = q
  const providers = await toolOptions(http, q)
  const entry = providers.find((p) => p.name === provider)
  if (!entry || (providers.find((p) => p.active)?.name || '') !== q.active)
    throw Error('The backend changed. Review settings again.')
  let body: object
  if (kind === 'env' && entry.keys.some((k) => k.name === q.key))
    body = { env: { [q.key]: credential(q.value) } }
  else if (kind === 'provider') body = { provider }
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
  return r.needs_nous_auth ? 'Saved. Sign in to Nous to use this provider.' : 'Saved for @' + profile
}
export { installTool, toolJob, computerUse, grantComputerUse, videoReady } from './toolSetup'
export { endpoints, editEndpoint, changeEndpoint, type Endpoint, type EndpointDraft } from './customEndpoints'

type Methods = Pick<
  typeof import('./serviceSettings'),
  | 'skillInfo'
  | 'lockSkill'
  | 'serverFilters'
  | 'saveFilters'
  | 'toolOptions'
  | 'toolModels'
  | 'changeTool'
  | 'installTool'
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
export async function toolsetUsage(http:GatewayHttp, {profile}:{profile:string}){
 const [catalog,metrics]=await Promise.all([
   http({profile,path:'/api/tools/toolsets'}),
   http({profile,path:'/api/analytics/usage',query:{days:'365'}}),
 ])
 const toolsets=catalog.items??catalog.toolsets
 if(!Array.isArray(toolsets)||!Array.isArray(metrics.tools))return []
 const counts=new Map<string,number>()
 for (const item of values(metrics.tools)){
   const key=string(item.tool).trim()
   const calls=Number(item.count)
   if(key && Number.isSafeInteger(calls)&&calls>=0)counts.set(key,calls)
 }
 return values(toolsets).flatMap(row=>{
   const name=string(row.name||row.key).trim()
   if(!name||!Array.isArray(row.tools))return []
   const tools=[...new Set<string>(row.tools.slice(0,2000).map(v=>string(v).trim()).filter(Boolean))]
   return [{name,tools:tools.map(tool=>({tool,calls:counts.get(tool)??0}))}]
 })
}
