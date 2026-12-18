import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { record, string } from '../src/shared/identity'
import { validProfile } from './connection'
import type { ServiceRpc } from './mcpAccounts'
import { PrivateRecord, type SecureCipher } from './privateRecord'

type Connector = {
  profile: string
  name: string
  status: string
  tools: number
  transport: string
  source: string
}
type Issue = { profile: string; name: string; status: 'failed' | 'sign-in'; first: number; confirmed: number }
type Stored = Issue & { identity: string }
type Report = { issues: Issue[]; rows: Connector[]; unavailable: string[]; pending: boolean; checked: number }
type HealthQuery = { profiles: string[]; refresh?: boolean }
export type HealthOps = { connectorHealth: [HealthQuery, Report] }
const nameOk = (s: unknown): s is string => typeof s === 'string' && /^[a-zA-Z0-9_][\w./:-]{0,199}$/.test(s)
const stamp = (id: string) => createHash('sha256').update(id).digest('hex')
const valid = (v: unknown): v is Stored[] =>
  Array.isArray(v) &&
  v.every(
    (i) =>
      i &&
      validProfile(i.profile) &&
      nameOk(i.name) &&
      ['failed', 'sign-in'].includes(i.status) &&
      typeof i.identity === 'string' &&
      Number.isFinite(i.first) &&
      Number.isFinite(i.confirmed),
  )
export function healthFile(root: string, cipher: SecureCipher) {
  return new PrivateRecord(join(root, 'connector-alerts'), cipher, valid)
}
function index(value: unknown) {
  const data = record(value)
  if (!Array.isArray(data.servers)) throw Error()
  const result = new Map<string, Record<string, unknown>>()
  for (const item of data.servers) {
    const row = record(item)
    if (!nameOk(row.name) || result.has(row.name)) throw Error()
    result.set(row.name, row)
  }
  return result
}
export function inspectConnectors(profile: string, list: unknown, runtime: unknown) {
  const active = index(runtime),
    settings = index(list)
  return [...new Set([...settings.keys(), ...active.keys()])].map((name) => {
    const row = active.get(name),
      server = settings.get(name)
    const state = string(row?.status)
    const status =
      server?.enabled === false || row?.disabled === true || state === 'disabled'
        ? 'disabled'
        : row?.needs_auth === true || (server?.auth === 'oauth' && server.oauth_tokens_present === false)
          ? 'sign-in'
          : ['connected', 'failed', 'connecting', 'lazy', 'configured'].includes(state)
            ? state
            : 'configured'
    return {
      profile,
      name,
      status,
      tools: Math.max(0, Math.trunc(Number(row?.tools) || 0)),
      transport: row?.transport === 'stdio' || server?.transport === 'stdio' ? 'Command' : 'HTTP',
      source: server?.source === 'plugin' ? 'Plugin' : 'Configuration',
    }
  })
}
// Successful pairs of metadata reads only. A failed read cannot erase the last
// confirmed problem. No MCP test or local executable is started by this report.
export function connectorHealth(
  rpc: ServiceRpc,
  owner: (profile: string) => string | undefined,
  file: Pick<PrivateRecord<Stored[]>, 'read' | 'write' | 'clear'>,
  now = Date.now,
) {
  const failures = new Map<string, number>()
  let stored: Stored[] | undefined
  const cached = new Map<string, { time: number; rows: Connector[]; pending: boolean }>()
  const running = new Map<string, Promise<Connector[]>>()
  const scan = (profile: string, id: string) => {
    const existing = running.get(id)
    if (existing) return existing
    const request = (async () => {
      const list = await rpc(profile, 'mcp.servers.list', { profile }, 12000)
      const status = await rpc(profile, 'mcp.servers.status', { profile }, 12000)
      const rows = inspectConnectors(profile, list, status)
      if (owner(profile) !== id) throw Error()
      const time = now(),
        identity = stamp(id)
      let pending = false
      const next = (stored || []).filter((s) => s.profile !== profile)
      const seen = new Set<string>()
      for (const { name, status } of rows) {
        if (status !== 'sign-in' && status !== 'failed') continue
        const prior = stored?.find(
          (s) => s.identity === identity && s.profile === profile && s.name === name && s.status === status,
        )
        if (!prior && status === 'failed') {
          const key = identity + ':' + name
          seen.add(key)
          if (!failures.has(key)) failures.set(key, time)
          if (time - failures.get(key)! < 10000) {
            pending = true
            continue
          }
        }
        next.push({
          identity,
          profile,
          name,
          status,
          first: prior?.first ?? time,
          confirmed: prior && time - prior.confirmed < 3600000 ? prior.confirmed : time,
        })
      }
      for (const key of failures.keys())
        if (key.startsWith(identity + ':') && !seen.has(key)) failures.delete(key)
      stored = next
      cached.set(id, { time, rows, pending })
      return rows
    })().finally(() => running.delete(id))
    running.set(id, request)
    return request
  }
  return async (q: HealthQuery): Promise<Report> => {
    if (
      !Array.isArray(q.profiles) ||
      q.profiles.length > 30 ||
      !q.profiles.every((p) => typeof p === 'string' && validProfile(p) && p !== 'all')
    )
      throw Error('Choose up to 30 Bots.')
    if (!stored) {
      try {
        stored = file.read() ?? []
      } catch {
        stored = []
      }
    }
    const initial = JSON.stringify(stored)
    stored = stored.filter(
      (i) => now() - i.confirmed < 86400000 && !!owner(i.profile) && i.identity === stamp(owner(i.profile)!),
    )
    const rows: Connector[] = [],
      unavailable: string[] = []
    const profiles = [...new Set(q.profiles)]
    let pending = false,
      checked = 0
    for (let i = 0; i < profiles.length; i += 2) {
      await Promise.all(
        profiles.slice(i, i + 2).map(async (p) => {
          const id = owner(p)
          if (!id) return
          const last = cached.get(id)
          try {
            const current =
              last && !q.refresh && now() - last.time < (last.pending ? 10000 : 600000)
                ? last.rows
                : await scan(p, id)
            if (owner(p) !== id) return
            rows.push(...current)
            pending ||= cached.get(id)?.pending === true
            checked++
          } catch {
            unavailable.push(p)
          }
        }),
      )
    }
    if (initial !== JSON.stringify(stored)) {
      try {
        if (stored.length) file.write(stored)
        else file.clear()
      } catch {
        /* in-memory reports still work with locked Keychain */
      }
    }
    const issues = stored
      .filter((i) => profiles.includes(i.profile) && i.identity === stamp(owner(i.profile) ?? ''))
      .map(({ identity: _, ...i }) => i)
      .sort((a, b) => b.first - a.first)
    return {
      issues,
      rows: rows.filter((r) => !unavailable.includes(r.profile)),
      unavailable,
      pending,
      checked,
    }
  }
}
