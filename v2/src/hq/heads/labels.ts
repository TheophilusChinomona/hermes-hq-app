// Native HQ face editor choices and per-profile suggestions.
import { HQ_COLORS, rollHead, offeredColor, type Head, type HeadAntenna, type HeadColor, type HeadEars, type HeadForm,
  type HeadPattern, type HeadShape, type HeadShell, type HeadTheme, type HeadTile, type HeadVisor } from './head'
import { topicFor } from './topics'

export const THEME_LABELS: Record<HeadTheme, string> = { hq: 'HQ', robot: 'Robot', persona: 'Character', dots: 'Dots', orb: 'Orb', pixel: 'Pixel', glyph: 'Emoji', shape: 'Shapes', matrix: 'Matrix' }
export const SHAPE_LABELS: Record<HeadShape, string> = {
  dome: 'Dome', blob: 'Round', puff: 'Block', pebble: 'Wide', shield: 'Bucket', diamond: 'Hex', cat: 'Cat', ghost: 'Ghost',
  cloud: 'Cloud', heart: 'Heart', star: 'Star', drop: 'Drop',
}
export const VISOR_LABELS: Record<HeadVisor, string> = { band: 'Visor', goggles: 'Goggles', screen: 'Screen', none: 'None' }
export const SHELL_LABELS: Record<HeadShell, string> = { ink: 'Ink', color: 'Color', duo: 'Two-Tone', chrome: 'Chrome' }
export const COLOR_LABELS: Record<HeadColor, string> = {
  ink: 'Ink', mint: 'Mint', teal: 'Teal', sky: 'Sky', lilac: 'Lilac', pink: 'Bubblegum', coral: 'Coral', peach: 'Orange',
  butter: 'Butter', lime: 'Lime', paper: 'Paper', red: 'Red', grass: 'Grass', forest: 'Forest', cobalt: 'Cobalt', denim: 'Denim', grape: 'Grape',
  plum: 'Plum', magenta: 'Magenta', rose: 'Rose', wine: 'Wine', caramel: 'Caramel', cocoa: 'Cocoa', slate: 'Slate',
}
export const ANTENNA_LABELS: Record<HeadAntenna, string> = { none: 'None', bulb: 'Bulb', twin: 'Twin', bolt: 'Bolt', ring: 'Halo' }
export const EARS_LABELS: Record<HeadEars, string> = { none: 'None', headset: 'Headset', bolts: 'Bolts', fins: 'Fins' }
export const PATTERN_LABELS: Record<HeadPattern, string> = { face: 'Classic', grid: 'Happy', bloom: 'Blush', ring: 'Curious', spark: 'Wink', wave: 'Sleepy' }
export const TILE_LABELS: Record<HeadTile, string> = { dark: 'Dark', light: 'Light', color: 'Color', none: 'None' }
export const FORM_LABELS: Record<HeadForm, string> = {
  flower: 'Flower', sparkle: 'Sparkle', clover: 'Clover', sun: 'Sun', house: 'House',
  cat: 'Cat', bear: 'Bear', bunny: 'Bunny', ghost: 'Ghost', crown: 'Crown', flame: 'Flame', mushroom: 'Mushroom',
  tall: 'Tall', wide: 'Wide', pebble: 'Pebble', arch: 'Arch', shield: 'Shield', leaf: 'Leaf', octagon: 'Octagon',
  round: 'Round', blob: 'Blob', square: 'Square', pill: 'Pill', triangle: 'Triangle', hex: 'Hex', cloud: 'Cloud', drop: 'Drop', star: 'Star', heart: 'Heart',
}

const topicOutlines: Record<string, HeadForm> = {
  '🛡️': 'shield', '🌵': 'leaf', '⛅️': 'cloud', '🌙': 'cloud', '🪐': 'round', '🧭': 'round', '💻': 'square',
  '📊': 'square', '📅': 'square', '✉️': 'wide', '🕹️': 'wide', '🏡': 'arch', '🚀': 'drop', '🍳': 'pebble', '🛠️': 'hex',
}

export function ideasFor(theme: HeadTheme, about: string, random: () => number, count = 10): Head[] {
  const topic = topicFor(about)
  return Array.from({ length: count }, (_, index) => {
    const head = rollHead(random, theme)
    if (!topic || index >= Math.ceil(count / 2)) return head
    const idea = { ...head, ...topic, theme, color: offeredColor(topic.color ?? head.color) }
    if (theme === 'hq' && !HQ_COLORS.includes(idea.color)) idea.color = head.color
    if (theme === 'hq' || theme === 'shape' || theme === 'matrix') idea.tile = head.tile
    if (theme === 'matrix') {
      if (index === 0) idea.form = topicOutlines[topic.glyph ?? ''] ?? head.form
      idea.antenna = idea.ears = idea.mouth = 'none'
    }
    return idea
  })
}
