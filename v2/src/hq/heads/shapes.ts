// HQ Shapes use the same 1024-unit spline, fit and eye positions as the native app.
// Legacy eyes, hats and accessories remain in the record but HQ draws only the plain slits.
import { around, cloud, spline, superellipse, TAU, wobble, type Point } from './parts'
import type { Head, FORMS as SHAPE_FORMS } from './head'
import { INK, type Tone } from './robot'
import { inkEyes, inkFill } from './hq'

/** One unit of an outline, in the icon's space. */
const UNIT = 300

/** A polygon with its corners rounded off: each corner is cut `cut` of the way along its two edges. */
const rounded = (corners: Point[], cut: number): Point[] => corners.flatMap((p, i) => {
  const a = corners[(i + corners.length - 1) % corners.length], b = corners[(i + 1) % corners.length]
  return [[p[0] + (a[0] - p[0]) * cut, p[1] + (a[1] - p[1]) * cut], [p[0] + (b[0] - p[0]) * cut, p[1] + (b[1] - p[1]) * cut]] as Point[]
})
const ring = (count: number, reach: (i: number) => number, dy = 0) =>
  Array.from({ length: count }, (_, i): Point => { const a = -Math.PI / 2 + i * TAU / count; return [Math.cos(a) * reach(i), Math.sin(a) * reach(i) + dy] })
const sampled = (count: number, at: (t: number) => Point) => Array.from({ length: count }, (_, i) => at(i / count * TAU))

/** Each outline, about two units across and centred, plus where its face sits and how big its eyes are. */
const FORMS: Record<typeof SHAPE_FORMS[number], { outline: (seed: number) => Point[]; face: [number, number, number] }> = {
  round: { outline: () => around(40, t => [Math.cos(t), Math.sin(t)]), face: [0, -.04, 1] },
  blob: { outline: seed => wobble(around(40, t => [Math.cos(t) * 1.05, Math.sin(t) * .9 + .03]), seed, .08), face: [0, -.04, 1] },
  square: { outline: () => superellipse(.93, .93, .3, 48), face: [0, -.04, 1] },
  pill: {
    // Two half circles joined by straight sides.
    outline: () => [-1, 1].flatMap(side => Array.from({ length: 13 }, (_, i): Point => { const a = side * Math.PI / 2 + i * Math.PI / 12; return [-side * .42 + Math.cos(a) * .66, Math.sin(a) * .66] })),
    face: [0, -.02, .92],
  },
  triangle: { outline: () => rounded([[0, -1.04], [1.06, .78], [-1.06, .78]], .24), face: [0, .3, .86] },
  hex: { outline: () => rounded(ring(6, () => 1), .2), face: [0, -.02, 1] },
  cloud: { outline: () => cloud().map(([x, y]): Point => [x * 1.04 - .06, y * 1.04 + .14]), face: [-.02, .1, .92] },
  drop: { outline: () => sampled(48, t => [1.04 * Math.sin(t) * Math.sin(t / 2) ** .8, -Math.cos(t) * 1.06 - .08]), face: [0, .34, .9] },
  star: { outline: () => rounded(ring(10, i => i % 2 ? .58 : 1.08, .08), .18), face: [0, .12, .78] },
  heart: { outline: () => sampled(48, t => [Math.sin(t) ** 3 * 1.19, -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)) / 16 - .12]), face: [0, .15, 1] },
}


const n = (value: number) => Math.round(value * 10) / 10

/** Unframed faces fill the picture, including the curve outside the control points. */
function placing(points: Point[]) {
  const drawn = spline(points).dense.map(([x, y]): Point => [512 + x * UNIT, 512 + y * UNIT])
  const xs = drawn.map(([x]) => x), ys = drawn.map(([, y]) => y)
  const left = Math.min(...xs), right = Math.max(...xs), top = Math.min(...ys), bottom = Math.max(...ys)
  const k = Math.min(984 / (right - left), 984 / (bottom - top))
  const scale = Math.round(k * 1000) / 1000
  return `translate(${n(512 - k * (left + right) / 2)} ${n(512 - k * (top + bottom) / 2)}) scale(${scale})`
}

export function shapeParts(head: Head, tone: Tone, compact: boolean, forward: boolean) {
  const dark = head.tile === 'dark', bare = head.tile === 'none'
  const panel = dark ? '#1C1C1E' : head.tile === 'color' ? tone.panel : '#F7F5F0'
  const paper = head.color === 'paper'
  const fill = head.color === 'ink' ? (bare ? inkFill : dark ? '#FFFFFF' : '#000000')
    : paper ? (dark || bare ? '#EFE9DB' : head.tile === 'color' ? '#FFFDF8' : '#D9D0BD') : tone.accent
  const rim = bare && paper ? ' stroke="#B8AD95" stroke-width="14"' : ''
  const ink = head.color === 'ink' ? (bare ? inkEyes : dark ? '#000000' : '#FFFFFF')
    : paper ? '#1A1A1A' : 'light-dark(#FFFFFF, #1A1A1A)'
  const form = FORMS[head.form as keyof typeof FORMS] ?? FORMS.round
  const [fx, fy, size] = form.face
  const points = form.outline(head.seed)
  const outline = spline(points.map(([x, y]): Point => [512 + x * UNIT, 512 + y * UNIT])).d
  const s = UNIT * size, w = .15 * s * (compact ? 1.2 : 1), h = .38 * s
  const cx = 512 + fx * UNIT + (forward ? 0 : .3 * s)
  const cy = 512 + fy * UNIT + (forward ? 0 : -.28 * s)
  const eye = (side: number) => {
    const x = cx + side * .2 * s
    return `<rect x="${n(x - w / 2)}" y="${n(cy - h / 2)}" width="${n(w)}" height="${n(h)}" rx="${n(w / 2)}" transform="rotate(${forward ? 0 : -20} ${n(x)} ${n(cy)})"/>`
  }
  const drawn = `<path d="${outline}" fill="${fill}"${rim}/><g class="dh-face" fill="${ink}">${eye(-1)}${eye(1)}</g>`
  return {
    frame: dark ? '#000' : INK, panel, bare,
    body: bare ? `<g transform="${placing(points)}">${drawn}</g>` : drawn,
  }
}
