import type { AdvancedPreferences } from './sync'
import { presentation } from './macTheme'

/** The app's look as a tile's page is given it: light or dark, and the colors every HQ page kit asks for by name. */
export type PageTheme = {
  dark: boolean
  contrast: boolean
  colors: Record<PageColor, string>
  /** For HQ's own cards, which use the app's design values. */
  tokens: Record<string, string>
}
const names = ['foreground', 'muted-foreground', 'accent', 'border', 'card', 'hq-radius'] as const
type PageColor = (typeof names)[number]
export type AppLook = {
  appearance: AdvancedPreferences
  look?: string
  corners?: string
  claw: boolean
  dark: boolean
  contrast: boolean
}

// The design values these colors come from. tests/page-theme.test.ts keeps them the same as tokens.css.
export const standard = {
  light: {
    pane: '#fff',
    surface: '#fff',
    text: '#1c1c1c',
    muted: '#626262',
    line: '#1c1c1c22',
    blue: '#1476dd',
  },
  dark: {
    pane: '#121212',
    surface: '#202020',
    text: '#f5f5f5',
    muted: '#a6a6a6',
    line: '#f5f5f517',
    blue: '#419dff',
  },
}
export const looks: Record<string, Record<'light' | 'dark', { pane: string; surface: string }>> = {
  paper: { light: { pane: '#fffcf5', surface: '#fffdf9' }, dark: { pane: '#201e1c', surface: '#282521' } },
  cool: { light: { pane: '#f8fbff', surface: '#fcfdff' }, dark: { pane: '#15191e', surface: '#1e252c' } },
}
export const corners: Record<string, string> = { standard: '14px', soft: '9px', square: '3px' }

/** The colors of the theme chosen in the app, for its light or dark side. */
export function pageTheme({
  appearance,
  look = '',
  corners: edge = '',
  claw,
  dark: prefer,
  contrast,
}: AppLook): PageTheme {
  const { dark, overrides } = presentation(appearance, claw, prefer, contrast)
  const side = dark ? 'dark' : 'light'
  const base = { ...standard[side], ...(Object.hasOwn(looks, look) ? looks[look][side] : {}) }
  const token = (name: keyof typeof base) => overrides['--' + name] ?? base[name]
  const mix = (amount: number) => `color-mix(in srgb, ${token('text')} ${amount}%, ${token('pane')})`
  const colors = {
    foreground: token('text'),
    'muted-foreground': overrides['--muted'] ?? (contrast ? mix(85) : base.muted),
    accent: token('blue'),
    border: contrast ? mix(62) : base.line,
    card: token('surface'),
    'hq-radius':
      overrides['--radius-group'] ?? (Object.hasOwn(corners, edge) ? corners[edge] : corners.standard),
  }
  return {
    dark,
    contrast,
    colors,
    tokens: {
      ...overrides,
      '--pane': token('pane'),
      '--surface': token('surface'),
      '--radius-group': colors['hq-radius'],
    },
  }
}

/** A theme that arrived from another process: every value is a plain CSS value, and no more than a theme holds. */
export function validTheme(value: unknown): value is PageTheme {
  const theme = value as Partial<PageTheme> | null
  const plain = (row: unknown, name: RegExp) =>
    !!row &&
    typeof row === 'object' &&
    Object.keys(row).length <= 40 &&
    Object.entries(row).every(
      ([key, css]) =>
        name.test(key) && typeof css === 'string' && css.length <= 120 && !/[;{}<>\\]|url/i.test(css),
    )
  return (
    !!theme &&
    typeof theme === 'object' &&
    typeof theme.dark === 'boolean' &&
    typeof theme.contrast === 'boolean' &&
    plain(theme.tokens, /^--[a-z-]+$/) &&
    plain(theme.colors, /^[a-z-]+$/) &&
    names.every((name) => Object.hasOwn(theme.colors!, name))
  )
}

type Rule = { on: string; body: string }
// A page is a Bot's text, and it can be up to 2 MB of anything. Every scan here goes through it once.
const most = 300_000
/** What stands between each `open` and the `close` after it. */
function between(text: string, open: RegExp, close: string) {
  const found: string[] = [],
    // Only A to Z: another letter can change length, and every place after it with it.
    lower = text.replace(/[A-Z]+/g, (letters) => letters.toLowerCase()),
    next = new RegExp(open.source, 'gi')
  for (let match = next.exec(lower); match; match = next.exec(lower)) {
    const from = lower.indexOf('>', match.index)
    const end = from < 0 ? -1 : lower.indexOf(close, from)
    if (end < 0) break
    found.push(text.slice(from + 1, end))
    next.lastIndex = end + close.length
  }
  return found
}
function uncommented(css: string) {
  let out = '',
    at = 0
  for (;;) {
    const open = css.indexOf('/*', at)
    if (open < 0) return out + css.slice(at)
    out += css.slice(at, open)
    at = css.indexOf('*/', open + 2) + 2
    if (at < 2) return out
  }
}
/** The opening tag of a page's `html` or `body`. */
function opening(html: string, name: 'html' | 'body') {
  const at = html.search(new RegExp(`<${name}(?=[\\s>])`, 'i'))
  if (at < 0) return ''
  const tag = html.slice(at, at + 4000)
  return /^<\w+(?:[^>"']|"[^"]*"|'[^']*')*>/.exec(tag)?.[0] ?? ''
}
const inline = (tag: string) => {
  const found = /\sstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag)
  return found?.[1] ?? found?.[2] ?? ''
}
/** The side a page's color-scheme tag names, as a rule any style of its own beats. Its tag doesn't stay with a still page. */
export function schemeStyle(html: string) {
  const says = schemeTag(html)
  const [forLight, forDark] = [/\blight\b/i.test(says), /\bdark\b/i.test(says)]
  return forLight || forDark
    ? `:where(:root){color-scheme:${[forLight && 'light', forDark && 'dark'].filter(Boolean).join(' ')}}`
    : ''
}
function schemeTag(html: string) {
  let says = ''
  for (const [tag] of html.slice(0, most).matchAll(/<meta\s[^>]{0,500}>/gi))
    if (/name\s*=\s*["']?color-scheme\b/i.test(tag))
      says = /content\s*=\s*["']?([^"'>]*)/i.exec(tag)?.[1] ?? ''
  return says
}
/** The styles written on a page's own `html` and `body` tags, as rules. Its other tags carry theirs along. */
export const rootStyle = (html: string) =>
  (['html', 'body'] as const)
    .map((name) => {
      const own = inline(opening(html, name))
      return own && !/[<>{}\\]|url\(/i.test(own) ? `:root:root${name === 'body' ? ' body' : ''}{${own}}` : ''
    })
    .join('')
/** A page's own rules, the ones for the other appearance left out. */
function rules(css: string, dark: boolean, found: Rule[] = [], deep = 0): Rule[] {
  let at = 0
  while (at < css.length) {
    const open = css.indexOf('{', at)
    if (open < 0) break
    let depth = 1,
      end = open + 1
    for (; end < css.length && depth; end++) depth += css[end] === '{' ? 1 : css[end] === '}' ? -1 : 0
    const on = css
        .slice(Math.max(at, open - 2000), open)
        .split(';')
        .at(-1)!
        .trim(),
      body = css.slice(open + 1, depth ? end : end - 1)
    const scheme = /prefers-color-scheme\s*:\s*(light|dark)/i.exec(on)?.[1].toLowerCase()
    if (/^@(?:media|supports|layer)\b/i.test(on)) {
      if (deep < 8 && !/\bprint\b/i.test(on) && (!scheme || (scheme === 'dark') === dark))
        rules(body, dark, found, deep + 1)
    } else if (on[0] !== '@') found.push({ on, body })
    at = end
  }
  return found
}
const pale =
  /\b(?:white|snow|ivory|whitesmoke|beige|linen|azure|aliceblue|antiquewhite|bisque|blanchedalmond|cornsilk|floralwhite|gainsboro|ghostwhite|honeydew|lavender|lavenderblush|lemonchiffon|light(?:blue|cyan|goldenrodyellow|gr[ae]y|green|pink|skyblue|steelblue|yellow)|mintcream|mistyrose|moccasin|navajowhite|oldlace|palegoldenrod|papayawhip|peachpuff|powderblue|seashell|wheat|silver)\b/
const deep =
  /\b(?:black|navy|midnightblue|darkblue|darkgreen|darkred|darkslategr[ae]y|darkslateblue|maroon|indigo|purple)\b/
/** The red, green and blue of the first color in a value, 0 to 1. Nothing for one that is clear, or can't be read here. */
function channels(value: string): number[] | undefined {
  const text = value
    .slice(0, 1000)
    .toLowerCase()
    .replace(/(?:url|image-set)\([^)]*\)/g, ' ')
  const hex = /#([0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})\b/.exec(text)?.[1]
  const rgb = /rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?/.exec(text)
  const hsl = /hsla?\(\s*[\d.a-z-]+[\s,]+[\d.]+%[\s,]+([\d.]+)%(?:[\s,/]+([\d.]+%?))?/.exec(text)
  const lab = /\b(ok)?l(?:ab|ch)\(\s*([\d.]+)(%?)\s[^)/]*(?:\/\s*([\d.]+%?))?/.exec(text)
  const clear = (alpha?: string) => !!alpha && parseFloat(alpha) / (alpha.endsWith('%') ? 100 : 1) < 0.5
  // How light it is stands for the whole color where the hue doesn't matter.
  const grey = (light: number) => [light, light, light]
  if (hex) {
    const pairs = hex.length < 5 ? [...hex].map((c) => c + c) : hex.match(/../g)!
    if (pairs[3] && parseInt(pairs[3], 16) < 128) return
    return pairs.slice(0, 3).map((pair) => parseInt(pair, 16) / 255)
  }
  if (rgb) return clear(rgb[4]) ? undefined : rgb.slice(1, 4).map((part) => Number(part) / 255)
  if (hsl) return clear(hsl[2]) ? undefined : grey(Number(hsl[1]) / 100)
  if (lab) return clear(lab[4]) ? undefined : grey(Number(lab[2]) / (lab[1] && !lab[3] ? 1 : 100))
  return pale.test(text) ? grey(1) : deep.test(text) ? grey(0) : undefined
}
/** How light a written color is, 0 to 1. */
function light(value: string) {
  const parts = channels(value)
  return parts && 0.299 * parts[0] + 0.587 * parts[1] + 0.114 * parts[2]
}
/** Where the bracket opened just before `from` closes, and what it holds, split at its own commas. */
function bracket(text: string, from: number) {
  const parts = ['']
  let depth = 1,
    end = from
  for (; end < text.length; end++) {
    const c = text[end]
    depth += c === '(' ? 1 : c === ')' ? -1 : 0
    if (!depth) break
    if (c === ',' && depth === 1) parts.push('')
    else parts[parts.length - 1] += c
  }
  return { parts, end: end + 1 }
}
/** A value with light-dark() and color-mix() worked out for one side. */
function settled(value: string, dark: boolean) {
  let text = value.toLowerCase()
  for (let step = 0; step < 24; step++) {
    const at = Math.max(text.lastIndexOf('light-dark('), text.lastIndexOf('color-mix('))
    if (at < 0) return text
    const { parts, end } = bracket(text, text.indexOf('(', at) + 1)
    let color = parts[dark ? 1 : 0] ?? ''
    if (text.startsWith('color-mix', at)) {
      const share = parts.slice(1, 3).map((part) => /(?:^|\s)([\d.]+)%\s*(?:$|(?=[a-z#]))/.exec(part)?.[1])
      const first = share[0] ? Number(share[0]) / 100 : share[1] ? 1 - Number(share[1]) / 100 : 0.5
      const [a, b] = [channels(parts[1] ?? ''), channels(parts[2] ?? '')]
      const mixed = a && b ? a.map((part, i) => part * first + b[i] * (1 - first)) : first < 0.5 ? b : a
      color = mixed ? `rgb(${mixed.map((part) => (part * 255).toFixed(1)).join(' ')})` : ' '
    }
    text = text.slice(0, at) + color + text.slice(end)
  }
  return ''
}
/** A value with the variables the page sets itself filled in. Nothing when it asks for one of the app's. */
function filled(value: string, own: Map<string, string>) {
  let text = value.slice(0, 1000)
  for (let step = 0; step < 24; step++) {
    const at = text.lastIndexOf('var(')
    if (at < 0) return text
    let depth = 1,
      end = at + 4
    for (; end < text.length && depth; end++) depth += text[end] === '(' ? 1 : text[end] === ')' ? -1 : 0
    const inside = text.slice(at + 4, depth ? end : end - 1),
      comma = inside.indexOf(',')
    const name = (comma < 0 ? inside : inside.slice(0, comma)).trim()
    if (!own.has(name) && (names as readonly string[]).includes(name.slice(2))) return
    text = (
      text.slice(0, at) +
      (own.get(name) ?? (comma < 0 ? '' : inside.slice(comma + 1))) +
      text.slice(end)
    ).slice(0, 2000)
  }
  return
}
const ownRoot = /^(?:html|body|:root|html\s*>?\s*body|:root:root(?: body)?|:where\(:root\)|\*)$/i
type Side = 'light' | 'dark'
/** What a page says about its own colors, read from its text. */
type Reading = {
  /** The side of the background it paints itself. */
  ground?: Side
  /** The one side it says it is made for. */
  scheme?: Side
  /** It takes the app's colors, or has a dark side of its own. */
  adapts: boolean
  /** It sets dark words on no background, or leaves the app's words on white panels of its own. */
  forWhite: boolean
  /** It draws with a script, in ink the app can't see. */
  draws: boolean
  /** It writes some color of its own. */
  paints: boolean
}
function read(html: string, dark: boolean): Reading {
  const css = uncommented(
    between(html, /<style(?=[\s>])/, '</style')
      .join('\n')
      .slice(0, most),
  )
  const scripts = between(html, /<script(?=[\s>])/, '</script')
    .join('\n')
    .slice(0, most)
  const own = new Map<string, string>()
  // The tag says the same as the property, and the property wins.
  let ground: string | undefined,
    scheme = schemeTag(html),
    rootWord: string | undefined
  // The colors of words that stand on no background of their own, and backgrounds that name no color for their words.
  const words: string[] = [],
    panels: string[] = []
  const marks = html.slice(0, most)
  const parsed = [...rules(css, dark), ...rules(rootStyle(html), dark)]
  for (const [, twice, once] of marks.matchAll(/\sstyle\s*=\s*(?:"([^"]{0,2000})"|'([^']{0,2000})')/gi))
    parsed.push({ on: '[style]', body: twice ?? once })
  for (const [, color] of marks.matchAll(
    /<(?:font\b[^>]{0,300}\scolor|text\b[^>]{0,300}\sfill)\s*=\s*["']?([^"'>]{1,100})/gi,
  ))
    words.push(color)
  for (const { on, body } of parsed) {
    const root = on.split(',').some((selector) => ownRoot.test(selector.trim()))
    let color: string | undefined, back: string | undefined
    for (const part of body.split(';')) {
      const colon = part.indexOf(':')
      if (colon < 0) continue
      const name = part.slice(0, colon).trim(),
        value = part.slice(colon + 1)
      if (/^color$/i.test(name) || (/^fill$/i.test(name) && /\btext\b/i.test(on))) color = value
      if (/^background/i.test(name)) back = value
      if (!root) continue
      if (name.startsWith('--')) own.set(name, value)
      else if (/^color-scheme$/i.test(name)) scheme = on === ':where(:root)' ? scheme || value : value
      else if (/^background(?:-color)?$/i.test(name)) ground = value
      // A picture or a clear gradient leaves the color under it as it was.
      else if (/^background-image$/i.test(name) && light(filled(value, own) ?? '') !== undefined)
        ground = value
    }
    if (root) rootWord = color ?? rootWord
    else if (color !== undefined && back === undefined) words.push(color)
    // A thin bar or a line holds no words.
    else if (back !== undefined && color === undefined && !/:(?:hover|active|focus)|::/.test(on))
      if (!/(?:^|[;\s])height\s*:\s*(?:\d|1\d)(?:\.\d+)?px/i.test(body)) panels.push(back)
  }
  const [forLight, forDark] = [/\blight\b/i.test(scheme), /\bdark\b/i.test(scheme)]
  const both = forLight && forDark
  // The side light-dark() takes, once the page wears the app's look.
  const inDark = forLight === forDark ? dark : forDark
  const shadeOf = (value: string) => light(settled(filled(value, own) ?? '', inDark))
  const shade = ground === undefined ? undefined : shadeOf(ground)
  const attributes =
    html.slice(0, most).match(/\s(?:style|fill|stroke|color|bgcolor)\s*=\s*["'][^"'<>]{1,400}/gi) ?? []
  const code = [css, scripts, ...attributes].join('\n')
  // Setting its own --accent isn't asking for the app's.
  const asked = names.filter(
    (name) =>
      !new RegExp(`--${name}\\s*:`).test(code) &&
      new RegExp(`(?:var\\(\\s*|["'\`])--${name}(?![\\w-])`).test(code),
  )
  const darkSide = both || /prefers-color-scheme\s*:\s*dark|light-dark\(/i.test(code)
  // The app's accent alone doesn't move words written dark, or panels written white.
  const asksWords = asked.includes('foreground') || asked.includes('card')
  const main = rootWord === undefined ? undefined : shadeOf(rootWord)
  const shades = asksWords || darkSide ? [] : words.slice(0, 4000).map(shadeOf)
  const count = (test: (shade: number) => boolean) =>
    shades.filter((shade) => shade !== undefined && test(shade)).length
  const darkWords = count((shade) => shade < 0.36)
  const whitePanel = () =>
    panels.slice(0, 4000).some((value) => {
      const parts = channels(settled(filled(value, own) ?? '', inDark))
      return !!parts && Math.min(...parts) > 0.78
    })
  return {
    ground: shade === undefined ? undefined : shade > 0.5 ? 'light' : 'dark',
    scheme: forLight === forDark ? undefined : forLight ? 'light' : 'dark',
    adapts: asked.length > 0 || darkSide,
    forWhite:
      !darkSide &&
      (main !== undefined && (main < 0.36 || main > 0.65)
        ? main < 0.36
        : !asksWords && ((darkWords > 0 && darkWords >= count((shade) => shade > 0.65)) || whitePanel())),
    draws:
      /<canvas\b/i.test(html) ||
      /createElement\(\s*["'`]canvas|(?:fill|stroke)Style\s*=|setAttribute\(\s*["'`](?:fill|stroke)/i.test(
        code,
      ),
    paints:
      /(?:^|[^&\w])#[0-9a-f]{3,8}\b|\b(?:rgb|hsl|oklch|oklab|lab|lch|color)a?\(|(?:^|[\s;{"'`-])(?:color|background|fill|stroke)\s*[:=]\s*["']?(?!none|inherit|initial|unset|currentcolor|transparent)[a-z]/im.test(
        code,
      ),
  }
}
/** Whether a page paints itself light or dark in a color of its own. Nothing when it leaves that to the app. */
export const pageGround = (html: string, dark: boolean) => read(html, dark).ground

/**
 * Whether one page is drawn light or dark: its own background's side, the one side it says it is for, or else the
 * app's. One written only for white, in dark words or drawings of its own, stays on white. `run`: the page draws
 * itself with scripts, so what it paints isn't in its styles.
 */
export function pageSide(html: string, theme: PageTheme, run = false): Side {
  const own = read(html, theme.dark)
  return (
    own.ground ??
    own.scheme ??
    (theme.dark && !own.forWhite && (own.adapts || !(own.draws || (run && own.paints))) ? 'dark' : 'light')
  )
}
// The app's standard colors, for a page that is the other way round from the theme.
const plainSide = (side: Side, theme: PageTheme) => ({
  foreground: standard[side].text,
  'muted-foreground': standard[side].muted,
  accent: standard[side].blue,
  border: standard[side].line,
  card: standard[side].surface,
  'hq-radius': theme.colors['hq-radius'],
})
export const themeLayer = 'hq-theme'
/** The style that gives one page the app's look. It has the weakest layer to itself, so every color the page sets wins. */
export function pageStyle(html: string, theme: PageTheme, run = false) {
  const side = pageSide(html, theme, run)
  const colors = (side === 'dark') === theme.dark ? theme.colors : plainSide(side, theme)
  return (
    `@layer ${themeLayer}{html{` +
    names.map((name) => `--${name}:${colors[name]};`).join('') +
    `color-scheme:${side};color:var(--foreground);accent-color:var(--accent)}}`
  )
}
/** The same for a still page, on both sides, so the frame changes with the app and keeps its place. */
export function stillStyle(html: string, [day, night]: readonly [PageTheme, PageTheme]) {
  const [light, dark] = [pageStyle(html, day), pageStyle(html, night)]
  return light === dark
    ? light
    : `@media (prefers-color-scheme:light){${light}}@media (prefers-color-scheme:dark){${dark}}`
}
export const themeStyleId = 'hq-theme'
/** Puts a page's style after its doctype: anything before that would change how the page is laid out. */
export function themedPage(html: string, style: string) {
  const start =
    /^\uFEFF?(?:\s|<!--(?:(?!-->)[\s\S])*-->|<\?[^>]*>)*<!doctype[^>]*>/i.exec(html.slice(0, 20_000))?.[0] ??
    ''
  return start + `<style id="${themeStyleId}">${style}</style>` + html.slice(start.length)
}
/** A page that reads its colors with a script draws them again only when it starts again. */
export const redraws = (html: string) =>
  /<canvas\b|createElement\(\s*["'`]canvas|getPropertyValue|matchMedia/i.test(html)
