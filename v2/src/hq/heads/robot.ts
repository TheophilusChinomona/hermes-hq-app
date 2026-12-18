// The Robot theme: every head is the app icon's robot, re-modelled. Ink (or a painted shell), a paper keyline,
// cut highlights, a visor fitted to the head, gem eyes in the bot's colour, on a panel of that colour. The
// Dispatch head is the icon's own drawing (design/icon/icon.svg), part for part.
import {
  around, cloud, DOME, DOME_LIGHTS, iconEyes, FRAME, LEFT, n, NECK, NECK_LIGHT_A, NECK_LIGHT_B, PANEL, RIGHT,
  SHOULDER_LIGHTS, SHOULDERS, spline, superellipse, TAU, TUFT, VISOR, wobble, type Paint, type Point,
} from './parts'
import type { Head, HeadColor } from './head'

export const INK = '#0A0A0A'
export interface Tone { panel: string; accent: string; light: string; deep: string }
export const TONES: Record<HeadColor, Tone> = {
  ink: { panel: '#F7F5F0', accent: '#2EC4B6', light: '#A8F0E8', deep: '#148F86' },
  mint: { panel: '#BDEEDF', accent: '#078267', light: '#B4F8E4', deep: '#045845' },
  teal: { panel: '#AEE6EE', accent: '#057E93', light: '#B8F2FB', deep: '#005564' },
  sky: { panel: '#BCD9FF', accent: '#2770D9', light: '#CBE0FF', deep: '#0048A2' },
  lilac: { panel: '#D7CCFF', accent: '#795CDF', light: '#DDD3FF', deep: '#5321B5' },
  pink: { panel: '#FFC7E1', accent: '#CC3582', light: '#FFD3E8', deep: '#9C025D' },
  coral: { panel: '#FFC4B6', accent: '#CD422C', light: '#FFD5CB', deep: '#9F1B04' },
  peach: { panel: '#FFDAB6', accent: '#C15003', light: '#FFE3C4', deep: '#8E3901' },
  butter: { panel: '#FFDAB6', accent: '#C15003', light: '#FFE3C4', deep: '#8E3901' },
  lime: { panel: '#B3E8C6', accent: '#03843C', light: '#C2ECD1', deep: '#065B28' },
  paper: { panel: '#E7E1D3', accent: '#EFE9DB', light: '#FFFFFF', deep: '#8F8672' },
  red: { panel: '#F9B8B7', accent: '#DE2627', light: '#FAC6C5', deep: '#9B1B1A' },
  grass: { panel: '#B3E8C6', accent: '#03843C', light: '#C2ECD1', deep: '#065B28' },
  forest: { panel: '#B0CEBF', accent: '#23784E', light: '#BFD8CC', deep: '#195437' },
  cobalt: { panel: '#B4C4FF', accent: '#2E5BFF', light: '#C2CFFF', deep: '#2040B3' },
  denim: { panel: '#B8C4E0', accent: '#3A5BA8', light: '#C6CFE6', deep: '#294076' },
  grape: { panel: '#D0B8F9', accent: '#7C3AED', light: '#D9C6FA', deep: '#5729A6' },
  plum: { panel: '#D5BAD9', accent: '#8A3F96', light: '#DDC7E1', deep: '#612C69' },
  magenta: { panel: '#F4AFD5', accent: '#D91585', light: '#F6BFDD', deep: '#980F5C' },
  rose: { panel: '#FFC7E1', accent: '#CC3582', light: '#FFD3E8', deep: '#9C025D' },
  wine: { panel: '#E3B4C2', accent: '#B03055', light: '#E8C3CE', deep: '#7B223C' },
  caramel: { panel: '#D5C2B7', accent: '#8A5638', light: '#DDCEC5', deep: '#613C27' },
  cocoa: { panel: '#D5C2B7', accent: '#8A5638', light: '#DDCEC5', deep: '#613C27' },
  slate: { panel: '#CACED4', accent: '#6B7688', light: '#D4D7DC', deep: '#4B535F' },
}

const turned = (a: number, b: number) => Math.abs(((a - b) % 360 + 540) % 360 - 180)
const degrees = (t: number) => t * 180 / Math.PI
/** A round head with two pointed ears. */
const eared = () => around(96, t => {
  const a = degrees(t), ear = Math.max(0, 1 - Math.min(turned(a, -134), turned(a, -46)) / 21)
  return [Math.cos(t) * (1 + .46 * ear) * 1.06, Math.sin(t) * (.86 + .6 * ear) + .1] as Point
})
const corners = (list: Point[], cut: number): Point[] => list.flatMap((p, i) => {
  const a = list[(i + list.length - 1) % list.length], b = list[(i + 1) % list.length]
  return [[p[0] + (a[0] - p[0]) * cut, p[1] + (a[1] - p[1]) * cut], [p[0] + (b[0] - p[0]) * cut, p[1] + (b[1] - p[1]) * cut]] as Point[]
})

/** size: the head's radius against the dome's. at: its centre. eyes: how far down the visor sits (unit) and
 *  how much of the head's width it takes. up: where the antenna grows from. */
interface Model { points: () => Point[]; size: number; at: Point; eyes: [number, number]; up?: Point; tilt?: number; soft?: boolean }
export const MODELS: Record<string, Model> = {
  blob: { points: () => around(40, t => { const r = 1 + .04 * Math.sin(2 * t + 1.3) + .025 * Math.sin(3 * t + .4); return [r * Math.cos(t) * 1.12, r * Math.sin(t) * .92] }), size: .86, at: [522, 486], eyes: [.14, .78], soft: true },
  puff: { points: () => superellipse(1.1, .86, .42, 48), size: .86, at: [522, 506], eyes: [.1, .8] },
  pebble: { points: () => superellipse(1.2, .72, .6, 48), size: .86, at: [522, 548], eyes: [.04, .78] },
  shield: { points: () => superellipse(1, .88, .4, 48).map(([x, y]) => [x * (1 - .17 * y), y] as Point), size: .88, at: [522, 500], eyes: [.02, .78] },
  diamond: { points: () => corners(around(6, t => [Math.cos(t + Math.PI / 2) * 1.08, Math.sin(t + Math.PI / 2) * .98] as Point), .22), size: .9, at: [522, 478], eyes: [.06, .78] },
  cat: { points: eared, size: .8, at: [522, 526], eyes: [.22, .78], up: [0, -1] },
  ghost: { points: () => [...Array.from({ length: 9 }, (_, i): Point => { const t = Math.PI + i / 8 * Math.PI; return [Math.cos(t) * .9, Math.sin(t) * .88 - .12] }), [.92, .35], [.92, .86], [.61, .66], [.3, .9], [0, .7], [-.3, .9], [-.61, .66], [-.92, .86], [-.92, .35]], size: .86, at: [522, 510], eyes: [-.1, .78], tilt: -3 },
  cloud: { points: cloud, size: .94, at: [506, 524], eyes: [.2, .7], soft: true, tilt: 0 },
  heart: { points: () => around(48, t => { const u = t + Math.PI / 2; return [Math.sin(u) ** 3 * 1.08, -(13 * Math.cos(u) - 5 * Math.cos(2 * u) - 2 * Math.cos(3 * u) - Math.cos(4 * u)) / 16 + .1] }), size: .9, at: [522, 474], eyes: [-.22, .7], tilt: 0 },
  star: { points: () => around(10, t => { const r = Math.round((t + Math.PI / 2) / TAU * 10) % 2 ? .66 : 1.1; return [Math.cos(t) * r, Math.sin(t) * r + .06] }), size: .86, at: [522, 548], eyes: [.14, .78], tilt: 0 },
  drop: { points: () => [[0, -1.04], [.3, -.62], [.7, -.1], [.86, .36], [.64, .8], [0, .98], [-.64, .8], [-.86, .36], [-.7, -.1], [-.3, -.62]], size: .8, at: [522, 540], eyes: [.36, .8], tilt: 0 },
}

interface Geometry { d: string; inset: string; lights: string; antenna: Point; antenna2: Point; ear: Point; tuft: string; at: Point; k: number }
const DOME_GEOMETRY: Geometry = { d: DOME, inset: DOME, lights: DOME_LIGHTS, antenna: [0, 0], antenna2: [742, 262], ear: [0, 0], tuft: '', at: [595, 534], k: 1 }
const cache = new Map<string, Geometry>()
function geometry(shape: string, seed: number): Geometry {
  const model = MODELS[shape]
  if (!model) return DOME_GEOMETRY
  const key = `${shape}:${model.soft ? seed : 0}`
  const hit = cache.get(key)
  if (hit) return hit
  const r = 370 * model.size, [cx, cy] = model.at, tilt = (model.tilt ?? -5) * Math.PI / 180
  const turn = ([x, y]: Point): Point => [x * Math.cos(tilt) - y * Math.sin(tilt), x * Math.sin(tilt) + y * Math.cos(tilt)]
  let flat = model.points()
  if (model.soft) flat = wobble(flat, seed, .02)
  // The visor takes the head's width where the eyes sit.
  const outline = spline(flat).dense, across = outline.filter(p => Math.abs(p[1] - model.eyes[0]) < .1).map(p => p[0])
  const left = Math.min(...across), right = Math.max(...across), tall = Math.max(...outline.map(p => p[1])) - Math.min(...outline.map(p => p[1]))
  const k = Math.min((right - left) * r * model.eyes[1] / 564, tall * r * .6 / 344)
  const eye = turn([right - (right - left) * .035 - 564 * k / r / 2, model.eyes[0]])
  const unit = flat.map(turn)
  const { d, dense } = spline(unit.map(([x, y]) => [cx + x * r, cy + y * r]))
  const pull = ([x, y]: Point, by: number): Point => { const dx = x - cx, dy = y - cy, len = Math.hypot(dx, dy) || 1; return [x - dx / len * by, y - dy / len * by] }
  const bearing = ([x, y]: Point) => degrees(Math.atan2(y - cy, x - cx))
  /** A tapered white cut just inside the edge, between two bearings (0 = right, -90 = top). */
  const crescent = (from: number, to: number, gap: number, thick: number) => {
    const span = dense.map(p => ({ p, a: ((bearing(p) - from) % 360 + 360) % 360 })).filter(o => o.a <= to - from).sort((a, b) => a.a - b.a)
    if (span.length < 3) return ''
    const outer = span.map(o => pull(o.p, gap))
    const inner = span.map((o, i) => pull(o.p, gap + thick * Math.max(0, Math.sin(Math.PI * i / (span.length - 1))) ** .6))
    return 'M' + [...outer, ...inner.reverse()].map(p => `${n(p[0])} ${n(p[1])}`).join('L') + 'Z'
  }
  const lights = crescent(-182, -132, 26, 26) + crescent(-172, -140, 66, 16) + crescent(-100, -66, 30, 15) + crescent(-54, -8, 26, 28) + crescent(18, 54, 22, 14) + crescent(70, 112, 40, 9)
  const furthest = (dx: number, dy: number) => dense.reduce((best, p) => (p[0] - cx) * dx + (p[1] - cy) * dy > (best[0] - cx) * dx + (best[1] - cy) * dy ? p : best)
  const up = model.up ?? [-.42, -.9]
  const top = pull(furthest(up[0], up[1]), 26), top2 = pull(furthest(-up[0] || .42, up[1]), 26), side = furthest(-1, .25)
  const brow = furthest(-.34, -.94)
  const result: Geometry = {
    d, inset: spline(unit.map(([x, y]) => [cx + x * (r - 24), cy + y * (r - 24)])).d, lights,
    antenna: [top[0] - 362, top[1] - 268], antenna2: top2, ear: [side[0] + 44 - 207, side[1] - 598],
    tuft: `translate(${n(brow[0] + 6)} ${n(brow[1] + 60)}) scale(${n(model.size * 100) / 100}) translate(-392 -262)`,
    at: [cx + eye[0] * r, cy + eye[1] * r], k,
  }
  if (cache.size >= 160) cache.clear()
  cache.set(key, result)
  return result
}

/** The glass the eyes sit behind, around 0,0 at the icon's size. `line` keeps the keyline's weight. */
function visorMarkup(kind: string, tone: Tone, line: number, id: string) {
  const key = `fill="${INK}" stroke="#FFF" stroke-width="${line}"`
  if (kind === 'goggles') {
    const lens = (at: Point, rx: number, ry: number) => `<g transform="translate(${at[0]} ${at[1]}) rotate(-7)"><ellipse rx="${rx + 22}" ry="${ry + 22}" ${key}/><ellipse rx="${rx}" ry="${ry}" fill="${tone.deep}" opacity=".36"/><ellipse rx="${rx}" ry="${ry}" fill="none" stroke="#FFF" stroke-width="${n(line * .7)}" opacity=".55"/><path d="M${-rx * .8} ${-ry * .2}A${rx} ${ry} 0 0 1 ${-rx * .1} ${-ry * .92}" fill="none" stroke="#FFF" stroke-width="${line * 1.4}" stroke-linecap="round" opacity=".5"/></g>`
    return `<path d="M${LEFT[0]} ${LEFT[1]}L${RIGHT[0]} ${RIGHT[1]}" stroke="#FFF" stroke-width="${46 + line * 2}"/><path d="M${LEFT[0]} ${LEFT[1]}L${RIGHT[0]} ${RIGHT[1]}" stroke="${INK}" stroke-width="46"/>` + lens(LEFT, 104, 132) + lens(RIGHT, 90, 116)
  }
  if (kind === 'screen') return `<g transform="rotate(-7)"><rect x="-272" y="-164" width="544" height="328" rx="78" ${key}/><rect x="-246" y="-138" width="492" height="276" rx="54" fill="${tone.deep}" opacity=".4"/><path d="M-246 -30L-96 -138H24L-246 60Z" fill="#FFF" opacity=".1"/></g>`
  if (kind === 'none') return ''
  return `<g transform="translate(-595 -534)"><clipPath id="${id}g"><path d="${VISOR}"/></clipPath><path d="${VISOR}" fill="${INK}"/><path d="M300 560L640 330H760L300 650Z" fill="#FFF" opacity=".08" clip-path="url(#${id}g)"/><path d="${VISOR}" fill="none" stroke="#FFF" stroke-width="${line}"/></g>`
}

const CHROME = { top: '#FFFFFF', mid: '#C9D0DA', low: '#7C8592' }
export function robotMarkup(head: Head, tone: Tone, id: string, forward: boolean): string {
  const geo = geometry(head.shape, head.seed), dome = !MODELS[head.shape]
  const paint: Paint = { ink: INK, accent: tone.accent, light: tone.light, deep: tone.deep, paper: tone.panel }
  const moved = (by: Point, inner: string) => by[0] || by[1] ? `<g transform="translate(${n(by[0])} ${n(by[1])})">${inner}</g>` : inner
  // The shell: ink like the icon, painted in the bot's colour (all of it, or just the head), or chrome.
  const painted = head.shell !== 'ink', chrome = head.shell === 'chrome'
  const skin = chrome ? `url(#${id}m)` : tone.accent, under = chrome ? CHROME.low : tone.deep
  const coat = painted && head.shell !== 'duo' ? skin : INK
  const defs = `<clipPath id="${id}n"><rect y="700" width="1024" height="92"/></clipPath>`
    + (chrome ? `<linearGradient id="${id}m" x1=".2" y1="0" x2=".7" y2="1"><stop offset="0" stop-color="${CHROME.top}"/><stop offset=".5" stop-color="${CHROME.mid}"/><stop offset="1" stop-color="${CHROME.low}"/></linearGradient>` : '')
    + (painted ? `<clipPath id="${id}s"><path d="${geo.d}"/></clipPath>` : '')
  const edge = `stroke="${INK}" stroke-width="14" stroke-linejoin="round"`
  const skull = painted
    ? `<path d="${geo.d}" fill="${under}" ${edge}/><g clip-path="url(#${id}s)"><path d="${geo.d}" fill="${skin}" transform="translate(-22 -28)"/></g><path d="${geo.d}" fill="none" ${edge}/>`
    : `<path d="${geo.d}" fill="${INK}"/>`
  const torso = (clip: string) => `<path d="${clip ? NECK : SHOULDERS + NECK}" fill="${coat}"${coat === INK ? '' : ` ${edge}`}${clip}/>`

  // On top: the icon's bulb, two of them, a bolt, or a halo.
  const stem = 'M284 160q56 26 78 108', bolt = 'M286 56L384 150L338 164L392 276L282 172L330 158Z'
  const kinds: Record<string, [string, string]> = {
    bulb: [
      `<path d="${stem}" fill="none" stroke="${tone.panel}" stroke-width="56" stroke-linecap="round"/><circle cx="270" cy="147" r="62" fill="${tone.panel}"/>`,
      `<path d="${stem}" fill="none" stroke="${INK}" stroke-width="40" stroke-linecap="round"/><path d="M322 181q30 19 46 63" fill="none" stroke="#FFF" stroke-width="9" stroke-linecap="round"/><circle cx="270" cy="147" r="54" fill="${INK}"/><g class="dh-bulb"><circle cx="270" cy="147" r="42" fill="${tone.accent}"/><path d="M306 168a42 42 0 0 1-72 0a60 60 0 0 0 72 0z" fill="${tone.deep}"/><circle cx="254" cy="130" r="11" fill="#FFF"/></g>`,
    ],
    bolt: [
      `<path d="${bolt}" fill="${tone.panel}" stroke="${tone.panel}" stroke-width="44" stroke-linejoin="round"/>`,
      `<path d="${bolt}" fill="${INK}" stroke="${INK}" stroke-width="28" stroke-linejoin="round"/><g class="dh-bulb"><path d="${bolt}" fill="${tone.accent}"/><path d="M286 56L384 150L338 164L310 110Z" fill="${tone.light}"/></g>`,
    ],
    ring: [
      `<ellipse cx="400" cy="168" rx="150" ry="44" transform="rotate(-9 400 168)" fill="none" stroke="${tone.panel}" stroke-width="58"/>`,
      `<g transform="rotate(-9 400 168)" fill="none"><ellipse cx="400" cy="168" rx="150" ry="44" stroke="${INK}" stroke-width="42"/><g class="dh-bulb"><ellipse cx="400" cy="168" rx="150" ry="44" stroke="${tone.accent}" stroke-width="22"/><path d="M262 150a150 44 0 0 1 150-26" stroke="${tone.light}" stroke-width="9" stroke-linecap="round"/></g></g>`,
    ],
  }
  const kind = kinds[head.antenna === 'twin' ? 'bulb' : head.antenna]
  const second = (inner: string) => head.antenna === 'twin' ? `<g transform="translate(${n(geo.antenna2[0] + 362 * .8)} ${n(geo.antenna2[1] - 268 * .8)}) scale(-.8 .8)">${inner}</g>` : ''
  // A halo floats over the crown, so it is drawn over the head; the rest grow from behind it.
  const floats = head.antenna === 'ring'
  const antennaHalo = kind ? moved(geo.antenna, kind[0]) + second(kind[0]) : ''
  const antenna = kind ? moved(geo.antenna, kind[1]) + second(kind[1]) : ''

  // At the near ear: the icon's headset, a bolt, or a fin.
  const ears: Record<string, string> = {
    headset: `<path d="M246 594a58 95-4 1 1-116 8 58 95-4 1 1 116-8zm27 6a66 109 2 1 1-132-4 66 109 2 1 1 132 4z" fill="${tone.panel}" stroke="${tone.panel}" stroke-width="16" stroke-linejoin="round"/><path d="M273 600a66 109 2 1 1-132-4 66 109 2 1 1 132 4z" fill="${INK}"/><path d="M246 594a58 95-4 1 1-116 8 58 95-4 1 1 116-8z" fill="${INK}"/><path d="M148 539a51 88-4 1 1 61 142 51 88-4 0 0-61-142z" fill="#FFF"/>`,
    bolts: `<g transform="rotate(-6 190 600)"><rect x="118" y="548" width="112" height="104" rx="26" fill="${tone.panel}" stroke="${tone.panel}" stroke-width="16"/><rect x="118" y="548" width="112" height="104" rx="26" fill="${INK}"/><rect x="96" y="574" width="46" height="52" rx="14" fill="${INK}" stroke="${tone.panel}" stroke-width="8"/><path d="M158 566v68M186 566v68" stroke="#FFF" stroke-width="9" stroke-linecap="round"/><circle cx="119" cy="600" r="9" fill="${tone.accent}"/></g>`,
    fins: `<path d="M236 520L74 452Q116 596 226 676Z" fill="${tone.panel}" stroke="${tone.panel}" stroke-width="30" stroke-linejoin="round"/><path d="M236 520L74 452Q116 596 226 676Z" fill="${INK}" stroke="${INK}" stroke-width="12" stroke-linejoin="round"/><path d="M214 532L112 490Q140 572 206 636Z" fill="${tone.accent}"/><path d="M196 528L118 494Q128 528 150 560Z" fill="${tone.light}"/>`,
  }
  const ear = ears[head.ears] ? moved(geo.ear, ears[head.ears]) : ''
  const lights = dome
    ? `<path d="${TUFT}${geo.lights}" fill="#FFF"${painted ? ' opacity=".85"' : ''}/>`
    : `<clipPath id="${id}h"><path d="${geo.inset}"/></clipPath><path d="${geo.lights}" fill="#FFF"${painted ? ' opacity=".85"' : ''}/><g clip-path="url(#${id}h)"${painted ? ' opacity=".85"' : ''}><path d="${TUFT}" transform="${geo.tuft}" fill="#FFF"/></g>`
  const face = `${dome ? '<g>' : `<clipPath id="${id}v"><path d="${geo.d}"/></clipPath><g clip-path="url(#${id}v)">`}<g transform="translate(${n(geo.at[0])} ${n(geo.at[1])}) scale(${n(geo.k * 100) / 100})">`
    + `${visorMarkup(head.visor, tone, n(8 / geo.k * 1.15), id)}<g transform="translate(${forward ? 0 : 22} 0)"><g class="dh-face">${iconEyes(paint)}</g></g></g></g>`
  return defs + torso('') + `<path d="${SHOULDER_LIGHTS}" fill="#FFF"${painted && head.shell !== 'duo' ? ' opacity=".8"' : ''}/>`
    + `<g class="dh-body">${floats ? '' : antennaHalo}<path d="${geo.d}" fill="${tone.panel}" stroke="${tone.panel}" stroke-width="${painted ? 30 : 16}" stroke-linejoin="round"/>${floats ? '' : antenna}`
    + torso(` clip-path="url(#${id}n)"`) + skull
    + `<path d="${NECK_LIGHT_A}" fill="${coat === INK ? tone.panel : '#FFF'}"/><path d="${NECK_LIGHT_B}" fill="#FFF"/>${lights}${ear}${face}${floats ? antennaHalo + antenna : ''}</g>`
}
export { FRAME, PANEL }
