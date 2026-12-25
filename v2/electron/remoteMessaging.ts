import { createHmac, randomBytes } from 'node:crypto'
import type { AgentOps, ChannelCatalog, WebhookList, PairingAccess, PairingIndex } from '../src/shared/agent'
import { record, string } from '../src/shared/identity'
import { validDestination } from '../src/shared/delivery'
import { maskSecrets } from '../src/shared/maskSecrets'
import type { GatewayHttp } from './gatewayHttp'
import { validProfile } from './connection'

type Dict = Record<string, unknown>
const rows = (v: unknown): Dict[] => (Array.isArray(v) ? v.map(record) : [])
const strings = (v: unknown, max = 160) =>
  Array.isArray(v) ? v.map((x) => plain(x, max)).filter(Boolean) : []
const plain = (v: unknown, max = 500) => maskSecrets(string(v)).slice(0, max)
const safe = (v: unknown, max: number) =>
  typeof v === 'string' && v.length <= max && !v.includes('\0') && plain(v, max) === v && !v.includes('${')
const stale = 'The Bot or its messaging settings changed. Refresh before continuing.'
const requireCurrent = (match: unknown) => {
  if (!match) throw Error(stale)
}
const webPage = (v: unknown) => {
  const url = URL.parse(string(v).trim())
  return url && /^https?:$/.test(url.protocol) && url.hostname && !url.username && !url.password && url.href.length <= 2048 ? url.href : undefined
}
const platformKey = (x: string) => /^[a-z0-9][a-z0-9_-]{0,79}$/i.test(x)
const fieldKey = (x: string) =>
  /^[A-Z_][A-Z0-9_]{0,159}$/.test(x) &&
  !/^(?:DYLD_|LD_|GIT_|PYTHON|NODE_|HERMES_HOME|PATH$|HOME$|SHELL$|BASH_ENV$|ENV$|ZDOTDIR$)/.test(x)

export function remoteMessaging(http: GatewayHttp, owner: (profile: string) => string | undefined) {
  const key = randomBytes(32)
  const writing = new Set<string>()
  function scope(profile: string, path: string) {
    const identity = owner(profile)
    if (!identity || !validProfile(profile) || profile === 'all') throw Error('Choose a connected Bot.')
    const request = { profile, path, includeDefaultProfile: true, timeout: 90000 }
    const revision = (value: unknown) =>
      createHmac('sha256', key)
        .update(JSON.stringify([profile, identity, path, value]))
        .digest('hex')
    const run: GatewayHttp = async (q) => {
      requireCurrent(owner(profile) === identity)
      const result = await http(q)
      requireCurrent(owner(profile) === identity)
      return result
    }
    const execute = async <T>(edit: unknown, fn: () => Promise<T>) => {
      if (!edit) return fn()
      requireCurrent(!writing.has(profile))
      writing.add(profile)
      try {
        return await fn()
      } finally {
        writing.delete(profile)
      }
    }
    return { request, revision, run, execute }
  }
  async function agentChannels({ profile, edit }: AgentOps['agentChannels'][0]): Promise<ChannelCatalog> {
    const { request, revision, run, execute } = scope(profile, '/api/messaging/platforms')
    const read = async () => {
      const data = await run(request)
      if (!Array.isArray(data.platforms)) throw Error('This gateway does not list channels.')
      const items = rows(data.platforms)
        .filter((p) => platformKey(string(p.id)))
        .map((p) => ({
          id: string(p.id),
          name: plain(p.name, 160) || string(p.id),
          description: plain(p.description),
          state: plain(p.state, 60),
          enabled: p.enabled === true,
          configured: p.configured === true,
          shared: p.relay_exclusive === true,
          managed: p.managed === true || data.managed === true || !Array.isArray(p.env_vars),
          guide: webPage(p.docs_url),
          fields: rows(p.env_vars)
            .filter((f) => fieldKey(string(f.key)))
            .map((f) => ({
              key: string(f.key),
              label: plain(f.prompt, 180) || string(f.key),
              description: plain(f.description || f.help),
              present: f.is_set === true,
              password: f.is_password !== false,
              required: f.required === true,
              advanced: f.advanced === true,
              locked: f.locked === true || f.managed === true,
            })),
        }))
      const catalog = rows(data.available)
      const optional = catalog.filter(p => platformKey(string(p.name)) &&
        catalog.filter(row => row.name === p.name).length === 1).map(p => ({
          name: string(p.name), title: plain(p.title, 160), summary: plain(p.summary),
          disclosure: plain(p.disclosure, 4000),
          blocked: data.managed === true || !!p.blocked || string(p.disclosure).length > 4000,
          reason: plain(p.blocked_reason), command: plain(string(p.install_command).length > 500 ? '' : p.install_command).replace(/[\x00-\x1f]/g, ' ').trim(),
        }))
      return { items, revision: revision([data.signature, items, catalog]), optional, remote: true }
    }
    return execute(edit, async () => {
      const current = await read()
      if (!edit) return current
      if (edit.install === true) {
        const selected = current.optional.find(p => p.name === edit.id)
        if (!selected || selected.blocked || edit.confirm !== selected.name || edit.revision !== current.revision)
          throw Error(stale)
        const result = await run({ ...request, method: 'POST', timeout: 300000,
          path: '/api/messaging/catalog/' + encodeURIComponent(selected.name) + '/install', body: {} })
        requireCurrent(result.ok === true && (!result.plugin_name || result.plugin_name === selected.name))
        const next = await read()
        const platforms = strings(result.platforms)
        if (!next.items.some(p => platforms.includes(p.id) || p.id === selected.name))
          throw Error('Installation reported success. Refresh the channel list before trying again.')
        return next
      }
      const p = current.items.find((x) => x.id === edit.id)
      if (!p || p.shared || p.managed || edit.confirm !== p.id || edit.revision !== current.revision)
        throw Error(stale)
      const allowed = new Set(p.fields.filter((f) => !f.locked).map((f) => f.key))
      const { changes, remove, enabled } = edit
      if (
        !changes ||
        Array.isArray(changes) ||
        typeof changes !== 'object' ||
        !Array.isArray(remove) ||
        (enabled !== undefined && typeof enabled !== 'boolean') ||
        remove.some((k) => !allowed.has(k)) ||
        Object.entries(changes).some(
          ([k, v]) =>
            !allowed.has(k) ||
            remove.includes(k) ||
            typeof v !== 'string' ||
            !v.trim() ||
            v.length > 16384 ||
            /[\x00\r\n]/.test(v),
        ) ||
        (!Object.keys(changes).length && !remove.length && enabled === undefined) ||
        (enabled &&
          p.fields.some(
            (f) => f.required && (!f.present || remove.includes(f.key)) && !Object.hasOwn(changes, f.key),
          ))
      )
        throw Error('Review the channel fields before saving.')
      const result = await run({
        ...request,
        method: 'PUT',
        path: request.path + '/' + p.id,
        body: { profile, enabled, env: changes, clear_env: remove },
      })
      requireCurrent(result.ok === true)
      const next = await read()
      const row = next.items.find((x) => x.id === p.id)
      if (
        !row ||
        (enabled !== undefined && row.enabled !== enabled) ||
        Object.keys(changes).some((k) => !row.fields.some((f) => f.key === k && f.present)) ||
        remove.some((k) => row.fields.some((f) => f.key === k && f.present))
      )
        throw Error('Could not verify the saved channel. Refresh before trying again.')
      const live = record(result.live)
      return { ...next, applied: (live.applied ?? result.hot_served) === true,
        restartDetail: live.applied === false ? plain(live.detail, 300).trim() || undefined : undefined,
        needsCredentials: string(live.state).trim().toLowerCase() === 'not_configured' }
    })
  }

  async function agentPairing({ profile, edit }: AgentOps['agentPairing'][0]): Promise<PairingIndex> {
    const { request, revision, run, execute } = scope(profile, '/api/pairing')
    async function read() {
      const data = await run(request)
      if (!Array.isArray(data.pending) || !Array.isArray(data.approved))
        throw Error('This gateway does not list pairing requests.')
      const entries = new Map<string, Dict>()
      const items: PairingAccess[] = []
      for (const pending of [true, false])
        for (const row of rows(pending ? data.pending : data.approved)) {
          const platform = string(row.platform),
            user = String(row.user_id ?? '')
          if (!platformKey(platform) || !user || !safe(user, 180)) continue
          const id = revision([platform, user, pending, row.request_id, row.approved_at, row.user_name])
          entries.set(id, row)
          items.push({
            id,
            user,
            platform,
            pending,
            name: plain(row.user_name, 180),
            actionable: !pending || !!string(row.request_id),
            age: typeof row.age_minutes === 'number' ? row.age_minutes : undefined,
            at: typeof row.approved_at === 'number' ? row.approved_at : undefined,
          })
        }
      return { index: { items, locked: data.managed === true }, entries }
    }
    return execute(edit, async () => {
      const { index, entries } = await read()
      if (!edit) return index
      const match = index.items.find((i) => i.id === edit.id)
      if (
        !match?.actionable ||
        index.locked ||
        edit.confirm !== match.user ||
        edit.action !== (match.pending ? 'approve' : 'revoke')
      )
        throw Error(stale)
      const details = match.pending
        ? { request_id: entries.get(match.id)?.request_id }
        : { user_id: match.user }
      const result = await run({
        ...request,
        path: request.path + '/' + edit.action,
        method: 'POST',
        body: { profile, platform: match.platform, ...details },
      })
      requireCurrent(result.ok === true)
      const next = (await read()).index
      const approved = next.items.some(i => !i.pending && i.platform === match.platform && i.user === match.user)
      requireCurrent(approved === match.pending && !next.items.some((i) => i.id === match.id))
      return next
    })
  }

  async function agentWebhooks({ profile, edit }: AgentOps['agentWebhooks'][0]): Promise<WebhookList> {
    const { request, revision, run, execute } = scope(profile, '/api/webhooks')
    const read = async () => {
      const data = await run(request)
      if (!Array.isArray(data.subscriptions) || typeof data.enabled !== 'boolean')
        throw Error('This gateway does not list webhook routes.')
      const items = rows(data.subscriptions).map((row) => ({
        name: plain(row.name, 100),
        url: plain(row.url),
        description: plain(row.description, 300),
        signed: row.secret_set === true,
        signature: plain(row.signature, 32),
        enabled: row.enabled !== false,
        deliver: plain(row.deliver, 80) || 'log',
        destination: plain(row.deliver_chat_id || record(row.deliver_extra).chat_id, 160),
        direct: row.deliver_only === true,
        events: strings(row.events).slice(0, 200),
        skills: strings(row.skills, 100).slice(0, 20),
      }))
      return {
        items,
        locked: data.managed === true,
        enabled: data.enabled,
        revision: revision(data),
        immediate: true,
      }
    }
    return execute(edit, async () => {
      const current = await read()
      if (!edit) return current
      const { name, action } = edit
      if (
        !/^[a-z0-9][a-z0-9_-]{0,99}$/.test(name) ||
        current.locked ||
        edit.confirm !== name ||
        edit.revision !== current.revision
      )
        throw Error(stale)
      if (action === 'receiver') {
        requireCurrent(!current.enabled && name === 'webhooks' && !current.items.some(item => item.enabled && !item.signed))
        const response = await run({ ...request, method: 'POST', path: request.path + '/enable', body: {} })
        const next = await read()
        const restart = response.needs_restart === true && response.restart_started !== true
        // The saved answer says it is on even when the running gateway hasn't restarted yet.
        if (response.ok === false || (!next.enabled && response.needs_restart !== true && response.restart_started !== true))
          throw Error('Webhooks are not active yet. Check the gateway restart status and refresh.')
        return { ...next, enabled: true, restart }
      }
      const existing = current.items.find((i) => i.name === name)
      if (edit.action === 'create') {
        const {
          description = '',
          direct = false,
          deliver = 'log',
          destination = '',
          skills = [],
          prompt,
          signature,
          secret,
          events,
        } = edit
        if (
          !current.enabled ||
          existing ||
          edit.activate !== true ||
          !safe(description, 300) ||
          !safe(prompt, 16000) ||
          typeof direct !== 'boolean' ||
          !['generic', 'github', 'gitlab', 'linear'].includes(signature) ||
          typeof secret !== 'string' ||
          !secret.trim() ||
          secret.length > 4096 ||
          /[\x00-\x1f]/.test(secret) ||
          !Array.isArray(events) ||
          events.length >= 200 ||
          events.some((e) => !e || !safe(e, 160)) ||
          deliver === 'github_comment' ||
          !validDestination(deliver, destination) ||
          !safe(destination, 160) ||
          !Array.isArray(skills) ||
          skills.length > 20 ||
          skills.some((s) => !safe(s, 100) || !/^[a-z0-9][a-z0-9_.-]*$/i.test(s)) ||
          (direct && (!prompt.trim() || deliver === 'log' || skills.length))
        )
          throw Error('Review the live route, signing secret and delivery settings.')
        const result = await run({
          ...request,
          method: 'POST',
          body: {
            name,
            description: description.trim(),
            events,
            skills,
            prompt,
            deliver,
            deliver_only: direct,
            deliver_chat_id: destination || undefined,
            signature,
            secret: secret.trim(),
          },
        })
        requireCurrent(result.name === name)
      } else {
        if (
          !existing ||
          !['remove', 'enable', 'disable'].includes(action) ||
          (action === 'enable' && (!current.enabled || !existing.signed))
        )
          throw Error(stale)
        const path = request.path + '/' + name
        const result = await run(
          action === 'remove'
            ? { ...request, path, method: 'DELETE' }
            : { ...request, path: path + '/enabled', method: 'PUT', body: { enabled: action === 'enable' } },
        )
        requireCurrent(result.ok === true)
      }
      const next = await read()
      const after = next.items.find((i) => i.name === name)
      requireCurrent(action === 'remove' ? !after : after?.enabled === (action !== 'disable'))
      return next
    })
  }
  return { agentChannels, agentPairing, agentWebhooks }
}
