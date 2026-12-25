import type { Preferences } from '../store'
import { isBackdrop, isColor, type Backdrop } from './backdrops'

export const patterns = [
  ['plain', 'None'],
  ['tint', 'Accent tint'],
  ['dots', 'Dots'],
  ['grid', 'Grid'],
] as const
export type Place = 'app' | 'chat'
/** One of `photo`, `preset` and `color` at a time. Without them the place shows its pattern. */
type Background = { photo?: string; preset?: string; color?: string; dim?: number; blur?: boolean }
export type Wallpapers = {
  app?: Background & { pattern?: string }
  chat?: Background
  follow?: boolean
  cards?: string
  /** Faint contour lines behind chats in OpenClaw's desktop look. On until turned off. */
  lookLines?: boolean
}
const pictured = (own?: Background) => !!own && (!!own.photo || isBackdrop(own.preset) || isColor(own.color))

/** `lines`: OpenClaw's desktop look, which offers its contour lines behind chats. */
export function wallpaper(prefs: Pick<Preferences, 'chatStyle' | 'wallpapers'>, place: Place, lines = false) {
  const { wallpapers: settings, chatStyle } = prefs
  const app = place === 'app'
  const own = settings?.[place]
  const chosen = pictured(own) || (!app && !!chatStyle?.background)
  const follow = !app && (settings?.follow ?? !chosen)
  // Someone who already picked a chat background keeps it.
  if (lines && !app && (settings?.lookLines ?? (!chosen && !settings?.follow)))
    return { kind: 'lines' as const, photo: undefined, dim: 0, blur: false, follow: false }
  const source = app || follow ? settings?.app : own
  const pattern = app || follow ? settings?.app?.pattern : chatStyle?.background
  const preset: Backdrop | undefined =
    !source?.photo && isBackdrop(source?.preset) ? source.preset : undefined
  const color = !source?.photo && !preset && isColor(source?.color) ? source.color : undefined
  const kind = source?.photo
    ? 'photo'
    : preset
      ? 'preset'
      : color
        ? 'color'
        : (patterns.find(([id]) => id === pattern)?.[0] ?? 'plain')
  const dim = Math.min(80, Math.max(0, own?.dim ?? (app ? 45 : 30)))
  return {
    kind,
    photo: source?.photo,
    dim,
    blur: !!own?.blur,
    follow,
    ...(preset && { preset }),
    ...(color && { color }),
  }
}

export function clearBackgrounds(all: boolean, settings?: Wallpapers): Wallpapers {
  return all ? {} : { ...settings, chat: undefined, follow: false, lookLines: undefined }
}
