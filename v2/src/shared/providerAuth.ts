import type { ProviderAuthChangedPayload } from '../../vendor/hermes/gateway-contract.generated'
import { record, string } from './identity'
import { maskSecrets } from './maskSecrets'

/** What Hermes last learned about one watched sign-in. `cli_command` and the raw
 * failure detail stay out: both can name local files. */
export type ProviderAuth = Pick<ProviderAuthChangedPayload, 'provider' | 'status' | 'checked_at'> & {
  name: string
  reason: string
}
export type ProviderAuthState = {
  entries: Record<string, ProviderAuth>
  /** Also remembers removed sign-ins, so an older reading cannot bring one back. */
  checked: Record<string, number>
}
export const emptyProviderAuth: ProviderAuthState = { entries: {}, checked: {} }

export function providerAuth(value: unknown): ProviderAuth | undefined {
  const row = record(value)
  const provider = string(row.provider)
  const { status, checked_at } = row
  if (!/^[a-z0-9][a-z0-9_-]{0,99}$/.test(provider) || typeof checked_at !== 'number' || !Number.isFinite(checked_at)) return
  if (status !== 'healthy' && status !== 'stale' && status !== 'absent') return
  return {
    provider,
    status,
    checked_at,
    name: maskSecrets(string(row.provider_label)).trim().slice(0, 80) || provider,
    reason: string(row.reason).slice(0, 60),
  }
}

/** Hermes reports a provider it could not reach as stale too. That says nothing about the sign-in. */
export const authExpired = (auth?: ProviderAuth) =>
  auth?.status === 'stale' && auth.reason !== 'probe_unreachable'
export const authUnchecked = (auth?: ProviderAuth) =>
  auth?.status === 'stale' && auth.reason === 'probe_unreachable'

export function applyProviderAuth(state: ProviderAuthState, value: unknown) {
  const auth = providerAuth(value)
  if (!auth || auth.checked_at < (state.checked[auth.provider] ?? 0)) return { state, expired: undefined, recovered: undefined }
  const before = state.entries[auth.provider]
  const checked = { ...state.checked, [auth.provider]: auth.checked_at }
  const entries = { ...state.entries, [auth.provider]: auth }
  if (auth.status === 'absent') delete entries[auth.provider]
  return {
    state: { entries, checked },
    // An outage between the two readings must not hide the change.
    expired: authExpired(auth) && before && !authExpired(before) ? auth : undefined,
    recovered: auth.status === 'healthy' && before?.status === 'stale' ? auth : undefined,
  }
}

/** Merge a full reading. `since` is what was known when the request left, so an
 * event that arrived meanwhile keeps its newer answer. */
export function hydrateProviderAuth(state: ProviderAuthState, rows: unknown, since: ProviderAuthState['checked']) {
  if (!Array.isArray(rows)) return state
  let next = state
  const listed = new Set<string>()
  for (const row of rows) {
    const auth = providerAuth(row)
    if (!auth) continue
    listed.add(auth.provider)
    next = applyProviderAuth(next, row).state
  }
  const entries = Object.fromEntries(Object.entries(next.entries).filter(([id]) =>
    listed.has(id) || (next.checked[id] ?? 0) > (since[id] ?? 0)))
  return { ...next, entries }
}
