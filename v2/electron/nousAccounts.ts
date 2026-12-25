import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import { jsonRpcErrorReason } from '../vendor/hermes/json-rpc-channel'
import { validProfile } from './connection'
import { authorizationPage, openAuthorizationPage } from './authorizationPage'
import { record, string } from '../src/shared/identity'
import { maskSecrets } from '../src/shared/maskSecrets'
import type { ServiceRpc } from './mcpAccounts'
type Account = { id: string; alias: string; label: string; status: string; active: boolean; retired: boolean }
type Tool = {
  slug: string
  name: string
  description: string
  facet: string
  enabled: boolean
  locked: boolean
  /** The organization turned it off, not this account's own rules. */
  org: boolean
  deprecated: boolean
}
type Policy = {
  enabled: boolean
  locked: boolean
  tools: Tool[]
  stale: boolean
  available: boolean
  /** The gateway reports this app for one Bot, so its switch changes only that Bot. */
  perBot: boolean
  /** The member rules shared by every Bot on the account turn this app off. */
  accountOff: boolean
}
type View = { accounts: Account[]; named: boolean; policy?: Policy; revision: string }
type Impact = { bots: string[]; unavailable: string[]; revision: string }
type Flow = { ticket: string; host: string }
type Result = { labels?: Record<string, string>; view?: View; impact?: Impact; flow?: Flow; message?: string;
  /** Someone else saved these rules first. Nothing was written; this is their version. */
  conflict?: View }
type Base = { profile: string; slug: string }
type Edit = { revision: string } & (
  | { action: 'rename'; id: string; alias: string }
  | { action: 'impact'; id: string }
  | { action: 'remove'; id: string; impact: string }
  | { action: 'connect'; id?: string; alias?: string }
  | { action: 'enable'; enabled: boolean }
  | { action: 'tools'; changes: Record<string, boolean> }
)
type Request = Base &
  (
    | { action: 'list'; refresh?: boolean }
    | { action: 'labels' }
    | Edit
    | { action: 'begin'; reconnect: boolean }
    | { action: 'open'; ticket: string; host: string; privateSession?: boolean }
    | { action: 'check' | 'stop'; ticket: string; passive?: boolean }
  )
export type NousOps = { nous: [Request, Result] }
type Operation = Base & {
  close?: () => void
  reconnect: boolean
  target?: string
  op: string
  page: ReturnType<typeof authorizationPage>
  identity: string
  expires: number
  alias?: string
}
const objectOwner = { type: 'account' }
const stale = 'These connections or access rules changed. Refresh before continuing.'
const unavailable = 'Nous accounts are unavailable. Check the gateway version and your Nous sign-in.'
const text = (v: unknown) => maskSecrets(string(v)).slice(0, 500)
const values = (v: unknown): string[] => {
  if (v == null) return []
  if (!Array.isArray(v) || !v.every((x) => typeof x === 'string' && x && x.length <= 256)) throw Error(stale)
  return [...new Set(v)]
}
function rule(layer: unknown, slug: string) {
  const r = record(layer),
    body = record(r.body),
    tags = record(body.tags)
  if (!['unrestricted', 'deny', 'allow', 'deny-all'].includes(string(body.mode))) throw Error(stale)
  return {
    member: r.kind === 'member',
    revision: string(r.revision),
    enabled:
      body.mode === 'allow'
        ? values(body.connectors).includes(slug)
        : body.mode !== 'deny-all' && !values(body.disabled_connectors).includes(slug),
    disabled: values(record(body.tools)[slug]),
    enableTags: values(tags.enable),
    disableTags: values(tags.disable),
  }
}
function policyView(slug: string, policy: unknown, inventory: unknown, own: boolean | undefined) {
  const layers = record(policy).layers
  if (!Array.isArray(layers)) return
  const rules = layers.map((layer) => rule(layer, slug)),
    members = rules.filter((r) => r.member),
    others = rules.filter((r) => !r.member)
  const member = members[0]
  const listing = record(inventory)
  const available = Array.isArray(listing.tools) && listing.connector === slug
  const locked = members.length !== 1 || !member.revision || others.some((r) => !r.enabled)
  const seen = new Set<string>()
  const tools: Tool[] = []
  if (available)
    for (const value of listing.tools as unknown[]) {
      const tool = record(value),
        id = string(tool.slug),
        hints = values(tool.hints)
      if (!id || id.length > 256 || seen.has(id) || Object.hasOwn(Object.prototype, id) || id === 'prototype')
        throw Error(stale)
      seen.add(id)
      const tagLock = rules.some(
        (r) =>
          r.disableTags.some((h) => hints.includes(h)) ||
          (!!r.enableTags.length && !r.enableTags.some((h) => hints.includes(h))),
      )
      const denied = tagLock || others.some((r) => r.disabled.includes(id))
      tools.push({
        slug: id,
        name: text(tool.name) || id,
        description: text(tool.description),
        facet: text(tool.facet),
        enabled: !denied && !member?.disabled.includes(id),
        locked: denied || locked,
        org: denied,
        deprecated: tool.deprecated === true,
      })
    }
  const view: Policy = {
    enabled: own !== false && !!member?.enabled && others.every((r) => r.enabled),
    locked,
    available,
    stale: listing.stale === true,
    perBot: own !== undefined,
    accountOff: member?.enabled === false,
    tools,
  }
  return { view, revision: member?.revision, disabled: member?.disabled || [], signature: rules }
}
export class NousAccounts {
  private salt = randomBytes(32)
  private flows = new Map<string, Operation>()
  private busy = false
  constructor(
    private rpc: ServiceRpc,
    private owner: (profile: string) => string | undefined,
    private bots: () => string[],
    private open: (url: string) => Promise<void>,
    private privateWindow?: (url: string) => Promise<() => void>,
  ) {}
  clear() {
    for (const flow of this.flows.values()) flow.close?.()
    this.flows.clear()
  }
  private token(input: unknown) {
    return createHmac('sha256', this.salt).update(JSON.stringify(input)).digest('hex')
  }
  private async accounts(profile: string, slug: string) {
    const data = record(
      await this.rpc(profile, 'connectors.accounts', { profile }).catch(() => {
        throw Error(unavailable)
      }),
    )
    if (!Array.isArray(data.accounts)) throw Error(unavailable)
    const rows = data.accounts.map(record)
    const ids = new Map<string, string>()
    const accounts = rows
      .filter((a) => a.connector === slug)
      .map((a) => {
        const key = string(a.connection_id),
          id = this.token([profile, slug, key])
        if (!key || ids.has(id)) throw Error(stale)
        ids.set(id, key)
        return {
          id,
          alias: text(a.alias),
          label: text(a.label),
          active: a.active === true,
          retired: a.disabled === true,
          status: text(a.status) || 'unknown',
        }
      })
      .sort(
        (a, b) =>
          Number(a.retired) - Number(b.retired) ||
          Number(b.active) - Number(a.active) ||
          a.id.localeCompare(b.id),
      )
    const named = !rows.length || rows.every((a) => Object.hasOwn(a, 'alias'))
    return { accounts, ids, named }
  }
  async run(q: Request): Promise<Result> {
    const { profile, slug } = q,
      identity = this.owner(profile)
    if (
      !validProfile(profile) ||
      !identity ||
      profile === 'all' ||
      typeof slug !== 'string' ||
      !/^[a-z0-9][a-z0-9_-]{0,127}$/.test(slug)
    )
      throw Error('Choose an app and a connected Bot.')
    const valid = () => {
      if (this.owner(profile) !== identity) throw Error(stale)
    }
    // One read for the whole page. The account references stay in this process.
    if (q.action === 'labels') {
      const data = record(await this.rpc(profile, 'connectors.accounts', { profile }).catch(() => ({})))
      valid()
      const labels: Record<string, string> = {}
      for (const row of Array.isArray(data.accounts) ? data.accounts.map(record) : []) {
        const app = string(row.connector), label = text(row.label) || text(row.alias)
        if (!/^[a-z0-9][a-z0-9_-]{0,127}$/.test(app) || !label || row.disabled === true) continue
        if (row.active === true || !Object.hasOwn(labels, app)) labels[app] = label
      }
      return { labels }
    }
    const begin = async (params: Record<string, unknown>, alias?: string, targetId?: string) => {
      valid()
      let result
      try { result = record(await this.rpc(profile, 'connectors.connect', params)) }
      catch (error) {
        valid()
        if (jsonRpcErrorReason(error) === 'LINK_STILL_VALID') {
          for (const [ticket, held] of this.flows)
            if (held.profile === profile && held.identity === identity && held.slug === slug &&
                held.reconnect === params.reconnect && held.alias === alias && held.target === targetId && held.expires > Date.now())
              return { flow: { ticket, host: held.page.host } }
        }
        throw Error('Sign-in did not start. Refresh your connections and try again.')
      }
      valid()
      const target = Array.isArray(result.targets) && result.targets.length === 1 ? record(result.targets[0]) : {}
      if (target.name !== slug || (alias && target.alias && target.alias !== alias)) throw Error(stale)
      if (target.state === 'connected') return { message: 'Account connected.' }
      if (result.settled || !string(result.op_id)) throw Error('Sign-in did not start. Check your account.')
      const page = authorizationPage(target.connect_url)
      const ticket = randomUUID()
      this.flows.set(ticket, { op: string(result.op_id), page, identity, profile, slug, alias,
        reconnect: params.reconnect === true, target: targetId, expires: Date.now() + 15 * 60000 })
      return { flow: { ticket, host: page.host } }
    }
    const call = async (method: string, params: Record<string, unknown>) => {
      valid()
      const result = await this.rpc(profile, method, { profile, ...params }).catch(() => {
        throw Error('Nous could not confirm the change. Refresh the account before retrying.')
      })
      valid()
      return record(result)
    }
    const load = async (refresh = false) => {
      valid()
      const { accounts, ids, named } = await this.accounts(profile, slug)
      const [policy, tools, apps] = await Promise.all([
        call('connectors.policy.get', {}).catch(() => null),
        call('connectors.tools', { slug, refresh }).catch(() => null),
        call('connectors.list', { owner: objectOwner }).catch(() => null),
      ])
      valid()
      const listed = Array.isArray(apps?.connectors) ? apps.connectors.map(record).find((a) => a.connector === slug) : undefined
      const own = typeof listed?.enabled === 'boolean' ? listed.enabled : undefined
      const rules = policyView(slug, policy, tools, own)
      const revision = this.token([identity, profile, slug, accounts, named, rules?.signature, rules?.view, own])
      return { view: { accounts, named, policy: rules?.view, revision }, ids, rules }
    }
    if (q.action === 'list') return { view: (await load(q.refresh === true)).view }
    for (const [key, session] of this.flows) if (session.expires <= Date.now()) { session.close?.(); this.flows.delete(key) }
    if (this.busy) throw Error('Wait for the current account change.')
    this.busy = true
    try {
      if (q.action === 'begin') {
        if (typeof q.reconnect !== 'boolean') throw Error(stale)
        return await begin({ profile, owner: objectOwner, connectors: [slug], reconnect: q.reconnect })
      }
      if ('ticket' in q) {
        const op = this.flows.get(q.ticket)
        if (!op || op.profile !== profile || op.slug !== slug || op.identity !== identity)
          throw Error('The sign-in expired. Check your accounts.')
        if (q.action === 'open') {
          if (q.privateSession) {
            if (!this.privateWindow || q.host !== op.page.host) throw Error(stale)
            op.close?.()
            op.close = await this.privateWindow(op.page.url)
            if (this.flows.get(q.ticket) !== op || this.owner(profile) !== identity) { op.close(); throw Error(stale) }
          } else await openAuthorizationPage(op.page, q.host, this.open)
          return { flow: { ticket: q.ticket, host: q.host } }
        }
        if (q.action !== 'check' && q.action !== 'stop') throw Error(stale)
        const params = { op_id: op.op, owner: objectOwner }
        if (q.action === 'stop') {
          op.close?.()
          this.flows.delete(q.ticket)
          await call('connection.respond', { ...params, result: { settled_by: 'continue' } }).catch(() => {})
          return { message: 'Stopped waiting for sign-in.' }
        }
        if (!q.passive) await call('connectors.operation.wake', params).catch(() => {})
        const result = await call('connectors.operation.status', params)
        const target = Array.isArray(result.targets) && result.targets.length === 1 ? record(result.targets[0]) : {}
        if (
          result.op_id !== op.op ||
          target.name !== slug ||
          (op.alias && target.alias && target.alias !== op.alias)
        )
          throw Error(stale)
        if (target.state === 'connected') {
          op.close?.()
          this.flows.delete(q.ticket)
          return { message: 'Account connected.' }
        }
        if (result.settled || !['initiated', 'pending'].includes(string(target.state))) {
          op.close?.()
          this.flows.delete(q.ticket)
          throw Error('Sign-in did not finish. Check the account and try again.')
        }
        return { flow: { ticket: q.ticket, host: op.page.host }, message: 'Waiting for sign-in.' }
      }
      const { view, ids, rules } = await load()
      const editableRules = (rules?: { view: Policy }) =>
        !!rules && rules.view.available && rules.view.enabled && !rules.view.stale && !rules.view.locked
      if (view.revision !== q.revision) {
        if (q.action === 'tools' && editableRules(rules)) return { conflict: view }
        throw Error(stale)
      }
      const account = 'id' in q ? view.accounts.find((a) => a.id === q.id) : undefined
      const key = account && ids.get(account.id)
      if ('id' in q && q.id && !key) throw Error(stale)
      if (q.action === 'connect' || q.action === 'rename') {
        const rename = q.action === 'rename'
        const alias = rename || !account ? string(q.alias).trim().toLowerCase() : account.alias
        if ((rename || !account) && (!view.named || !/^[a-z0-9][a-z0-9-]{0,31}$/.test(alias)))
          throw Error(
            'Use a unique name of up to 32 lowercase letters, numbers or dashes, starting with a letter or number.',
          )
        if (alias && view.accounts.some((a) => a.id !== account?.id && a.alias === alias))
          throw Error('This account name is already in use.')
        if (account?.retired) throw Error(stale)
        if (rename) {
          if (!key) throw Error(stale)
          const row = await call('connectors.accounts.rename', { connection_id: key, alias })
          if (row.connection_id !== key || row.connector !== slug || row.alias !== alias) throw Error(stale)
          return { message: 'Account renamed.' }
        }
        if (!view.named && account && view.accounts.filter((a) => !a.retired).length > 1)
          throw Error('Update Hermes before choosing an account to reconnect.')
        return await begin({ profile, owner: objectOwner, connectors: [slug], reconnect: !!account,
          ...(alias ? { alias } : key && view.named ? { connection_id: key } : {}) }, alias, key)
      }
      if (q.action === 'impact' || q.action === 'remove') {
        if (!key || account?.retired) throw Error(stale)
        const profiles = [
          ...new Set([
            profile,
            ...this.bots().filter((p) => p !== 'all' && validProfile(p) && this.owner(p)),
          ]),
        ].sort()
        const bots = [profile],
          unavailable: string[] = []
        const owners = profiles.map((p) => this.owner(p))
        for (let i = 0; i < profiles.length; i += 3)
          await Promise.all(
            profiles.slice(i, i + 3).map(async (p) => {
              if (p === profile) return
              try {
                const found = await this.accounts(p, slug)
                if (found.accounts.some((a) => !a.retired && found.ids.get(a.id) === key)) bots.push(p)
              } catch {
                unavailable.push(p)
              }
            }),
          )
        valid()
        if (profiles.some((p, i) => owners[i] !== this.owner(p))) throw Error(stale)
        const impact = {
          bots: bots.sort(),
          unavailable: unavailable.sort(),
          revision: this.token([key, view.revision, owners, bots, unavailable]),
        }
        if (q.action === 'impact') return { impact }
        if (q.impact !== impact.revision || (await load()).view.revision !== view.revision) throw Error(stale)
        const removed = await call('connectors.accounts.remove', { connection_id: key })
        if (removed.status !== 'removed' || removed.connection_id !== key || removed.connector !== slug)
          throw Error(stale)
        return { message: 'Disconnected the shared account.' }
      }
      if (!rules || rules.view.locked || !rules.revision) throw Error('This account policy cannot be edited.')
      const enabled = q.action === 'enable' ? q.enabled : undefined
      const disabled = new Set(rules.disabled)
      if (q.action === 'tools') {
        if (
          !rules.view.available ||
          !rules.view.enabled ||
          rules.view.stale ||
          !Object.keys(record(q.changes)).length
        )
          throw Error(stale)
        for (const [id, on] of Object.entries(record(q.changes))) {
          const tool = rules.view.tools.find((t) => t.slug === id)
          if (!tool || tool.locked || typeof on !== 'boolean')
            throw Error('Choose available tools permitted by your organization.')
          if (on) disabled.delete(id)
          else disabled.add(id)
        }
      } else if (q.action !== 'enable' || typeof enabled !== 'boolean') throw Error(stale)
      const change =
        q.action === 'tools'
          ? { type: 'tools', connector: slug, disabled_tools: [...disabled] }
          : { type: 'connector', connector: slug, enabled }
      let result
      try {
        valid()
        result = record(await this.rpc(profile, 'connectors.policy.set', { profile, change, expected_revision: rules.revision }))
        valid()
      } catch (error) {
        if (jsonRpcErrorReason(error) !== 'POLICY_CONFLICT') throw Error(stale)
        const fresh = await load()
        if (q.action === 'tools' && editableRules(fresh.rules)) return { conflict: fresh.view }
        if (q.action !== 'enable') throw Error(stale)
        if (!fresh.rules?.revision || fresh.rules.view.locked ||
            JSON.stringify(fresh.view.accounts) !== JSON.stringify(view.accounts)) throw Error(stale)
        if (fresh.rules.view.enabled === enabled) return { message: 'Nous access already updated.' }
        result = await call('connectors.policy.set', { change, expected_revision: fresh.rules.revision })
      }
      const after = (await load()).rules
      if (
        !after?.revision ||
        // One Bot's switch leaves the shared rules, and their revision, as they were.
        ((q.action === 'tools' || !after.view.perBot) && result.revision !== after.revision) ||
        (q.action === 'tools'
          ? Object.entries(q.changes).some(
              ([id, on]) => after.view.tools.find((t) => t.slug === id)?.enabled !== on,
            )
          : after.view.enabled !== enabled)
      )
        throw Error('The saved rules could not be verified. Refresh the account.')
      if (q.action === 'enable' && after.view.perBot)
        return {
          message: after.view.accountOff
            ? 'Turned off for every Bot on this Nous account.'
            : (enabled ? 'Turned on for @' : 'Turned off for @') + profile + '.',
        }
      return { message: 'Nous access updated and verified.' }
    } finally {
      this.busy = false
    }
  }
}
