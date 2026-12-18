// "Describe it": turns a few typed words into a head. It reads words it knows (a theme, a colour, a head,
// eyes, extras, a subject) and ignores the rest, locally. The same subjects steer the editor's ideas.
import { plain, TOPICS, type Entry, type Parts } from './topics'
import { FORMS, HQ_FORMS, type HeadTheme } from './head'
export { topicFor } from './topics'

/** The words a description can use. Order matters where one phrase contains another. */
const WORDS: Entry[] = [
  // themes
  [/\b(robot\w*|bot|android|mech\w*)\b/, { theme: 'robot' }, 'robot'],
  [/\b(dots?|lamps?)\b/, { theme: 'dots' }, 'dots'],
  [/\b(matrix|leds?)\b/, { theme: 'matrix' }, 'matrix'],
  [/\b(orb|ball|sphere|bubble|glass|marble|aura)\b/, { theme: 'orb' }, 'orb'],
  [/\b(pixel\w*|8.?bit|sprite|creature|monster|alien|invader|critter)\b/, { theme: 'pixel' }, 'pixel'],
  [/\b(emoji|letters?|initials?|monogram)\b/, { theme: 'glyph' }, 'emoji'],
  [/\b(shapes?|geometric)\b/, { theme: 'shape' }, 'shapes'],
  [/\bhq\b/, { theme: 'hq' }, 'HQ'],
  // colours
  [/\b(purple|violet|lilac|lavender)\b/, { color: 'lilac' }, 'purple'],
  [/\b(blue|sky|azure|navy)\b/, { color: 'sky' }, 'blue'],
  [/\b(teal|cyan|aqua|turquoise)\b/, { color: 'teal' }, 'teal'],
  [/\b(mint|seafoam)\b/, { color: 'mint' }, 'mint'],
  [/\b(green|lime)\b/, { color: 'grass' }, 'green'],
  [/\b(red|coral|crimson|scarlet)\b/, { color: 'coral' }, 'red'],
  [/\b(orange|peach|amber)\b/, { color: 'peach' }, 'orange'],
  [/\b(yellow|gold\w*|butter)\b/, { color: 'peach' }, 'yellow'],
  [/\b(pink|rose|magenta|bubblegum)\b/, { color: 'pink' }, 'pink'],
  [/\b(white|cream|paper|beige|ivory)\b/, { color: 'paper' }, 'white'],
  [/\b(black|ink|noir)\b/, { color: 'ink' }, 'black'],
  // robot heads
  [/\b(cat|kitty|kitten|feline)\b/, { shape: 'cat', mouth: 'cat' }, 'cat'],
  // heads (a Shapes head's word sets its form; a robot's, its head)
  [/\b(triangle\w*|pyramid)\b/, { form: 'triangle' }, 'triangle'],
  [/\b(cloud\w*|fluffy)\b/, { form: 'cloud' }, 'cloud'],
  [/\b(drop\w*|droplet|tear\w*)\b/, { form: 'drop' }, 'drop'],
  [/\b(blob\w*|bean)\b/, { form: 'blob' }, 'blob'],
  [/\b(pill|capsule)\b/, { form: 'pill', shape: 'pebble' }, 'pill'],
  [/\b(ghost|spooky|phantom)\b/, { shape: 'ghost' }, 'ghost'],
  [/\b(round|ball.?head|circle)\b/, { shape: 'blob', form: 'round' }, 'round'],
  [/\b(square|block\w*|boxy|box|tv)\b/, { shape: 'puff', form: 'square' }, 'block'],
  [/\b(wide|flat)\b/, { shape: 'pebble' }, 'wide'],
  [/\b(bucket)\b/, { shape: 'shield' }, 'bucket'],
  [/\b(hex\w*|gem)\b/, { shape: 'diamond', form: 'hex' }, 'hex'],
  [/\b(dispatch|hermes|dome|original|logo)\b/, { shape: 'dome', face: 'visor', visor: 'band' }, 'dome'],
  [/\b(hearts?)\b/, { form: 'heart' }, 'heart'],
  [/\bflower\b/, { form: 'flower' }, 'flower'],
  [/\bclover\b/, { form: 'clover' }, 'clover'],
  [/\bsun\b/, { form: 'sun' }, 'sun'],
  [/\bhouse\b/, { form: 'house' }, 'house'],
  [/\bsparkle\b/, { form: 'sparkle' }, 'sparkle'],
  [/\bbear\b/, { form: 'bear' }, 'bear'],
  [/\b(bunny|rabbit)\b/, { form: 'bunny' }, 'bunny'],
  [/\bcrown\b/, { form: 'crown' }, 'crown'],
  [/\bflame\b/, { form: 'flame' }, 'flame'],
  [/\bmushroom\b/, { form: 'mushroom' }, 'mushroom'],
  // visor, shell, extras
  [/\b(goggles|glasses|spectacles|nerd\w*)\b/, { visor: 'goggles', specs: 'round' }, 'goggles'],
  [/\b(screen|monitor|display)\b/, { visor: 'screen' }, 'screen'],
  [/\b(visor)\b/, { visor: 'band' }, 'visor'],
  [/\b(no visor|bare)\b/, { visor: 'none' }, 'no visor'],
  [/\b(chrome|metal\w*|silver|steel)\b/, { shell: 'chrome' }, 'chrome'],
  [/\b(two.?tone|duo)\b/, { shell: 'duo' }, 'two-tone'],
  [/\b(colou?red|colou?rful|bright|painted)\b/, { shell: 'color' }, 'coloured'],
  [/\b(antenna)\b/, { antenna: 'bulb' }, 'antenna'],
  [/\b(twin antenna\w*|two antenna\w*|antennae)\b/, { antenna: 'twin' }, 'twin antennae'],
  [/\b(bolt|lightning|electric)\b/, { antenna: 'bolt' }, 'bolt'],
  [/\b(halo|angel\w*)\b/, { antenna: 'ring' }, 'halo'],
  [/\b(headset|headphones?|earphones?)\b/, { ears: 'headset' }, 'headset'],
  [/\b(bolts|screws)\b/, { ears: 'bolts' }, 'bolts'],
  [/\b(fins?|wings?)\b/, { ears: 'fins' }, 'fins'],
  // Legacy Dots names and tile choices
  [/\b(wave\w*|voice|sound|equali[sz]er)\b/, { pattern: 'wave' }, 'voice wave'],
  [/\b(ring|loader|circle of)\b/, { pattern: 'ring' }, 'ring'],
  [/\bbloom\b/, { pattern: 'bloom' }, 'blush'],
  [/\b(ripple|grid)\b/, { pattern: 'grid' }, 'ripple'],
  [/\b(spark|star)\b/, { pattern: 'spark', form: 'star' }, 'spark'],
  [/\b(dark|night|midnight)\b/, { tile: 'dark' }, 'dark'],
  [/\b(light|daylight)\b/, { tile: 'light' }, 'light'],
  [/\b(transparent|floating|no (?:background|backdrop|board|tile))\b/, { tile: 'none' }, 'no backdrop'],
  [/\b(eyes|face)\b/, { eyes: true, pattern: 'face' }, 'eyes'],
  [/\bclassic\b/, { pattern: 'face', shape: 'dome', face: 'visor', visor: 'band' }, 'classic'],
  [/\bhappy\b/, { pattern: 'grid' }, 'happy'],
  [/\bblush\w*\b/, { pattern: 'bloom' }, 'blush'],
  [/\bcurious\b/, { pattern: 'ring' }, 'curious'],
  [/\bwink\w*\b/, { pattern: 'spark' }, 'wink'],
  [/\bsleepy\b/, { pattern: 'wave' }, 'sleepy'],
]

const EMOJI = /\p{Extended_Pictographic}(?:️|‍\p{Extended_Pictographic})*/u

export interface Described {
  /** The parts the words asked for; lay them over the head being edited. */
  parts: Parts
  /** The words that were understood, as people would say them: shown back under the field. */
  understood: string[]
}
/** Reads a description. An emoji in it becomes an Emoji head; a subject ("deploys", "garden") brings its
 *  parts; named parts win over a subject's. Nothing understood gives no parts. */
export function describeHead(text: string, currentTheme: HeadTheme = 'hq'): Described {
  const words = plain(text), parts: Parts = {}, understood: string[] = []
  const emoji = text.match(EMOJI)?.[0]
  for (const [pattern, topic, name] of TOPICS) if (pattern.test(words)) { Object.assign(parts, topic); understood.push(name); break }
  let themed = false
  for (const [pattern, word, name] of WORDS) {
    if (!pattern.test(words)) continue
    Object.assign(parts, word); understood.push(name)
    if (word.theme) themed = true
  }
  if (emoji) { parts.glyph = emoji; parts.theme = 'glyph'; understood.unshift(emoji) }
  // A subject alone picks no theme; its emoji shows only on an Emoji head.
  else if (!themed) delete parts.theme
  // Cat and Ghost also name Robot heads, and Leaf is a Matrix outline.
  if ((parts.theme ?? currentTheme) === 'hq' && !parts.form) {
    if (parts.shape === 'cat' || parts.shape === 'ghost') parts.form = parts.shape
    else if (/\b(leaf|leafy|petal)\b/.test(words)) { parts.form = 'leaf'; understood.push('leaf') }
  }
  if (!parts.theme && HQ_FORMS.some(form => form === parts.form) && !FORMS.some(form => form === parts.form)) {
    parts.theme = 'hq'
  }
  if (parts.theme === 'dots' && (parts.form === 'flower' || parts.form === 'sun')) parts.pattern = 'bloom'
  if (parts.theme === 'hq') parts.tile = 'none'
  // A Shapes head stands free unless a board was asked for (a subject's dark board isn't one).
  if (parts.theme === 'shape' && !/\b(dark|night|midnight|light|daylight)\b/.test(words)) parts.tile = 'none'
  if (parts.theme === 'matrix') {
    for (const form of ['tall', 'wide', 'pebble', 'arch', 'shield', 'leaf', 'octagon'] as const) {
      if (words.split(/\s+/).includes(form)) {
        parts.form = form
        understood.push(form)
      }
    }
  }
  return { parts, understood: [...new Set(understood)] }
}
