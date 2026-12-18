import { createHmac, randomBytes } from 'node:crypto'
import { validProfile } from './connection'
import { record, string } from '../src/shared/identity'
import { maskSecrets } from '../src/shared/maskSecrets'
import type { ServiceRpc } from './mcpAccounts'
import type { GatewayHttp } from './gatewayHttp'
export type ToolLevel = 'always_allow' | 'auto_review' | 'needs_approval' | 'blocked'
const asking = (level: string) => level === 'auto_review' || level === 'needs_approval'
const valid = (v: unknown): v is ToolLevel =>
  typeof v === 'string' && (v === 'blocked' || v === 'always_allow' || asking(v))
const named = (v: unknown): v is string =>
  typeof v === 'string' &&
  /^[A-Za-z0-9_][A-Za-z0-9_.:-]{0,255}$/.test(v) &&
  !Object.hasOwn(Object.prototype, v) &&
  v !== 'prototype'
const stale = 'The connector or its access rules changed. Discover tools again.'
type Rule = { name: string; description: string; level: ToolLevel; stored: ToolLevel }
type View = { tools: Rule[]; revision: string; enforced: boolean; asks: boolean }
type Query = { profile: string; name: string } & (
  | { action: 'discover' }
  | { action: 'apply'; revision: string; names: string[]; updates: Record<string, ToolLevel> }
)
export type PolicyOps = { mcpPolicies: [Query, View] }
function filter(raw: unknown) {
  if (raw === undefined || raw === null) return
  if (!Array.isArray(raw) || !raw.every(named))
    throw Error(
      'This connector uses patterns or custom filters. Review them in Tool access before editing individual tools.',
    )
  return [...new Set<string>(raw)]
}
export function mcpPolicies(
  http: GatewayHttp,
  rpc: ServiceRpc,
  owner: (profile: string) => string | undefined,
) {
  const salt = randomBytes(32),
    editing = new Set<string>()
  return async (q: Query): Promise<View> => {
    const { profile, name } = q,
      target = owner(q.profile)
    if (
      !target ||
      profile === 'all' ||
      !validProfile(profile) ||
      typeof name !== 'string' ||
      !name.split('/').every(named) ||
      name.length > 200
    )
      throw Error('Choose a configured connector.')
    const check = () => {
      if (target !== owner(profile)) throw Error(stale)
    }
    const base = { profile, includeDefaultProfile: true }
    const read = async () => {
      check()
      const [data, capabilities] = await Promise.all([
        http({ ...base, path: '/api/mcp/servers' }),
        http({ profile: 'default', path: '/api/plugins/hermes-hq-push/status' }).catch(
          () => ({}) as Record<string, unknown>,
        ),
      ])
      check()
      const row = Array.isArray(data.servers)
        ? data.servers.map(record).find((s) => s.name === name)
        : undefined
      if (!row || !['config', 'plugin'].includes(string(row.source))) throw Error(stale)
      const config = row.source === 'config'
      const enforced = config && capabilities.toolPermissions === true
      const asks = enforced && capabilities.toolPermissionsAsk !== false
      const tools = record(row.tools)
      if (row.tools != null && (Array.isArray(row.tools) || typeof row.tools !== 'object')) throw Error(stale)
      const include = filter(tools.include),
        exclude = filter(tools.exclude)
      if (
        tools.permissions != null &&
        (Array.isArray(tools.permissions) || typeof tools.permissions !== 'object')
      )
        throw Error(stale)
      const permissions = record(tools.permissions)
      const describe = (tool: string) => {
        const raw = permissions[tool]
        if (Object.hasOwn(permissions, tool) && (!valid(raw) || raw === 'blocked'))
          throw Error('Review the current tool permissions on the host first.')
        const stored: ToolLevel = valid(raw) && raw !== 'blocked' ? raw : 'always_allow'
        const enabled = include ? include.includes(tool) : !exclude?.includes(tool)
        return { stored, level: enabled ? stored : ('blocked' as ToolLevel) }
      }
      const view = (names: string[], labels: Map<string, string> = new Map()): View => ({
        enforced,
        asks,
        tools: names.map((name) => ({ name, description: labels.get(name) || '', ...describe(name) })),
        revision: createHmac('sha256', salt)
          .update(JSON.stringify([target, profile, row, enforced, asks, names]))
          .digest('hex'),
      })
      return { config, enforced, asks, view, describe, include, exclude }
    }
    if (q.action === 'discover') {
      const before = await read()
      const result = record(
        await rpc(profile, 'mcp.servers.test', { name, profile, refresh: true }, 60000).catch(() => {
          throw Error('Could not discover tools. Check the connection and sign-in.')
        }),
      )
      if (result.ok !== true || !Array.isArray(result.tools))
        throw Error('Check the connector and sign in before discovering tools.')
      const tools = new Map<string, string>()
      for (const v of result.tools) {
        const t = record(v)
        if (!named(t.name) || tools.has(t.name) || tools.size >= 1000)
          throw Error('This connector’s tools need manual filters. Use Tool access.')
        tools.set(t.name, maskSecrets(string(t.description)).slice(0, 400))
      }
      const after = await read()
      if (before.view([]).revision !== after.view([]).revision) throw Error(stale)
      return after.view([...tools.keys()], tools)
    }
    if (q.action !== 'apply' || !Array.isArray(q.names) || q.names.length > 1000 || !q.names.every(named))
      throw Error(stale)
    if (editing.has(profile)) throw Error('Wait for the previous connector change.')
    editing.add(profile)
    try {
      const before = await read()
      if (before.view(q.names).revision !== q.revision) throw Error(stale)
      const include = before.include && new Set(before.include),
        exclude = new Set(before.exclude)
      const changes = Object.entries(record(q.updates))
      const permissions: Record<string, ToolLevel> = {}
      if (!changes.length) throw Error('Choose at least one tool to change.')
      for (const [tool, level] of changes) {
        if (!q.names.includes(tool) || !valid(level))
          throw Error('Choose discovered tools and supported permissions.')
        const { stored } = before.describe(tool)
        if (level !== 'blocked') {
          if ((asking(level) && !before.asks) || (stored !== level && !before.enforced))
            throw Error('This gateway cannot enforce the selected approval mode.')
          if (stored !== level) permissions[tool] = level
        }
        if (include) {
          if (level === 'blocked') include.delete(tool)
          else include.add(tool)
        } else if (level === 'blocked') exclude.add(tool)
        else exclude.delete(tool)
      }
      const registration = include ? { include: [...include] } : { exclude: [...exclude] }
      check()
      // A nested config patch updates only the changed permissions and the one
      // registration list. Never replace an entire server or replay its credentials.
      const answer =
        before.config && before.enforced
          ? await http({
              ...base,
              path: '/api/config',
              method: 'PUT',
              body: {
                config: {
                  mcp_servers: {
                    [name]: {
                      tools: { ...registration, ...(Object.keys(permissions).length ? { permissions } : {}) },
                    },
                  },
                },
              },
            })
          : await http({
              ...base,
              path: '/api/mcp/servers/' + name.split('/').map(encodeURIComponent).join('/') + '/tools',
              method: 'PUT',
              body: registration,
            })
      check()
      const after = await read()
      if (
        answer.ok !== true ||
        after.enforced !== before.enforced ||
        after.asks !== before.asks ||
        changes.some(([tool, level]) => after.describe(tool).level !== level)
      )
        throw Error('The gateway did not confirm every tool change. Refresh and review access.')
      return after.view(q.names)
    } finally {
      editing.delete(profile)
    }
  }
}
