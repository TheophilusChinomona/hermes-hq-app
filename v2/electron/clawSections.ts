import { jobList, scheduleWords, turnedOff } from './claw/cron'
import { formatLog } from './claw/diagnostics'
import { safe } from './claw/fields'
import { millis, record, string } from '../src/shared/identity'
import type { ProviderLimits } from '../src/shared/usageLimits'
import { maskSecrets } from '../src/shared/maskSecrets'
import type { ClawItem, ClawRead } from '../src/shared/clawSections'
type Fields = Record<string, unknown>
type Read = (method: string, params?: Fields) => Promise<Fields>
const clean = (v: unknown) => safe(string(v), 4000).trim()
const rows = (v: unknown) => (Array.isArray(v) ? v.slice(0, 500).map(record) : [])
const line = (...v: unknown[]) => v.map(clean).filter(Boolean).join(' · ')
const flag = (v: unknown, on: string, off: string) => (typeof v === 'boolean' ? (v ? on : off) : '')
const wrongAgent = (value: unknown, agentId: string) => value !== undefined && value !== agentId
const agentChanged = 'This section changed. Refresh and try again.'
// The sidebar needs percentages and reset times only. Keep provider
// credentials, raw errors and the full gateway response in the main process.
export function openClawLimits(status: unknown, now = Date.now()) {
  const source = record(status)
  const label = (value: unknown) => {
    const raw = string(value).trim()
    return raw.length <= 128 && !/[\x00-\x1f?=\\]|:\/\/|\b(?:sk-|bearer\s|ghp_|AIza)/i.test(raw)
      && maskSecrets(raw) === raw ? raw : ''
  }
  const groups = rows(source.providers).slice(0, 64).flatMap((p, i): ProviderLimits[] => {
    const windows = rows(p.windows).slice(0, 24).flatMap((w, index) => {
      const used = typeof w.usedPercent === 'number' ? w.usedPercent : w.used_percent
      if (typeof used !== 'number' || !Number.isFinite(used)) return []
      const rawReset = w.resetAt ?? w.resets_at ?? w.resetsAt
      const reset = typeof rawReset === 'string' ? Date.parse(rawReset) : millis(rawReset)
      const resetsAt = reset > 0 && Number.isFinite(new Date(reset).getTime()) ? reset : undefined
      if (resetsAt && resetsAt <= now) return []
      return [{
        label: label(w.label) || 'Window ' + (index + 1),
        left: 100 - Math.min(100, Math.max(0, used)),
        resetsAt,
      }]
    })
    const slug = label(p.provider)
    const display = label(p.displayName ?? p.display_name)
    const hasError = !!p.error
    if (!windows.length && !(hasError && (slug || display))) return []
    return [{
      slug: /^[\w.-]+$/.test(slug) ? slug : 'provider-' + i,
      name: display || slug || 'Provider ' + (i + 1),
      account: label(p.plan) || undefined,
      windows,
      status: !windows.length && hasError ? 'Unavailable' : undefined,
      notes: hasError ? [{ label: 'The provider could not update these limits.' }] : [],
      shares: [],
      warn: 70,
      danger: 90,
      precision: windows.some(w => !Number.isInteger(w.left)) ? 1 : 0,
    }]
  })
  return { groups, refreshing: source.refreshing === true }
}

/** Providers that answered without a usage window. Their own error text can hold private details, so only say that it failed. */
export const openClawSilent = (status: unknown) => rows(record(status).providers).slice(0, 64).flatMap((p) => {
  if (rows(p.windows).some((w) => typeof w.usedPercent === 'number' && Number.isFinite(w.usedPercent))) return []
  const name = clean(p.displayName).slice(0, 128) || clean(p.provider).slice(0, 128)
  return name ? [{ name: [name, clean(p.plan).slice(0, 128)].filter(Boolean).join(' · '), failed: !!p.error }] : []
})

export async function clawSection(
  request: Read,
  { profile: agentId, section, query }: ClawRead,
): Promise<ClawItem[]> {
  const agent = { agentId }
  const detail = (name: string, ...values: unknown[]) => ({ name: clean(name), detail: line(...values) })
  switch (section) {
    case 'status': {
      const r = await request('health')
      return [
        detail('Gateway', flag(r.ok, 'Healthy', 'Check gateway') || 'Status unknown', r.version),
        ...rows(r.agents).map((a) =>
          detail(string(a.name) || string(a.agentId), flag(a.isDefault, 'Default agent', '')),
        ),
      ]
    }
    case 'devices':
      return rows((await request('device.pair.list')).paired).map((d) =>
        detail(string(d.displayName) || string(d.deviceId), d.platform, d.role, d.clientMode),
      )
    case 'nodes':
      return rows((await request('node.list')).nodes).map((d) =>
        detail(
          string(d.displayName) || string(d.nodeId),
          d.platform,
          d.version,
          flag(d.connected, 'Connected', 'Offline'),
        ),
      )
    case 'usage':
      return rows((await request('usage.status')).providers).map((p) => ({
        ...detail(string(p.displayName ?? p.display_name) || string(p.provider), p.plan),
        allowances: rows(p.windows).flatMap(w => {
          const used = typeof w.usedPercent === 'number' ? w.usedPercent : w.used_percent
          return typeof used === 'number' && Number.isFinite(used)
            ? [{ label: clean(w.label), left: 100 - Math.min(100, Math.max(0, used)) }] : []
        }),
      }))
    case 'logs': {
      const data = await request('logs.tail', { limit: 100 })
      if (!Array.isArray(data.lines)) return []
      return data.lines
        .slice(-100)
        .filter((x): x is string => typeof x === 'string')
        .map(formatLog)
        .reverse()
        .map((s, i) => detail('Log ' + (i + 1), s))
    }
    case 'models':
      return rows((await request('models.list')).models).map((m) =>
        detail(string(m.name) || string(m.id), m.provider, m.id, flag(m.reasoning, 'Reasoning', '')),
      )
    case 'voice': {
      const v = await request('tts.status')
      return [detail('Text to speech', flag(v.enabled, 'Enabled', 'Disabled'), v.provider, v.auto)]
    }
    case 'skills': {
      const r = await request('skills.status', agent)
      if (wrongAgent(r.agentId, agentId)) throw Error(agentChanged)
      return rows(r.skills)
        .filter((s) => !wrongAgent(s.agentId, agentId))
        .map((s) =>
          detail(
            string(s.name),
            s.description,
            flag(s.disabled, 'Disabled', 'Enabled'),
            flag(s.eligible, 'Ready', 'Missing requirements'),
          ),
        )
    }
    case 'plugins': {
      const result = await request('plugins.list')
      return rows(result.plugins ?? result.items)
        .filter((p) => p.installed !== false)
        .map((p) => detail(string(p.name) || string(p.id), p.version, p.status, p.description))
    }
    case 'channels':
      return Object.entries(
        record((await request('channels.status', { probe: false })).channelAccounts),
      ).flatMap(([key, accounts]) =>
        rows(accounts).map((a) =>
          detail(
            key,
            a.name || a.accountId,
            flag(a.configured, 'Configured', 'Setup needed'),
            flag(a.running, 'Running', 'Stopped'),
            flag(a.connected, 'Connected', 'Offline'),
          ),
        ),
      )
    case 'memory': {
      if (typeof query !== 'string' || !query.trim() || query.length > 500)
        throw Error('Enter a memory search up to 500 characters.')
      const r = await request('memory.search', { agentId, query: query.trim(), maxResults: 30 })
      if (wrongAgent(r.agentId, agentId)) throw Error(agentChanged)
      return rows(r.results)
        .filter((m) => !wrongAgent(m.agentId, agentId))
        .map((m) => detail(string(m.path) || 'Memory', m.snippet))
    }
    case 'dreams': {
      const diary = await request('doctor.memory.dreamDiary', agent)
      if (wrongAgent(diary.agentId, agentId)) throw Error(agentChanged)
      return diary.found === false
        ? []
        : [{ name: 'Dream diary', detail: safe(string(diary.content), 64000) }]
    }
    case 'board':
      return rows((await request('workboard.cards.list')).cards).map((c) =>
        detail(string(c.title), c.status, c.description, c.priority),
      )
    case 'jobs':
      return (await jobList(request)).map((j) =>
        detail(
          string(j.name),
          j.agentId,
          flag(j.enabled, 'Enabled', 'Paused'),
          turnedOff(j),
          scheduleWords(j.schedule),
          record(j.state).lastStatus,
        ),
      )
    case 'files': {
      const listed = await request('agents.files.list', agent)
      if (wrongAgent(listed.agentId, agentId)) throw Error(agentChanged)
      const files = rows(listed.files).filter((f) =>
        !wrongAgent(f.agentId, agentId) && /^[\w.-]+\.md$/i.test(string(f.name)),
      )
      if (query !== undefined) {
        if (typeof query !== 'string' || !files.some((f) => !f.missing && f.name === query))
          throw Error('Choose an available agent file.')
        const response = await request('agents.files.get', { agentId, name: query })
        const f = record(response.file ?? response)
        if (
          wrongAgent(response.agentId, agentId) ||
          wrongAgent(f.agentId, agentId) ||
          (f.name && f.name !== query) ||
          typeof f.content !== 'string'
        )
          throw Error('This file changed. Refresh the list.')
        return [{ name: query, detail: safe(f.content, 128000) }]
      }
      return files.map((f) => ({
        name: string(f.name),
        detail: f.missing ? 'Missing' : typeof f.size === 'number' ? f.size + ' bytes' : '',
        file: f.missing ? undefined : string(f.name),
      }))
    }
    default:
      throw Error('Unknown OpenClaw section.')
  }
}
