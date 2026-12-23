import { createHash, createHmac, randomBytes } from 'node:crypto'
import { validProfile } from './connection'
import { record, string } from '../src/shared/identity'
import type { ServiceRpc } from './mcpAccounts'
import type { GatewayHttp } from './gatewayHttp'
import { connection, sessionId, type Connection, type Project } from './composioApi'
const field = 'dispatch-composio'
const key = 'COMPOSIO_API_KEY'
const name = 'composio'
export const changed = 'Composio or its Bot access changed. Refresh and review the project again.'
export type GatewayRecord = { identity: string; shared?: Connection; version?: number; profiles: string[] }
export type Grant = {
  profile: string
  state: 'on' | 'off' | 'disabled' | 'conflict' | 'unavailable'
  revision: string
}
export class ComposioGateway {
  private salt = randomBytes(32)
  constructor(
    private rpc: ServiceRpc,
    private http: GatewayHttp,
    private owner: (profile: string) => string | undefined,
  ) {}
  token(v: unknown) {
    return createHmac('sha256', this.salt).update(JSON.stringify(v)).digest('hex')
  }
  private async call(profile: string, method: string, params: Record<string, unknown>) {
    const id = this.owner(profile)
    if (!id) throw Error(changed)
    const result = await this.rpc(profile, method, params).catch(() => {
      throw Error('Check the gateway connection and refresh Composio.')
    })
    if (this.owner(profile) !== id) throw Error(changed)
    return record(result)
  }
  async gateway(): Promise<GatewayRecord> {
    const response = await this.call('default', 'profiles.list', { include_sessions: false })
    if (!Array.isArray(response.profiles)) throw Error(changed)
    const profiles = response.profiles.map(record)
    const home = profiles.find((p) => p.name === 'default')
    if (!home || profiles.filter((p) => p.name === 'default').length !== 1) throw Error(changed)
    const identity = createHash('sha256')
      .update(JSON.stringify([this.owner('default'), response.install_id ?? '']))
      .digest('hex')
    if (home.ui_meta != null && (typeof home.ui_meta !== 'object' || Array.isArray(home.ui_meta)))
      throw Error(changed)
    const raw = record(home.ui_meta)[field]
    const shared = connection(raw)
    if (raw != null && !shared) throw Error(changed)
    const revisions = home.ui_meta_revisions
    if (revisions !== undefined && (!revisions || typeof revisions !== 'object' || Array.isArray(revisions)))
      throw Error(changed)
    const revision = record(revisions)[field]
    if (
      revision !== undefined &&
      (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0)
    )
      throw Error(changed)
    const version = revisions === undefined ? undefined : Number(revision ?? 0)
    const names = profiles
      .map((p) => string(p.name))
      .filter((p) => p !== 'all' && validProfile(p))
      .sort()
    return { identity, shared, version, profiles: [...new Set(names)] }
  }
  async write(before: GatewayRecord, next?: Connection) {
    const current = await this.gateway()
    if (this.token(before) !== this.token(current)) throw Error(changed)
    const value = next ? { userId: next.userId, sessionId: next.sessionId, allBots: next.allBots } : null
    const answer = await this.call('default', 'profiles.configure', {
      name: 'default',
      ui_meta: { [field]: value },
      ...(before.version !== undefined ? { ui_meta_expected_revisions: { [field]: before.version } } : {}),
    })
    if (record(answer.applied).ui_meta !== true)
      throw Error('The gateway did not confirm the Composio project.')
    const result = await this.gateway()
    if (result.identity !== before.identity || this.token(result.shared ?? null) !== this.token(value))
      throw Error(changed)
    return result
  }
  async grant(profile: string, session: string): Promise<Grant> {
    const owner = this.owner(profile)
    if (!owner) throw Error(changed)
    const reply = await this.call(profile, 'mcp.servers.list', { profile })
    if (!Array.isArray(reply.servers)) throw Error(changed)
    const servers = reply.servers.map(record).filter((r) => r.name === name)
    if (servers.length > 1) throw Error(changed)
    const row = servers[0]
    const state = !row
      ? 'off'
      : row.source !== 'config' || !session || sessionId(row.url) !== session
        ? 'conflict'
        : row.enabled === false
          ? 'disabled'
          : 'on'
    return { profile, state, revision: this.token([profile, owner, session, row]) }
  }
  async access(g: GatewayRecord) {
    const grants: Grant[] = []
    for (let i = 0; i < g.profiles.length; i += 3) {
      const group = await Promise.all(
        g.profiles.slice(i, i + 3).map(async (profile) => {
          try {
            return await this.grant(profile, g.shared?.sessionId ?? '')
          } catch {
            return { profile, state: 'unavailable', revision: '' } as Grant
          }
        }),
      )
      grants.push(...group)
    }
    return grants
  }
  async importKey(profile: string, g: GatewayRecord) {
    if (
      !g.shared ||
      !g.profiles.includes(profile) ||
      !['on', 'disabled'].includes((await this.grant(profile, g.shared.sessionId)).state)
    )
      throw Error(changed)
    if (!(await this.keyPresent(profile)) || this.token(await this.gateway()) !== this.token(g))
      throw Error(changed)
    return this.reveal(profile)
  }
  private async keyPresent(profile: string) {
    const identity = this.owner(profile)
    if (!identity) throw Error(changed)
    const answer = await this.http({ profile, path: '/api/env', includeDefaultProfile: true })
    if (this.owner(profile) !== identity) throw Error(changed)
    if (!Object.keys(answer).some((k) => typeof record(answer[k]).is_set === 'boolean'))
      throw Error('Could not verify this Bot’s environment.')
    const field = record(answer[key])
    if (key in answer && typeof field.is_set !== 'boolean') throw Error(changed)
    if (field.managed === true || field.read_only === true || field.channel_managed === true)
      throw Error('This Bot’s project key is managed by the host.')
    return field.is_set === true
  }
  private async reveal(profile: string) {
    const identity = this.owner(profile)
    if (!identity) throw Error(changed)
    const stored = await this.http({
      profile,
      path: '/api/env/reveal',
      includeDefaultProfile: true,
      method: 'POST',
      body: { key },
    })
    if (this.owner(profile) !== identity) throw Error(changed)
    return string(stored.value)
  }
  // Only replaces the key this app saved earlier. A key from another project stays untouched.
  async replaceKey(project: Project, grant: Grant, previous: string) {
    const { profile } = grant
    if ((await this.grant(profile, project.sessionId)).revision !== grant.revision) throw Error(changed)
    if (!(await this.keyPresent(profile)) || (await this.reveal(profile)) !== previous) throw Error(changed)
    const saved = await this.http({ profile, path: '/api/env', includeDefaultProfile: true, method: 'PUT',
      body: { key, value: project.key } })
    if (saved.ok === false || (await this.reveal(profile)) !== project.key)
      throw Error('The gateway did not save the project key.')
    await this.call(profile, 'reload.mcp', { confirm: true }).catch(() => {})
  }
  async apply(project: Project, grant: Grant, on: boolean) {
    const { profile } = grant,
      identity = this.owner(profile)
    const validate = () => {
      if (!identity || this.owner(profile) !== identity) throw Error(changed)
    }
    validate()
    const before = await this.grant(profile, project.sessionId)
    if (
      grant.revision !== before.revision ||
      (on ? before.state !== 'off' : !['on', 'disabled'].includes(before.state))
    )
      throw Error(changed)
    const request = { profile, path: '/api/env', includeDefaultProfile: true }
    const env = async () => {
      validate()
      const present = await this.keyPresent(profile)
      validate()
      return present
    }
    const set = await env()
    if (on && set)
      throw Error('This Bot already has a Composio key. Review it in Vault & keys before granting access.')
    const erase = async () => {
      validate()
      // The key may have been replaced outside this app. Never erase another project’s key.
      if (!(await env()) || (await this.reveal(profile)) !== project.key)
        throw Error('The server was removed. A different project key remains in Vault & keys.')
      validate()
      const reply = await this.http({ ...request, method: 'DELETE', body: { key } })
      if (reply.ok === false || (await env())) throw Error('Check the remaining project key in Vault & keys.')
    }
    if (on) {
      const saved = await this.http({ ...request, method: 'PUT', body: { key, value: project.key } })
      validate()
      if (saved.ok === false || !(await env()) || (await this.reveal(profile)) !== project.key)
        throw Error('The gateway did not save the project key.')
      try {
        if ((await this.grant(profile, project.sessionId)).revision !== grant.revision) throw Error(changed)
        const result = await this.call(profile, 'mcp.servers.add', {
          profile,
          name,
          config: { url: project.url, headers: { 'x-api-key': '${COMPOSIO_API_KEY}' } },
        })
        if (result.ok !== true) throw Error(changed)
      } catch {
        const after = await this.grant(profile, project.sessionId).catch(() => undefined)
        if (after?.state === 'off') await erase()
        if (after?.state !== 'on')
          throw Error(
            'The grant was not confirmed. Check the Bot’s MCP servers and environment before retrying.',
          )
      }
    } else {
      if ((await this.grant(profile, project.sessionId)).revision !== grant.revision) throw Error(changed)
      if (set && (await this.reveal(profile)) !== project.key)
        throw Error('This Bot has a different project key. Review it in Vault & keys.')
      validate()
      const result = await this.call(profile, 'mcp.servers.remove', { profile, name })
      if (!result.removed) throw Error('The server removal was not confirmed. Check the Bot’s MCP servers.')
      if ((await this.grant(profile, project.sessionId)).state !== 'off') throw Error(changed)
      if (set) await erase()
    }
    validate()
    const after = await this.grant(profile, project.sessionId)
    if (after.state !== (on ? 'on' : 'off')) throw Error('The gateway did not confirm the new Bot access.')
    await this.call(profile, 'reload.mcp', { confirm: true }).catch(() => {})
  }
}
