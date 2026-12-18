import type { SessionStats } from '../../vendor/hermes/gateway-contract.generated'
import { millis, record, string } from './identity'

const buckets = [
  ['requests_min', 'Requests/min', 60],
  ['requests_hour', 'Requests/hour', 3600],
  ['tokens_min', 'Tokens/min', 60],
  ['tokens_hour', 'Tokens/hour', 3600],
] as const

export function rateWindows(stats: Pick<SessionStats, 'provider' | 'rate_limit'> | undefined, now: number) {
  const state = stats?.rate_limit
  if (!state || !Number.isFinite(now)) return
  const provider = (string(state.provider).trim() || string(stats.provider).trim()).toLowerCase()
  // Only a provider slug may reach the sidebar, even for custom routes.
  if (
    !/^(?:custom:)?[a-z0-9][a-z0-9_-]{0,79}$/.test(provider) ||
    /\b(?:sk-|api[_-]?key|ghp_|aiza)/.test(provider)
  )
    return

  const windows = buckets.flatMap(([key, label, seconds]) => {
    const bucket = record(state[key])
    const { limit, remaining } = bucket
    // Hermes also emits zero for an absent remaining header. Only a separate
    // explicit cooldown or usage window can reliably indicate exhaustion.
    if (
      typeof limit !== 'number' ||
      !Number.isSafeInteger(limit) ||
      typeof remaining !== 'number' ||
      !Number.isSafeInteger(remaining) ||
      limit <= 0 ||
      remaining < 0 ||
      remaining > limit
    )
      return []

    const captured = millis(bucket.captured_at ?? state.captured_at)
    if (captured <= 0 || captured > now) return []
    const reset = bucket.reset_seconds ?? 0
    if (typeof reset !== 'number' || !Number.isFinite(reset) || reset < 0 || reset > 86400) return []
    // A missing reset bounds freshness but doesn't establish a reset time.
    const resetsAt = reset > 0 ? captured + reset * 1000 : undefined
    const expiresAt = resetsAt ?? captured + seconds * 1000
    if (expiresAt <= now) return []
    const left = remaining > 0 ? (remaining / limit) * 100 : undefined
    return [{ label, left, remaining, limit, resetsAt, expiresAt }]
  })
  if (windows.length) return { provider, windows }
}
