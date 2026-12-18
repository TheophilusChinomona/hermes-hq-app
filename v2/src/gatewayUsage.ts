import { isOpenClaw } from './shared/availability'
import type { HostInfo } from './shared/types'
import { activePlanWindows } from './shared/usageLimits'

// Each engine has its own freshness rules. A missing status method is different
// from a provider returning an empty list, and must not trigger Hermes RPCs.
export function usageSource(host?: HostInfo) {
  if (!isOpenClaw(host)) return 'providers'
  return host?.clawCatalogs?.usage ? 'status' : 'unavailable'
}

export async function gatewayStatus(profile: string) {
  const value = await window.hq.call('clawUsage', { profile })
  const at = Date.now()
  return { ...value, at, groups: activePlanWindows(value.groups, at) }
}
