const ownAddOns = new Set(['hermes-hq-push', 'hermes-hq-browser', 'dispatch-push', 'dispatch-browser'])
export const countsForPluginBadge = (name: string) => !ownAddOns.has(name)

// Minimums shared with PushPolicy and BrowserAddOn in the assembled native client.
export function addOnTarget(name: string, version: string, primary: boolean) {
  if (!ownAddOns.has(name) || !/^\d+\.\d+\.\d+$/.test(version)) return
  const target = name.endsWith('-browser') ? '3.13.2' : primary ? '0.9.94' : '0.9.93'
  const installed = version.split('.').map(Number)
  for (const [i, component] of target.split('.').entries()) {
    if (installed[i] < Number(component)) return target
    if (installed[i] > Number(component)) return
  }
}

/** Repository installs only: leave it switched off, reinstall over a copy, or keep one exact commit. */
export type InstallOptions = { enable?: boolean; force?: boolean; ref?: string }
export const commitPin = (value: string) => value === '' || /^[0-9a-f]{40}$/i.test(value)
export type PluginPreview = {
  action: 'inspect'
  source: string
  profile: string
  catalog?: boolean
  options?: InstallOptions
}
export type PluginManagement =
  | PluginPreview
  | { profile: string; action: 'check' | 'updates' | 'summary' | 'prepare-updates' }
  | { profile: string; action: 'prepare'; key: string; change: 'remove' | 'update' }
  | { profile: string; action: 'confirm'; token: string }
  | { profile: string; action: 'cancel'; token: string }
  | { profile: string; action: 'automatic'; enabled: boolean; before: boolean }
export type UpdateItem = {
  key: string
  name: string
  version: string
  available: string
  source: string
  removable: boolean
  held?: string
  updatable?: boolean
  needsComputer?: boolean
  requiredVersion?: string
}
export type PluginReport = {
  title: string
  description: string
  lines: string[]
  outcome: 'review' | 'done' | 'blocked' | 'updates'
  token?: string
  /** Label for confirming a change Hermes first refused. */
  confirm?: string
  restart?: boolean
  plugins?: UpdateItem[]
  automatic?: boolean
  hours?: number
  partial?: boolean
  computer?: string[]
}
export function pluginOrigin(source: unknown, catalog = false) {
  if (typeof source !== 'string' || source.length > 512) return
  const input = source.trim()
  if (catalog) return /^[a-zA-Z0-9][\w.-]{0,127}$/.test(input) ? input : undefined
  const path = input.replace(/^https:\/\/github\.com\//i, '').replace(/\/$/, '')
  if (
    path.length === 0 ||
    /[?#\\:@%\s]/.test(path) ||
    path.split('/').some((p) => !/^[a-z0-9_][\w.-]{0,120}$/i.test(p) || p === '..')
  )
    return
  if (path.split('/').length < 2) return
  return path
}
