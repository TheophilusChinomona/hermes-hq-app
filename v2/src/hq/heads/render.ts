// The v1 HQ artwork is drawn in the app icon's 1024-unit square. Keep the parts
// local and deterministic so the same seed gives the same picture on each device.
import type { FaceActivity } from '../../shared/faceActivity'
import { cleanGlyph, isEmoji, parseHead, seededRandom, defaultHead, type Head, type HeadColor } from './head'
import { FRAME, INK, PANEL, robotMarkup, TONES, type Tone } from './robot'
import { shapeParts } from './shapes'
import { hqMarkup } from './hq'
import art from './hq-art.json' with { type: 'json' }
import { matrixMarkup } from './matrix'

interface HeadOptions {
  pose?: FaceActivity
  front?: boolean
  size?: number
}

export function headInk(head: Head): string {
  if (head.color === 'ink') return INK
  if (head.color === 'paper') return TONES.paper.panel
  return TONES[head.color]?.accent ?? INK
}

const n = (value: number) => Math.round(value * 10) / 10
const TAU = Math.PI * 2

/** A head's frame and panel colours, its own defs and its drawing; a bare head (a shape with no board) has neither
 *  frame nor panel, and nothing clips it. */
interface Made { frame: string; panel: string; defs?: string; body: string; bare?: boolean }
/** The tile for the themes that offer Dark, Light or Color. A dark tile is lit from above. */
function ground(avatar: Head, tone: Tone, id: string) {
  if (avatar.tile === 'light') return { frame: INK, panel: '#F7F5F0', mark: INK, dark: false, defs: '' }
  if (avatar.tile === 'color') return { frame: INK, panel: tone.panel, mark: INK, dark: false, defs: '' }
  return { frame: '#000', panel: `url(#${id}k)`, mark: '#FFFFFF', dark: true, defs: `<radialGradient id="${id}k" cx=".5" cy=".12" r="1"><stop offset="0" stop-color="#2B2B33"/><stop offset=".6" stop-color="#121216"/><stop offset="1" stop-color="#08080A"/></radialGradient>` }
}

// Each Dots expression has an independently drawn 5×5 version for small avatars.
// The off lamps stay on the tile as the eyes and mouth move together.
function dots(avatar: Head, tone: Tone, id: string, small: boolean, pose?: FaceActivity): Made {
  const g = ground(avatar, tone, id)
  const mask = art.dots[avatar.pattern][small ? 'small' : 'large']
  const pitch = small ? 158 : 90, mid = (mask.length - 1) / 2
  const plain = avatar.color === 'ink' || avatar.color === 'paper'
  const accent = plain ? g.mark : g.dark ? tone.accent : tone.deep
  let dim = '', lit = '', hot = ''
  mask.forEach((row, r) => {
    for (let c = 0; c < row.length; c++) {
      const xy = `cx="${512 + (c - mid) * pitch}" cy="${512 + (r - mid) * pitch}"`
      if (row[c] === '.') {
        dim += `<circle ${xy} r="${n(pitch * .08)}"/>`
        continue
      }
      // Thinking ripples out from the middle. Replying raises each column in turn.
      const delay = pose === 'replying' ? c : Math.round(Math.hypot(c - mid, r - mid) * (small ? 2 : 1))
      const lamp = `<circle ${xy} r="${small ? 63 : 36.5}"${pose ? ` style="--i:${delay}"` : ''}/>`
      if (row[c] === 'o') hot += lamp
      else lit += lamp
    }
  })
  const glow = g.dark && !plain ? `<g fill="${accent}" filter="url(#${id}g)" opacity=".75">${hot}</g>` : ''
  const body = `<g fill="${g.mark}" opacity="${g.dark ? .16 : .13}">${dim}</g>`
    + `<g class="dh-face">${glow}<g class="dh-lamps" fill="${g.mark}">${lit}</g>`
    + `<g class="dh-lamps" fill="${accent}">${hot}</g></g>`
  return { frame: g.frame, panel: g.panel, defs: g.defs + `<filter id="${id}g" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="20"/></filter>`, body }
}

// ---- Orb: soft light in a glass ball -------------------------------------------------------------------
const NEIGHBOUR: Partial<Record<HeadColor, string[]>> = {
  ink: ['#2EC4B6', '#2770D9', '#795CDF'], mint: ['#078267', '#2770D9', '#D7F36B'], teal: ['#057E93', '#795CDF', '#6BF3C8'],
  sky: ['#2770D9', '#795CDF', '#22D8C8'], lilac: ['#795CDF', '#CC3582', '#2770D9'], pink: ['#CC3582', '#C15003', '#795CDF'],
  coral: ['#CD422C', '#C15003', '#CC3582'], peach: ['#C15003', '#CC3582', '#FF8A3D'], butter: ['#C15003', '#CC3582', '#FF8A3D'],
  paper: ['#D9D2C2', '#FFFFFF', '#A39A86'],
}
function orb(avatar: Head, tone: Tone, id: string, forward: boolean): Made {
  // A Shapes head's own colour, carried over to an orb, glows in its own shades.
  const g = ground(avatar, tone, id), random = seededRandom(avatar.seed), hues = NEIGHBOUR[avatar.color] ?? [tone.accent, tone.light, tone.deep]
  let blobs = ''
  // Two broad drifts of the neighbouring colours, placed opposite each other so they never turn to mud.
  const turn = random() * TAU
  for (let i = 0; i < 4; i++) {
    const angle = turn + i * TAU / 4 + (random() - .5) * .8, reach = 150 + random() * 130
    blobs += `<ellipse cx="${n(512 + Math.cos(angle) * reach)}" cy="${n(512 + Math.sin(angle) * reach)}" rx="${n(190 + random() * 90)}" ry="${n(140 + random() * 70)}" transform="rotate(${n(random() * 180)} 512 512)" fill="${hues[1 + i % 2]}" opacity=".9"/>`
  }
  const defs = g.defs + `<clipPath id="${id}c"><circle cx="512" cy="512" r="340"/></clipPath>`
    + `<filter id="${id}b" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="78"/></filter><filter id="${id}f" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="16"/></filter><filter id="${id}w" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="46"/></filter>`
    + `<radialGradient id="${id}e" cx=".4" cy=".34" r=".72"><stop offset=".62" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".5"/></radialGradient>`
    + `<radialGradient id="${id}r" cx=".36" cy=".3" r=".78"><stop offset=".8" stop-color="#FFF" stop-opacity="0"/><stop offset=".95" stop-color="#FFF" stop-opacity=".5"/><stop offset="1" stop-color="#FFF" stop-opacity=".1"/></radialGradient>`
  const eye = (fill: string, dy: number, opacity: number) => `<g fill="${fill}" opacity="${opacity}" transform="translate(0 ${dy})"><rect x="412" y="462" width="54" height="140" rx="27"/><rect x="558" y="462" width="54" height="140" rx="27"/></g>`
  const body = (g.dark
    ? `<circle cx="512" cy="512" r="350" fill="${hues[0]}" filter="url(#${id}w)" opacity=".6"/>`
    : `<ellipse cx="512" cy="892" rx="250" ry="30" fill="${INK}" filter="url(#${id}f)" opacity=".22"/>`)
    + `<g clip-path="url(#${id}c)"><rect width="1024" height="1024" fill="${hues[0]}"/><g filter="url(#${id}b)"><g class="dh-drift">${blobs}</g></g><circle cx="512" cy="512" r="340" fill="url(#${id}e)"/><circle cx="512" cy="512" r="340" fill="url(#${id}r)"/>`
    + `<ellipse cx="408" cy="330" rx="150" ry="74" transform="rotate(-30 408 330)" fill="#FFF" filter="url(#${id}f)" opacity=".85"/></g>`
    + `<ellipse cx="372" cy="322" rx="46" ry="26" transform="rotate(-30 372 322)" fill="#FFF" opacity=".95"/>`
    + (avatar.eyes ? `<g transform="translate(${forward ? 0 : 34} 0)"><g class="dh-face">${eye(INK, 10, .22)}${eye('#FFF', 0, 1)}</g></g>` : '')
  return { frame: g.frame, panel: g.panel, defs, body }
}

// ---- Pixel: a little 8-bit creature, built from parts the seed picks, with a proper ink outline --------
const BODIES: number[][] = [
  [2, 3, 4, 4, 4, 4, 4, 3], // round
  [3, 4, 4, 4, 4, 4, 4, 4], // ghost
  [3, 4, 4, 4, 4, 4, 3], // block
  [3, 4, 5, 5, 5, 5, 4], // wide
  [2, 3, 3, 3, 3, 3, 3, 3, 2], // tall
]
function pixel(avatar: Head, tone: Tone, id: string): Made {
  const g = ground(avatar, tone, id), random = seededRandom(avatar.seed), pick = (count: number) => Math.floor(random() * count)
  const size = 17, cell = 48, origin = 512 - size * cell / 2, mid = 8
  const on: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false))
  const put = (row: number, col: number) => { if (row >= 0 && row < size && col >= 0 && col <= mid) on[row][mid - col] = on[row][mid + col] = true }
  const body = BODIES[pick(BODIES.length)], top = 5, bottom = top + body.length - 1
  body.forEach((reach, i) => { for (let col = 0; col <= reach; col++) put(top + i, col) })
  const wide = body[1]
  switch (pick(5)) { // on top
    case 0: put(top - 1, 0); put(top - 2, 0); put(top - 3, 0); put(top - 3, 1); break // one antenna with a bulb
    case 1: put(top - 1, 2); put(top - 2, 3); put(top - 3, 3); break // two antennae
    case 2: put(top - 1, wide); put(top - 1, wide - 1); put(top - 2, wide); break // pointed ears
    case 3: put(top - 1, wide - 1); put(top - 1, wide - 2); put(top - 2, wide - 1); put(top - 2, wide - 2); break // round ears
  }
  const arm = top + 4, reach = body[4]
  switch (pick(4)) { // arms
    case 0: put(arm, reach + 1); put(arm, reach + 2); break
    case 1: put(arm, reach + 1); put(arm - 1, reach + 2); put(arm - 2, reach + 2); break
    case 2: put(arm, reach + 1); put(arm + 1, reach + 2); break
  }
  const feet = body[body.length - 1]
  switch (pick(4)) { // underneath
    case 0: put(bottom + 1, 1); put(bottom + 2, 1); put(bottom + 2, 2); break
    case 1: for (let col = 0; col <= feet; col += 2) put(bottom + 1, col); break
    case 2: put(bottom + 1, 0); put(bottom + 1, 2); put(bottom + 1, feet); put(bottom + 2, feet); break
    case 3: put(bottom + 1, 2); put(bottom + 1, 1); break
  }
  const ink = g.dark ? '#000' : INK, fill = tone.accent, eyeRow = top + 2, eyeCol = 2
  // Keep the same seed sequence as older Pixel designs.
  random()
  random()
  const belly = random() < .5
  let outline = '', cells = '', light = '', shade = '', tummy = ''
  const box = (col: number, row: number, w = 1, h = 1) => `M${origin + col * cell} ${origin + row * cell}h${cell * w}v${cell * h}h${-cell * w}z`
  const at = (row: number, col: number) => !!on[row]?.[col]
  for (let row = -1; row <= size; row++) for (let col = -1; col <= size; col++) {
    if (at(row, col)) {
      cells += box(col, row)
      const thick = (at(row, col - 1) && at(row, col + 1)) || (at(row - 1, col) && at(row + 1, col) && (at(row, col - 1) || at(row, col + 1)))
      if (!thick) continue
      if ((!at(row - 1, col) && at(row + 1, col)) || (!at(row, col - 1) && col < mid && at(row - 1, col))) light += box(col, row)
      else if ((!at(row + 1, col) && at(row - 1, col)) || (!at(row, col + 1) && col > mid)) shade += box(col, row)
      else if (belly && row > eyeRow + 2 && row < bottom && Math.abs(col - mid) <= 1) tummy += box(col, row)
    } else if ([-1, 0, 1].some(dy => [-1, 0, 1].some(dx => at(row + dy, col + dx)))) outline += box(col, row)
  }
  const eye = (col: number) => `<path d="${box(col, eyeRow, 1, 2)}" fill="${ink}"/><rect x="${origin + (col + 1) * cell - 25}" y="${origin + eyeRow * cell + 8}" width="17" height="17" fill="#FFF"/>`
  // Centre the creature on the tile whatever parts it has.
  const rows = on.map((line, row) => line.some(Boolean) ? row : -1).filter(row => row >= 0), lift = (size - 1 - rows[0] - rows[rows.length - 1]) * cell / 2
  return {
    frame: g.frame, panel: g.panel, defs: g.defs,
    body: `<g shape-rendering="crispEdges" transform="translate(0 ${n(lift)})">${g.dark ? '' : `<path d="${outline}" fill="${ink}"/>`}<path d="${cells}" fill="${fill}"/><path d="${light}" fill="${tone.light}" opacity=".62"/><path d="${shade}" fill="${tone.deep}"/><path d="${tummy}" fill="${tone.light}" opacity=".7"/>`
      + `<g class="dh-face">${eye(mid - eyeCol)}${eye(mid + eyeCol)}</g></g>`,
  }
}

// ---- Emoji: anything at all, on a glossy tile ----------------------------------------------------------
function glyph(avatar: Head, tone: Tone, id: string): Made {
  const g = ground(avatar, tone, id), text = cleanGlyph(avatar.glyph), emoji = isEmoji(text)
  const top = avatar.tile === 'color' ? tone.light : '#FFFFFF', bottom = avatar.tile === 'color' ? tone.accent : '#E9E4D8'
  const defs = g.defs + `<linearGradient id="${id}t" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/></linearGradient><filter id="${id}s" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="18"/></filter>`
  const body = (g.dark ? '' : `<rect width="1024" height="1024" fill="url(#${id}t)"/>`)
    + `<ellipse cx="512" cy="838" rx="220" ry="26" fill="#000" filter="url(#${id}s)" opacity="${g.dark ? .6 : .2}"/>`
    + '<g class="dh-body">' + (emoji
      ? `<text x="512" y="500" text-anchor="middle" dominant-baseline="central" font-size="520">${escapeText(text)}</text>`
      : `<text x="512" y="524" text-anchor="middle" dominant-baseline="central" font-family="ui-rounded,-apple-system,system-ui,sans-serif" font-weight="800" font-size="${[...text].length > 1 ? 400 : 560}" letter-spacing="-12" fill="${g.dark ? (avatar.color === 'ink' ? '#FFF' : tone.accent) : INK}">${escapeText(text)}</text>`) + '</g>'
  return { frame: g.frame, panel: g.panel, defs, body }
}

const escapeText = (text: string) => text.replace(/[&<>"']/g, character => `&#${character.charCodeAt(0)};`)

/**
 * The only entry point for the SVG fragments. Revalidate all fields even for
 * drafts and offline caches. No profile text except the escaped glyph is used.
 * React supplies a stable instance ID to keep local gradients and clips distinct.
 */
export function headMarkup(raw: Head, instance: string, { size = 36, pose, front }: HeadOptions = {}): string {
  const parsed = parseHead(raw)
  const head = parsed && parsed.theme !== 'persona' ? parsed : defaultHead('default')
  const id = 'dh' + instance.replace(/[^a-z0-9_-]/gi, '') + '-'
  const tone = TONES[head.color]
  const forward = !!front || !!pose
  const compact = size < 64
  if (head.theme === 'hq') return hqMarkup(head, id, size, !!front, pose)
  if (head.theme === 'matrix') return matrixMarkup(head, tone.accent, id, size, forward, pose)
  const made: Made = head.theme === 'dots' ? dots(head, tone, id, compact, pose)
    : head.theme === 'orb' ? orb(head, tone, id, forward)
    : head.theme === 'pixel' ? pixel(head, tone, id)
    : head.theme === 'glyph' ? glyph(head, tone, id)
    : head.theme === 'shape' ? shapeParts(head, tone, compact, forward)
    : { frame: INK, panel: tone.panel, body: robotMarkup(head, tone, id + 'r', forward) }
  const body = head.theme === 'robot' || head.theme === 'glyph' ? made.body : `<g class="dh-body">${made.body}</g>`
  return made.bare ? body : `<defs><clipPath id="${id}p"><path d="${PANEL}"/></clipPath>${made.defs ?? ''}</defs>`
    + `<path d="${FRAME}" fill="${made.frame}"/><path d="${PANEL}" fill="${made.panel}"/><g clip-path="url(#${id}p)">${body}</g>`
}

export function headSvg(head: Head, options: HeadOptions = {}): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">${headMarkup(head, 'picture', { size: 288, ...options })}</svg>`
}
