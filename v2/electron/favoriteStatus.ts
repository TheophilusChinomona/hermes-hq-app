import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { millis, record, string } from '../src/shared/identity'
import { maskSecrets } from '../src/shared/maskSecrets'
import type { GatewayHttp } from './gatewayHttp'
import type { GatewayAccounts } from './accounts'
import { accountDigest } from './hqReader'

// Two Macs can have identical home paths and the same profile handles. Keep
// a separate installation key out of the board, scoped to the Hermes home.
export function localFavoriteGateway(root: string, homeScope: string) {
  const file = join(root, 'favorites-installation')
  const fresh = randomBytes(32).toString('hex')
  let key = fresh
  try {
    if (!existsSync(file)) {
      mkdirSync(root, { recursive: true, mode: 0o700 })
      writeFileSync(file, fresh, { flag: 'wx', mode: 0o600 })
    }
    const saved = readFileSync(file, 'utf8')
    if (/^[a-f0-9]{64}$/.test(saved)) key = saved
  } catch {
    /* Without durable storage, only this window can match the ID. */
  }
  return (
    'local:' +
    createHash('sha256')
      .update(key + '|' + homeScope)
      .digest('hex')
  )
}

// V1 identifies accounts by normalized URL and username. Password sign-ins
// retain only the digest. Never expose the username or guess across providers.
export function favoriteAccountDigest(accounts: Pick<GatewayAccounts, 'list' | 'nativeAccount'>, id: string) {
  if (!id) return
  const native = accounts.nativeAccount(id)
  if (!native) return
  const hash = accountDigest(native)
  for (const other of accounts.list(id).gateways) {
    if (other.id === id) continue
    const key = accounts.nativeAccount(other.id)
    if (key && accountDigest(key) === hash) return
  }
  return hash
}

const states = new Set([
  'running',
  'ready',
  'connected',
  'ok',
  'starting',
  'connecting',
  'retrying',
  'reconnecting',
  'disconnected',
  'stopped',
  'offline',
  'failed',
  'error',
  'fatal',
  'crashed',
  'startup_failed',
  'disabled',
  'degraded',
  'draining',
  'stopping',
  'restarting',
])
function stateName(value: unknown) {
  const state = string(value).toLowerCase()
  return states.has(state) ? state : 'unknown'
}

// Export the status projection only. Raw errors and platform configs can
// contain credentials, paths, and delivery text and must stay in main.
export function statusReport(raw: unknown, modified?: number) {
  const data = record(raw)
  const channels = data.gateway_platforms ?? data.platforms
  const count = data.active_sessions
  const active = typeof count === 'number' && Number.isSafeInteger(count) && count >= 0 ? count : undefined
  const updated = data.gateway_updated_at ?? data.updated_at
  const stamp = millis(updated) || Date.parse(string(updated))
  const timestamp = Number.isFinite(stamp) ? stamp : modified
  const heartbeatStale =
    typeof data.gateway_heartbeat_stale_s === 'number' && data.gateway_heartbeat_stale_s > 0
  const running = typeof data.gateway_running === 'boolean' ? data.gateway_running : undefined
  const state = stateName(data.gateway_state)
  const status = running === false ? 'stopped' : running && state === 'unknown' ? 'running' : state
  const entries = Object.entries(record(channels))
  const platforms = entries.slice(0, 200).flatMap(([label, item]) => {
    // The unscoped status endpoint may namespace a channel by Bot.
    if (!/^[\p{L}\p{N} ._-]{1,80}(?::[\p{L}\p{N} ._-]{1,80})?$/u.test(label)) return []
    const row = record(item)
    const state = string(row.error_message).trim() ? 'error' : stateName(row.state ?? item)
    return [{ label, state }]
  })
  return {
    status,
    active,
    timestamp,
    heartbeatStale,
    platforms,
    partial:
      status === 'unknown' ||
      (count != null && active === undefined) ||
      (updated != null && !Number.isFinite(stamp)) ||
      !channels ||
      typeof channels !== 'object' ||
      Array.isArray(channels) ||
      entries.length !== platforms.length ||
      platforms.some((p) => p.state === 'unknown'),
  }
}

export async function favoriteStatus(profile: string, home?: string, http?: GatewayHttp) {
  if (http) return statusReport(await http({ profile, path: '/api/status', timeout: 15000 }))
  if (!home) throw Error('Profile unavailable.')
  const file = join(home, 'gateway_state.json')
  const [contents, info] = await Promise.all([readFile(file, 'utf8'), stat(file)])
  return statusReport(JSON.parse(contents), info.mtimeMs)
}

/** The Status section of Gateway maintenance: Hermes's own words, with anything secret masked. */
export function gatewayStatus(raw: unknown) {
  const data = record(raw)
  const report = statusReport(raw)
  const channels = record(data.gateway_platforms ?? data.platforms)
  const text = (value: unknown, limit: number) => maskSecrets(string(value).trim().slice(0, limit))
  return {
    version: text(data.version, 80),
    running: typeof data.gateway_running === 'boolean' ? data.gateway_running : undefined,
    active: report.active,
    platforms: report.platforms.map(({ label, state }) => ({
      id: label,
      state,
      error: text(record(channels[label]).error_message, 400),
    })),
  }
}
