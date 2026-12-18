// HQ's versioned, per-profile face. Both the Mac and native clients use this record.
// Character is a legacy input. Native HQ uses the profile default for that retired theme.
export const HEAD_KEY = 'dispatch-head'
/** 4: a Dots face draws its own eyes, mouth and blush (before, the seed picked one of six faces).
 *  5: a Shapes head draws its mouth and blush (before, it had neither, whatever the fields said).
 *  6: a Shapes head stands on no board unless one is picked again (before, every one sat on a board). */
export const HEAD_VERSION = 6

export const OFFERED_THEMES = ['hq', 'shape', 'matrix', 'robot', 'dots', 'orb', 'pixel', 'glyph'] as const
export const THEMES = [...OFFERED_THEMES, 'persona'] as const
export const OUTLINES = ['round', 'square', 'tall', 'wide', 'pebble', 'cloud', 'arch', 'shield', 'drop', 'leaf', 'hex', 'octagon', 'heart'] as const
type Outline = typeof OUTLINES[number]
export function matrixOutline(value: unknown): Outline {
  switch (value) {
    case 'pill': return 'tall'
    case 'blob': return 'pebble'
    case 'triangle': return 'drop'
    case 'star': return 'octagon'
    default: return OUTLINES.find(v => v === value) ?? 'round'
  }
}
function shapeForm(form: HeadForm): typeof FORMS[number] {
  switch (form) {
    case 'flower': case 'clover': return 'cloud'
    case 'house': case 'ghost': return 'square'
    case 'cat': case 'bear': case 'bunny': return 'round'
    case 'sparkle': case 'sun': case 'crown': return 'star'
    case 'arch': return 'round'
    case 'shield': return 'square'
    case 'tall': case 'wide': return 'pill'
    case 'pebble': case 'mushroom': return 'blob'
    case 'leaf': case 'flame': return 'drop'
    case 'octagon': return 'hex'
    default: return form
  }
}
function hqForm(form: HeadForm): HQForm {
  return HQ_FORMS.find(value => value === form) ?? 'cloud'
}
export function themed(head: Head, theme: HeadTheme): Head {
  if (theme === head.theme) return head
  if (theme === 'hq') return { ...head, theme, tile: 'none', form: hqForm(head.form), accentDot: false }
  const form = theme === 'matrix' ? matrixOutline(head.form) : shapeForm(head.form)
  const tile = theme === 'shape' || theme === 'matrix' ? 'none' : head.tile === 'none' ? 'dark' : head.tile
  const { accentDot: _, ...base } = head
  return { ...base, theme, form, tile }
}
const retired: Partial<Record<HeadColor, HeadColor>> = { butter: 'peach', lime: 'grass', rose: 'pink', caramel: 'cocoa' }
export const offeredColor = (color: HeadColor) => retired[color] ?? color

/** Every robot head the app can draw. The last four are from older builds: still drawn, no longer offered. */
export const SHAPES = ['dome', 'blob', 'puff', 'pebble', 'shield', 'diamond', 'cat', 'ghost', 'cloud', 'heart', 'star', 'drop'] as const
export const OFFERED_SHAPES = SHAPES.slice(0, 8)
export const FACES = ['visor', 'pill', 'dots', 'surprised', 'happy', 'content', 'wink', 'sleepy', 'bars', 'side', 'angry', 'worried', 'heart', 'sparkle', 'dizzy', 'scanner'] as const
/** The eyes a drawn character can have (the rest are a robot's). */
export const PERSONA_FACES = ['visor', 'surprised', 'happy', 'content', 'wink', 'sleepy', 'side', 'angry', 'worried', 'heart', 'sparkle'] as const
export const VISORS = ['band', 'goggles', 'screen', 'none'] as const
export const SHELLS = ['ink', 'color', 'duo', 'chrome'] as const
/** Every colour a head can be. Every theme offers the first eleven; the rest are a Shapes head's own, deeper and
 *  muted colours that a flat shape wears well but a robot's gem eyes or a lamp matrix would lose on a dark board. */
export const COLORS = ['ink', 'mint', 'teal', 'sky', 'lilac', 'pink', 'coral', 'peach', 'butter', 'lime', 'paper',
  'red', 'grass', 'forest', 'cobalt', 'denim', 'grape', 'plum', 'magenta', 'rose', 'wine', 'caramel', 'cocoa', 'slate'] as const
export const THEME_COLORS = COLORS.slice(0, 11)
/** A Shapes head's colours as its editor lays them out, six to a row: brights round the wheel, then pinks and
 *  deeps, then browns and greys. */
export const SHAPE_COLORS: readonly HeadColor[] = ['red', 'coral', 'peach', 'butter', 'lime', 'grass', 'mint', 'teal', 'sky', 'cobalt', 'lilac', 'grape',
  'rose', 'pink', 'magenta', 'plum', 'denim', 'forest', 'wine', 'cocoa', 'caramel', 'ink', 'slate', 'paper']
/** The six More icon colors and adaptive Ink, in the same order as the native picker. */
export const HQ_COLORS: readonly HeadColor[] = ['lilac', 'sky', 'teal', 'grass', 'peach', 'pink', 'ink']
/** Colours too deep for the dark eyes a Shapes head usually has: it gets light ones, as a black shape does. */
export const DEEP_COLORS: readonly HeadColor[] = ['forest', 'cobalt', 'denim', 'grape', 'plum', 'wine', 'cocoa', 'slate']
export const ANTENNAS = ['none', 'bulb', 'twin', 'bolt', 'ring'] as const
export const EARS = ['none', 'headset', 'bolts', 'fins'] as const
export const MOUTHS = ['none', 'smile', 'open', 'cat', 'grille'] as const
export const HAIRS = ['bob', 'long', 'twin', 'pixie', 'buns', 'pony'] as const
export const PATTERNS = ['face', 'grid', 'bloom', 'ring', 'spark', 'wave'] as const
/** Shapes can have a backdrop. HQ and Matrix always stand alone. */
export const TILES = ['dark', 'light', 'color', 'none'] as const
/** A Shapes head's body, and its eyes. */
export const FORMS = ['round', 'blob', 'square', 'pill', 'triangle', 'hex', 'cloud', 'drop', 'star', 'heart'] as const
// Keep name-based defaults stable as the picker and Shuffle gain new forms.
const DEFAULT_HQ_FORMS = ['cloud', 'pill', 'round', 'square', 'hex', 'drop', 'flower', 'sparkle', 'clover', 'heart', 'sun', 'triangle', 'house'] as const
export const HQ_FORMS = [...DEFAULT_HQ_FORMS, 'cat', 'bear', 'bunny', 'ghost', 'crown', 'flame', 'leaf', 'mushroom', 'blob', 'star'] as const
export type HQForm = typeof HQ_FORMS[number]
export const LOOKS = ['slits', 'dots', 'ovals', 'googly', 'happy', 'sleepy', 'stars', 'hearts'] as const
/** What a Shapes head wears: glasses, and something on top. */
export const SPECS = ['none', 'shades', 'aviators', 'round', 'monocle'] as const
export const HATS = ['none', 'crown', 'halo', 'sprout', 'party', 'bow', 'beanie'] as const

export type HeadTheme = typeof THEMES[number]
export type HeadShape = typeof SHAPES[number]
export type HeadFace = typeof FACES[number]
export type HeadVisor = typeof VISORS[number]
export type HeadShell = typeof SHELLS[number]
export type HeadColor = typeof COLORS[number]
export type HeadAntenna = typeof ANTENNAS[number]
export type HeadEars = typeof EARS[number]
export type HeadMouth = typeof MOUTHS[number]
export type HeadHair = typeof HAIRS[number]
export type HeadPattern = typeof PATTERNS[number]
export type HeadTile = typeof TILES[number]
export type HeadForm = typeof FORMS[number] | Outline | HQForm
export type HeadLook = typeof LOOKS[number]
export type HeadSpecs = typeof SPECS[number]
export type HeadHat = typeof HATS[number]

export interface Head {
  v: typeof HEAD_VERSION
  theme: HeadTheme
  color: HeadColor
  /** Keeps a generated picture (a creature, an orb's light, a soft shape's wobble) the same on every device. */
  seed: number
  // Robot (a character shares face, shell, ears, mouth and blush)
  shape: HeadShape
  face: HeadFace
  visor: HeadVisor
  shell: HeadShell
  antenna: HeadAntenna
  ears: HeadEars
  mouth: HeadMouth
  blush: boolean
  // Character
  hair: HeadHair
  // Dots, Orb, Pixel and Emoji
  pattern: HeadPattern
  tile: HeadTile
  eyes: boolean
  /** One emoji, or one or two letters. */
  glyph: string
  // Shapes (with the robot's mouth and blush)
  form: HeadForm
  /** HQ only. Omit on other themes so existing records round-trip unchanged. */
  accentDot?: boolean
  look: HeadLook
  specs: HeadSpecs
  hat: HeadHat
}


/** The original robot. Its fields remain the basis of saved face records. */
export const ICON_HEAD: Head = {
  v: HEAD_VERSION, theme: 'robot', color: 'ink', seed: 1, shape: 'dome', face: 'visor', visor: 'band', shell: 'ink', antenna: 'bulb',
  ears: 'headset', mouth: 'none', blush: false, hair: 'bob', pattern: 'face', tile: 'dark', eyes: true, glyph: '✨', form: 'round', look: 'slits', specs: 'none', hat: 'none',
}

const PICTOGRAPH = /[\p{Extended_Pictographic}\p{Regional_Indicator}]/u
export const isEmoji = (text: string) => PICTOGRAPH.test(text)
/** One emoji, or up to two letters: all an Emoji picture ever draws, whatever was typed or stored. */
export function cleanGlyph(text: unknown): string {
  if (typeof text !== 'string') return ICON_HEAD.glyph
  const parts = [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text.trim().slice(0, 64))].map(part => part.segment)
  const emoji = parts.find(isEmoji)
  if (emoji) return emoji
  return parts.filter(part => /^[\p{L}\p{N}]$/u.test(part)).slice(0, 2).join('') || ICON_HEAD.glyph
}

const pick = <T extends string>(list: readonly T[], value: unknown, fallback: T): T =>
  typeof value === 'string' && (list as readonly string[]).includes(value) ? value as T : fallback
/** The six faces an older build's Dots face picked from its seed, as eyes and mouth: it keeps the same face. */
const SEED_FACES: [HeadFace, HeadMouth][] = [['pill', 'smile'], ['happy', 'smile'], ['surprised', 'open'], ['wink', 'smile'], ['sleepy', 'grille'], ['pill', 'cat']]

/** A stored head from the gateway, or null when there is none. The gateway hands back whatever any client
 *  wrote, so every field is checked against the vocabulary and anything unknown falls back. Only these
 *  enumerated values, a clamped integer and a cleaned glyph ever reach the SVG. Heads saved by older builds
 *  (a shape, a face, a headset switch) read as robots. */
export function parseHead(raw: unknown): Head | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const value = raw as Record<string, unknown>
  const known = (list: readonly string[], field: unknown) => typeof field === 'string' && list.includes(field)
  if (!known(THEMES, value.theme) && !known(SHAPES, value.shape) && !known(FACES, value.face)) return null
  const seed = Number.isInteger(value.seed) ? Math.min(Math.max(Number(value.seed), 1), 2 ** 31 - 1) : 1
  const version = typeof value.v === 'number' ? value.v : 0
  const head: Head = {
    v: HEAD_VERSION,
    theme: pick(THEMES, value.theme, 'robot'),
    color: pick(COLORS, value.color, 'mint'),
    seed,
    shape: pick(SHAPES, value.shape, 'blob'),
    face: pick(FACES, value.face, 'pill'),
    visor: pick(VISORS, value.visor, 'band'),
    shell: pick(SHELLS, value.shell, 'ink'),
    antenna: pick(ANTENNAS, value.antenna, 'none'),
    ears: pick(EARS, value.ears, value.headset === true ? 'headset' : 'none'),
    mouth: pick(MOUTHS, value.mouth, 'none'),
    blush: value.blush === true,
    hair: pick(HAIRS, value.hair, 'bob'),
    pattern: pick(PATTERNS, value.pattern, 'face'),
    tile: value.theme === 'hq' ? 'none' : pick(TILES, value.tile, 'dark'),
    eyes: value.eyes !== false,
    glyph: cleanGlyph(value.glyph),
    form: value.theme === 'matrix' ? matrixOutline(value.form)
      : value.theme === 'hq' ? pick(HQ_FORMS, value.form, 'cloud') : pick(FORMS, value.form, 'round'),
    ...(value.theme === 'hq' && { accentDot: value.accentDot === true }),
    look: pick(LOOKS, value.look, 'slits'),
    specs: pick(SPECS, value.specs, 'none'),
    hat: pick(HATS, value.hat, 'none'),
  }
  if (head.theme === 'dots' && head.pattern === 'face' && !(version >= 4)) {
    const random = seededRandom(seed); random()
    ;[head.face, head.mouth] = SEED_FACES[Math.floor(random() * SEED_FACES.length)]
  }
  // A Shapes head saved before version 5 showed no mouth or blush, whatever its fields held.
  if (head.theme === 'shape' && !(version >= 5)) { head.mouth = 'none'; head.blush = false }
  // A Shapes head saved before version 6 loses its board: the shape fills the picture.
  if (head.theme === 'shape' && !(version >= 6)) head.tile = 'none'
  return head
}
/** What is written to the gateway. `headset` is for builds from before Ears, which read only that. */
// Never spread the original profile or untrusted IPC payload into a write.
export function storedHead(head: Head): Record<string, unknown> {
  const safe = parseHead(head)
  if (!safe) throw Error('Choose a valid Bot face.')
  const next = safe.theme === 'persona' ? themed(safe, 'shape') : safe
  next.hat = 'none'
  if (next.theme === 'matrix') {
    next.specs = 'none'
    next.antenna = 'none'
    next.ears = 'none'
  }
  return { ...next, headset: next.ears === 'headset' }
}

/** One string per distinct picture: what a drawing is cached on, so a roster refresh that brings the same
 *  head back as a new object doesn't redraw it (and restart its blink). Fields a theme doesn't draw are left
 *  out, so two heads that look the same share one drawing. */
export function headKey(head: Head): string {
  switch (head.theme) {
    case 'robot': {
      const soft = head.shape === 'blob' || head.shape === 'cloud' ? head.seed : 0
      return `robot|${head.shape}|${head.face}|${head.visor}|${head.shell}|${head.color}|${head.antenna}|${head.ears}|${head.mouth}|${+head.blush}|${soft}`
    }
    case 'persona': return `persona|${head.hair}|${head.face}|${head.shell}|${head.color}|${head.ears}|${head.mouth}|${+head.blush}|${head.tile}`
    case 'dots': return `dots|${head.pattern}|${head.color}|${head.tile}`
    case 'hq': return `hq|${head.form}|${head.color}|${head.accentDot ? 1 : 0}`
    case 'orb': return `orb|${head.color}|${head.tile}|${+head.eyes}|${head.seed}`
    case 'pixel': return `pixel|${head.color}|${head.tile}|${head.seed}`
    case 'glyph': return `glyph|${head.glyph}|${head.color}|${head.tile}`
    case 'matrix': return `matrix|${head.form}|${head.look}|${head.mouth}|${+head.blush}|${head.color}|${head.seed & 128 ? 1 : -1}`
    case 'shape': return `shape|${head.form}|${head.look}|${head.specs}|${head.hat}|${head.mouth}|${+head.blush}|${head.color}|${head.tile}|${head.form === 'blob' ? head.seed : 0}`
  }
}
export const sameHead = (a: Head, b: Head) => (Object.keys(a) as (keyof Head)[]).every(key => a[key] === b[key])

// ---- a head picked from a name ------------------------------------------------------------------------
export function nameHash(text: string) {
  let hash = 2166136261
  for (const character of text) { hash ^= character.codePointAt(0)!; hash = Math.imul(hash, 16777619) }
  return hash >>> 0
}
export function seededRandom(seed: number) {
  let state = seed | 0
  return () => {
    state = state + 0x6D2B79F5 | 0
    let t = Math.imul(state ^ state >>> 15, 1 | state)
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t
    return ((t ^ t >>> 14) >>> 0) / 4294967296
  }
}
function weighted<T extends string>(random: () => number, list: readonly (readonly [T, number])[]): T {
  let left = random() * list.reduce((sum, [, weight]) => sum + weight, 0)
  for (const [value, weight] of list) if ((left -= weight) < 0) return value
  return list[0][0]
}
const any = <T>(random: () => number, list: readonly T[]): T => list[Math.floor(random() * list.length)]
const GLYPHS = ['✨', '🦊', '🧠', '🛰️', '🌵', '🐙', '⚡️', '🍋', '🪐', '🔧', '📚', '🎧', '🦉', '🧪', '🚀', '🎨', '🧭', '🫧']

/** A fresh head in a theme, from a random source: the editor's Shuffle and its ideas. */
export function rollHead(random: () => number, theme: HeadTheme = 'hq'): Head {
  const persona = theme === 'persona'
  const silhouette = theme === 'shape' || theme === 'hq'
  const head: Head = {
    v: HEAD_VERSION, theme, color: any(random, theme === 'hq' ? HQ_COLORS : silhouette ? SHAPE_COLORS : THEME_COLORS), seed: 1 + Math.floor(random() * 1e6),
    shape: any(random, OFFERED_SHAPES),
    face: persona
      ? weighted(random, [['visor', 5], ['happy', 2], ['content', 1.5], ['wink', 1.5], ['surprised', 1], ['side', 1], ['sleepy', .8], ['sparkle', .8], ['angry', .6], ['worried', .6], ['heart', .5]])
      : weighted(random, [['visor', 3], ['pill', 3], ['dots', 2], ['happy', 2], ['content', 1.5], ['bars', 1.2], ['side', 1], ['wink', 1], ['angry', .8], ['worried', .8], ['surprised', 1], ['sleepy', .8], ['sparkle', .7], ['heart', .5], ['dizzy', .4], ['scanner', .8]]),
    visor: weighted(random, [['band', 5], ['goggles', 2], ['screen', 2], ['none', 1]]),
    shell: persona ? weighted(random, [['ink', 4], ['color', 4], ['chrome', 1.5], ['duo', 2]]) : weighted(random, [['ink', 5], ['color', 2], ['duo', 1.5], ['chrome', 1]]),
    antenna: weighted(random, [['bulb', 4], ['none', 2.5], ['twin', 1.5], ['bolt', 1], ['ring', 1]]),
    ears: weighted(random, [['none', 4], ['headset', 3], ['bolts', 1.5], ['fins', 1.5]]),
    mouth: persona ? weighted(random, [['smile', 4], ['none', 2], ['cat', 1.5], ['open', 1]]) : weighted(random, [['none', 7], ['smile', 1.5], ['grille', 1], ['open', .5], ['cat', .5]]),
    blush: random() < (persona ? .5 : .15),
    hair: any(random, HAIRS),
    pattern: any(random, PATTERNS), tile: weighted(random, [['dark', 3], ['light', 2], ['color', 2]]), eyes: random() < .5, glyph: any(random, GLYPHS),
    form: any<HeadForm>(random, theme === 'hq' ? HQ_FORMS : FORMS), look: weighted(random, [['slits', 6], ['dots', 2], ['ovals', 2]]), specs: 'none', hat: 'none',
  }
  // Consume the same seeded choices as the native editor, including retired accessories.
  if (silhouette) {
    head.tile = weighted(random, [['none', 8], ['dark', 1.5], ['color', 1], ['light', .5]])
    head.look = weighted(random, [['slits', 5], ['dots', 1.5], ['ovals', 1.5], ['googly', 1.5], ['happy', 1], ['sleepy', .7], ['stars', .6], ['hearts', .6]])
    head.specs = weighted(random, [['none', 6], ['shades', 1.5], ['aviators', .7], ['round', .9], ['monocle', .5]])
    random() // retired hat
    head.mouth = weighted(random, [['none', 5], ['smile', 2.5], ['open', .7], ['cat', .7], ['grille', .5]])
    head.blush = random() < .25
    if (theme === 'hq') {
      head.tile = 'none'
      head.accentDot = false
    }
  }
  // Preserve the original seeded Dots sequence, including older mouth and blush fields.
  if (theme === 'dots') {
    if (random() < .45) head.pattern = 'face'
    head.mouth = weighted(random, [['smile', 4], ['none', 2], ['cat', 1], ['open', 1], ['grille', 1]]); head.blush = random() < .2
  }
  if (theme === 'matrix') {
    head.color = any(random, SHAPE_COLORS.filter(c => c !== 'slate' && c !== 'paper'))
    head.tile = 'none'
    head.form = any(random, OUTLINES)
    head.look = weighted(random, [['slits', 5], ['ovals', 2], ['dots', 2], ['happy', 1], ['googly', 1], ['sleepy', .7], ['stars', .6], ['hearts', .6]])
    head.antenna = head.ears = 'none'
    random() // retired mouth
    head.mouth = 'none'
    head.blush = random() < .15
  }
  head.color = offeredColor(head.color)
  return head
}

/** Only for profiles without a saved design. Match the native defaults, including the app icon for Hermes. */
export function defaultHead(profile: string, isMain?: boolean): Head {
  const key = profile.trim().toLowerCase() || 'default'
  const hash = nameHash(key) || 1, random = seededRandom(hash)
  return {
    ...ICON_HEAD,
    theme: 'hq',
    color: key === 'default' ? 'lilac' : HQ_COLORS[hash % HQ_COLORS.length],
    seed: hash % (2 ** 31 - 1) || 1,
    form: key === 'default' ? 'cloud' : any(random, DEFAULT_HQ_FORMS),
    accentDot: isMain ?? (key === 'default'),
    look: 'slits', specs: 'none', hat: 'none', mouth: 'none', blush: false, tile: 'none',
  }
}
