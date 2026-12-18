// One identity for a bot everywhere (DESIGN §4.10; KIT-07): rows, headers, bylines, Info, pickers and
// the voice sheet read the same name, colour and face. Pure: it takes a roster row, a profile name or a
// session owner and gives the same answer for the same bot. The rules mirror the renderer's own
// (plugins/hermes-bots labels.ts displayName and avatar.tsx botAppearance), so the phone and the
// desktop never disagree about who a bot is.

export interface BotLike {
  name?: string | null
  display_name?: string | null
  title?: string | null
  description?: string | null
  connectionId?: string | null
  remoteSource?: boolean
  connectionLabel?: string | null
  ui_meta?: { 'hermes-bots'?: BotMetaLike } & Record<string, unknown>
}
export interface BotMetaLike { title?: string; color?: string; shape?: string; image?: string | null; custom?: boolean; description?: string }
export interface BotIdentity {
  /** Stable across a roster row, a profile name and a session owner of the same bot. */
  key: string
  /** The profile's own name ("default", "sam"). */
  profile: string
  /** What people read ("Hermes", "Sam"). */
  name: string
  color: string
  /** The renderer's face shape (null: the renderer's default for the name). */
  shape: string | null
  image: string | null
  /** The bot's role line, when it has one. */
  role: string | null
  isDefault: boolean
}

/** The violet the primary profile has always worn (avatar.tsx PRIMARY_AVATAR_COLOR). */
export const PRIMARY_COLOR = '#8b5cf6'

function hash(value: string) {
  let result = 0
  for (let index = 0; index < value.length; index++) result = (result * 31 + value.charCodeAt(index)) >>> 0
  return result
}
/** lib/profile-color.ts: a stable hue per named profile; none for default. */
export function profileHue(name: string): string | null {
  const key = name.trim()
  return !key || key === 'default' ? null : `hsl(${hash(key) % 360} 68% 58%)`
}

const titleCase = (raw: string) => raw.replace(/[-_]+/g, ' ').trim().replace(/\b\w/g, character => character.toUpperCase())

/** A bot's identity from a roster row, a profile name or a session owner, with its stored meta. */
export function botIdentity(bot: BotLike | string | null | undefined, meta?: BotMetaLike | null): BotIdentity {
  const row: BotLike = typeof bot === 'string' ? { name: bot } : bot ?? {}
  const profile = (row.name ?? '').trim() || 'default'
  const own = meta ?? row.ui_meta?.['hermes-bots'] ?? null
  const isDefault = profile.toLowerCase() === 'default'
  const name = own?.title?.trim()
    || (row.remoteSource && isDefault && row.connectionLabel ? row.connectionLabel : '')
    || row.display_name?.trim()
    || (isDefault && !row.title ? 'Hermes' : titleCase(row.title || profile))
  const customized = Boolean(own?.custom)
  const color = isDefault && !customized ? PRIMARY_COLOR : own?.color || profileHue(profile) || PRIMARY_COLOR
  const shape = isDefault && !customized ? 'squircle' : own?.shape || null
  const role = (own?.description || row.description || (row.title && row.title !== name ? row.title : '') || '').trim() || null
  // One gateway per phone: a bot is its profile; a row borrowed from another connection keeps it apart.
  const key = (row.remoteSource && row.connectionId ? `${row.connectionId}::` : '') + profile.toLowerCase()
  return { key, profile, name, color, shape, image: own?.image || null, role, isDefault }
}
