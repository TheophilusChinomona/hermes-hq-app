import palettes from './macPalettes.json' with { type: 'json' }
import type { AdvancedPreferences } from './sync'

// Share the palette objects and keep each service’s saved choice independent.
const shared = palettes.filter((row) => row.engine === 'hermes')
const openClaw = shared.concat(
  palettes.filter((row) => row.engine === 'openClaw').map((row) => ({ ...row, primary: false })),
)
export const themesFor = (claw: boolean) => (claw ? openClaw : shared)
export const themeKey = (claw: boolean) => (claw ? 'hqn.theme.openClawSkin' : 'hqn.theme.skin')
export const colorKey = (profile?: string) =>
  profile ? 'hqn.botMessageColour.{account}.' + profile : 'hqn.theme.messageColour'
export const desktopKey = 'hqn.theme.desktopLook'
export function selectedTheme(values: AdvancedPreferences, claw: boolean) {
  const id = values[themeKey(claw)]
  const options = themesFor(claw)
  return (
    (claw && id === 'ios' && values[desktopKey] === true
      ? undefined
      : options.find((row) => row.id === id)) ??
    (values[desktopKey] === true ? options.find((row) => row.primary) : undefined)
  )
}
export function chooseTheme(values: AdvancedPreferences, claw: boolean, id: string) {
  const next = { ...values }
  if (!themesFor(claw).some((row) => row.id === id)) return values
  next[themeKey(claw)] = id
  if (!claw) {
    next['hqn.theme.chosen'] = 'picked'
    delete next['hqn.theme.skinBeforeLook']
  }
  if (id === 'ios') delete next[desktopKey]
  return next
}
export function toggleDesktop(values: AdvancedPreferences, on: boolean, claw: boolean) {
  const next = { ...values }
  const skin = themeKey(claw)
  const prior = 'hqn.theme.skinBeforeLook'
  if (on) {
    next[desktopKey] = true
    // Apple System has no desktop variant. Leave the saved OpenClaw pick
    // intact so switching back restores it without touching Hermes history.
    if (!claw && next[skin] === 'ios') {
      next[prior] = 'ios'
      next[skin] = 'nous'
    }
  } else {
    delete next[desktopKey]
    if (!claw && next[skin] === 'nous' && next[prior] === 'ios') next[skin] = 'ios'
    if (!claw) delete next[prior]
  }
  return next
}
export function resetTheme(values: AdvancedPreferences, claw: boolean, all = false) {
  const next = { ...values }
  for (const name of [
    'bubbleStyle',
    'bubbleCorners',
    'glassBubbles',
    'messageColour',
    'plainReplies',
    'highContrast',
    'desktopCorners',
    'desktopComposer',
  ])
    delete next['hqn.theme.' + name]
  if (all) {
    for (const key of [
      themeKey(claw),
      desktopKey,
      'hqn.theme.desktopRadius',
      ...(!claw ? ['hqn.theme.skinBeforeLook'] : []),
      'hqn.theme.topEdge',
      'hqn.chatsUnderBots',
      'hq.bots.chatsUnder.style',
      'hqn.workingRing',
      'hqn.usageBars',
      'hqn.thinkingDrive',
    ])
      delete next[key]
    if (!claw) delete next['hqn.theme.chosen']
  }
  return next
}
export function radius(value: unknown, max: number) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= max
    ? value
    : undefined
}
export type ThemeColors = (typeof palettes)[number]['native']['dark']
const rgb = (value: string) => [1, 3, 5].map((start) => parseInt(value.slice(start, start + 2), 16))
const hex = (color: number[]) => '#' + color.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')
export function brightness(value: string) {
  return rgb(value).reduce((sum, component, i) => {
    const v = component / 255
    return sum + [0.2126, 0.7152, 0.0722][i] * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
  }, 0)
}
export function ratio(a: string, b: string) {
  const l = brightness(a),
    r = brightness(b)
  return (Math.max(l, r) + 0.05) / (Math.min(l, r) + 0.05)
}
function mix(first: string, second: string, amount: number) {
  const b = rgb(second)
  return hex(rgb(first).map((channel, i) => channel + (b[i] - channel) * amount))
}
export function readableColor(ink: string, target: string, surfaces: string[], minimum = 4.5) {
  for (let i = 0; i <= 100; i++) {
    const candidate = i ? mix(ink, target, i / 100) : ink
    if (surfaces.every((bg) => ratio(candidate, bg) >= minimum)) return candidate
  }
  return target
}
export function roles(c: ThemeColors, contrast: boolean) {
  const surfaces = [c.page, c.sidebar, c.surface, c.pop, c.bubble]
  const adjust = (v: string) => readableColor(v, c.text, surfaces)
  const muted = adjust(contrast ? mix(c.text, c.page, 0.1) : c.muted)
  return {
    '--pane': c.page,
    '--surface': c.surface,
    '--rail': c.sidebar,
    '--bot-list': c.sidebar,
    '--pop': c.pop,
    '--text': c.text,
    '--primary': c.text,
    '--inverse': c.page,
    '--muted': muted,
    '--quiet': muted,
    '--hint': muted,
    '--positive': adjust(c.positive),
    '--danger': adjust(c.danger),
    '--blue': adjust(c.accent),
    '--bubble': c.bubble,
    '--answer-fill': c.bubble,
    '--answer-edge': 'none',
  }
}
export const messagePresets = {
  blue: ['#126fd4', '#116dd2'],
  indigo: ['#5856d6', '#625bbf'],
  purple: ['#9a45d6', '#8a49b8'],
  pink: ['#ce3f71', '#af3a62'],
  red: ['#d9342b', '#b5392d'],
  orange: ['#bf5509', '#a54b0a'],
  green: ['#1d883c', '#257538'],
  teal: ['#0d8282', '#1e7272'],
  graphite: ['#363636', '#434343'],
}
export function validColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)
}
function resolveMessageColor(value: unknown, dark: boolean) {
  if (validColor(value)) return value
  if (typeof value === 'string' && Object.hasOwn(messagePresets, value))
    return messagePresets[value as keyof typeof messagePresets][dark ? 1 : 0]
}
export function messageColors(
  values: AdvancedPreferences,
  profile: string | undefined,
  dark: boolean,
  face: string,
  colors?: ThemeColors,
) {
  const key = colorKey(profile)
  const individual = profile ? values[key] : undefined
  const app = values[desktopKey] === true ? undefined : values[colorKey()]
  const pick =
    individual === 'face'
      ? face
      : (resolveMessageColor(individual, dark) ?? (app === 'botFace' ? face : resolveMessageColor(app, dark)))
  if (validColor(pick)) {
    const background = readableColor(pick, '#000000', ['#ffffff'])
    return { background, foreground: '#ffffff' }
  }
  if (colors)
    return {
      background: colors.outgoing,
      foreground: readableColor(
        colors.outgoingText,
        brightness(colors.outgoing) > 0.18 ? '#000000' : '#ffffff',
        [colors.outgoing],
      ),
    }
}

export function bubbleFinish(values: AdvancedPreferences) {
  const value = values['hqn.theme.bubbleStyle']
  return value === 'glass' || value === 'tinted' || value === 'card' || value === 'solid'
    ? value
    : values['hqn.theme.glassBubbles'] === true
      ? 'glass'
      : 'solid'
}

export function presentation(
  values: AdvancedPreferences,
  claw: boolean,
  preferDark: boolean,
  contrast: boolean,
) {
  const active = selectedTheme(values, claw)
  const desktop = values[desktopKey] === true
  const colors = active?.[desktop ? 'desktop' : 'native'][preferDark ? 'dark' : 'light']
  const dark = colors ? brightness(colors.page) < 0.18 : preferDark
  const radiusChoice = radius(values['hqn.theme.desktopRadius'], 20)
  const portal = active?.id === 'portal' && (radiusChoice ?? 4) === 4
  const surface = desktop ? (portal ? 6 : (radiusChoice ?? 4)) : undefined
  const corners = radius(values[desktop ? 'hqn.theme.desktopCorners' : 'hqn.theme.bubbleCorners'], 24)
  const bubble = corners ?? surface
  const composer = desktop && portal && corners === undefined ? 12 : bubble
  const overrides: Record<string, string> = colors ? roles(colors, contrast) : {}
  const sizes = (keys: string[], size?: number) => {
    if (size !== undefined) for (const key of keys) overrides['--radius-' + key] = size + 'px'
  }
  sizes(['small', 'field', 'group', 'dialog', 'workspace'], surface)
  sizes(['message'], bubble)
  if (bubble !== undefined) sizes(['join'], Math.min(5, bubble))
  sizes(['composer'], composer)
  return {
    colors,
    dark,
    desktop,
    overrides,
    bubble,
    surface,
    finish: desktop ? 'solid' : bubbleFinish(values),
    composer: desktop ? (values['hqn.theme.desktopComposer'] === 'glass' ? 'glass' : 'box') : 'standard',
    plain: (desktop && !contrast) || values['hqn.theme.plainReplies'] === true,
  }
}
