import type { AdvancedPreferences } from './sync'
export const folderKey = (purpose: 'project' | 'files', profile: string) =>
  (purpose === 'project' ? 'hqn.defaultProjectFolder.' : 'pages.filesRoot.') +
  '{account}.' +
  (profile || 'default')

// A path is a hint only. Native picker and gateway access checks own grants.
export function folderHint(value: unknown) {
  if (typeof value !== 'string' || value.length > 4096 || /[\u0000-\u001f]/.test(value)) return ''
  const path = value.trim()
  return /^(?:\/(?!\/)|[a-z]:[\\/])/i.test(path) && !path.split(/[\\/]/).includes('..') ? path : ''
}
export function rememberFolder(appearance: AdvancedPreferences, key: string, path: string) {
  const next = { ...appearance }
  const hint = folderHint(path)
  if (hint) next[key] = hint
  else delete next[key]
  return next
}
export function nestedPath(root: string, relative: string) {
  if (!relative) return root
  const separator = /^[a-z]:[\\/]/i.test(root) ? '\\' : '/'
  return root.replace(/[\\/]$/, '') + separator + relative.split('/').join(separator)
}
