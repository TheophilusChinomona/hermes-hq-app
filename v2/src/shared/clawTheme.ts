import { themesFor } from './macTheme'

export type ThemeMode = 'light' | 'dark' | 'system'
export type GatewayTheme = { id: string; skin?: string; mode?: ThemeMode; writable: boolean }
export type ThemeRequest = { profile: string; save?: { skin: string; mode: ThemeMode } }
export const modeOf = (mode: unknown) =>
  mode === 'light' || mode === 'dark' || mode === 'system' ? mode : undefined

export function gatewaySkin(id: string) {
  const key = id.toLowerCase()
  return themesFor(true).find(t => t.engine === 'openClaw' &&
    (t.id === 'oc-' + key || t.id === key || t.label.toLowerCase() === key))?.id
}

export function affectsTheme(keys: unknown) {
  return !Array.isArray(keys) || keys.some(k => typeof k === 'string' &&
    (k === 'ui.theme' || k === 'ui.themeMode' || k.startsWith('ui.themeDefinition.')))
}
