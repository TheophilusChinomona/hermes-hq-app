export type PluginPreview = { action: 'inspect'; source: string; profile: string; catalog?: boolean }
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
}
export type PluginReport = {
  title: string
  description: string
  lines: string[]
  outcome: 'review' | 'done' | 'blocked' | 'updates'
  token?: string
  restart?: boolean
  plugins?: UpdateItem[]
  automatic?: boolean
  hours?: number
  partial?: boolean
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
