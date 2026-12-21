import type { Preferences } from '../store'

export const patterns = [
  ['plain', 'None'],
  ['tint', 'Accent tint'],
  ['dots', 'Dots'],
  ['grid', 'Grid'],
] as const
export type Place = 'app' | 'chat'
type Background = { photo?: string; dim?: number; blur?: boolean }
export type Wallpapers = {
  app?: Background & { pattern?: string }
  chat?: Background
  follow?: boolean
  cards?: string
}

export function wallpaper(prefs: Pick<Preferences, 'chatStyle' | 'wallpapers'>, place: Place) {
  const { wallpapers: settings, chatStyle } = prefs
  const app = place === 'app'
  const own = settings?.[place]
  const follow = !app && (settings?.follow ?? (!own?.photo && !chatStyle?.background))
  const source = app || follow ? settings?.app : own
  const pattern = app || follow ? settings?.app?.pattern : chatStyle?.background
  const kind = source?.photo ? 'photo' : (patterns.find(([id]) => id === pattern)?.[0] ?? 'plain')
  const dim = Math.min(80, Math.max(0, own?.dim ?? (app ? 45 : 30)))
  return { kind, photo: source?.photo, dim, blur: !!own?.blur, follow }
}

export function clearBackgrounds(all: boolean, settings?: Wallpapers): Wallpapers {
  return all ? {} : { ...settings, chat: undefined, follow: false }
}
