import { matrixOutline, type Head } from './head'
import type { FaceActivity } from '../../shared/faceActivity'

// Each number is a row of lamps, most significant bit on the left. The 20 × 20
// masks are the traced silhouettes from native HQ, the 15 × 15 masks are the
// small marks used below 30 pt. Eye anchors use the smaller grid in both cases.
interface Silhouette {
  eyes: [number, number, number]
  small: number[]
  large: number[]
}

const outlines: Record<ReturnType<typeof matrixOutline>, Silhouette> = {
  round: {
    eyes: [6, 10, 6],
    small: [0x03e0, 0x0ff8, 0x1ffc, 0x3ffe, 0x3ffe, 0x7fff, 0x7fff, 0x7fff, 0x7fff, 0x7fff, 0x3ffe, 0x3ffe, 0x1ffc, 0x0ff8, 0x03e0],
    large: [0x01f80, 0x07fe0, 0x0fff0, 0x1fff8, 0x3fffc, 0x7fffe, 0x7fffe, 0xfffff, 0xfffff, 0xfffff, 0xfffff, 0xfffff, 0xfffff, 0x7fffe, 0x7fffe, 0x3fffc, 0x1fff8, 0x0fff0, 0x07fe0, 0x01f80],
  },
  square: {
    eyes: [6, 10, 6],
    small: [0x0000, 0x0ff8, 0x1ffc, 0x3ffe, 0x3ffe, 0x3ffe, 0x3ffe, 0x3ffe, 0x3ffe, 0x3ffe, 0x3ffe, 0x3ffe, 0x1ffc, 0x0ff8, 0x0000],
    large: [0x00000, 0x07fe0, 0x0fff0, 0x1fff8, 0x3fffc, 0x7fffe, 0x7fffe, 0x7fffe, 0x7fffe, 0x7fffe, 0x7fffe, 0x7fffe, 0x7fffe, 0x7fffe, 0x7fffe, 0x3fffc, 0x1fff8, 0x0fff0, 0x07fe0, 0x00000],
  },
  tall: {
    eyes: [5, 9, 7],
    small: [0x01c0, 0x07f0, 0x0ff8, 0x0ff8, 0x1ffc, 0x1ffc, 0x1ffc, 0x1ffc, 0x1ffc, 0x1ffc, 0x1ffc, 0x0ff8, 0x0ff8, 0x07f0, 0x01c0],
    large: [0x00f00, 0x03fc0, 0x07fe0, 0x0fff0, 0x0fff0, 0x1fff8, 0x1fff8, 0x1fff8, 0x1fff8, 0x1fff8, 0x1fff8, 0x1fff8, 0x1fff8, 0x1fff8, 0x1fff8, 0x0fff0, 0x0fff0, 0x07fe0, 0x03fc0, 0x00f00],
  },
  wide: {
    eyes: [5, 9, 6],
    small: [0x0000, 0x0000, 0x07f0, 0x1ffc, 0x3ffe, 0x3ffe, 0x7fff, 0x7fff, 0x7fff, 0x3ffe, 0x3ffe, 0x1ffc, 0x07f0, 0x0000, 0x0000],
    large: [0x00000, 0x00000, 0x00000, 0x07fe0, 0x1fff8, 0x3fffc, 0x7fffe, 0x7fffe, 0xfffff, 0xfffff, 0xfffff, 0xfffff, 0x7fffe, 0x7fffe, 0x3fffc, 0x1fff8, 0x07fe0, 0x00000, 0x00000, 0x00000],
  },
  pebble: {
    eyes: [6, 10, 6],
    small: [0x0000, 0x00f8, 0x03fe, 0x0ffe, 0x1fff, 0x3fff, 0x7fff, 0x7fff, 0x7fff, 0x7ffe, 0x7ffc, 0x3ff8, 0x1ff0, 0x07c0, 0x0000],
    large: [0x00000, 0x001e0, 0x00ff8, 0x03ffc, 0x0fffe, 0x1fffe, 0x3ffff, 0x7ffff, 0xfffff, 0xfffff, 0xfffff, 0xfffff, 0xffffe, 0xffffc, 0x7fff8, 0x3fff0, 0x1ffe0, 0x0ff80, 0x01e00, 0x00000],
  },
  cloud: {
    eyes: [6, 10, 7],
    small: [0x0000, 0x003c, 0x1c7e, 0x3efe, 0x7fff, 0x7fff, 0x7fff, 0x7fff, 0x7fff, 0x7fff, 0x7fff, 0x7fff, 0x3ffe, 0x0ff8, 0x0000],
    large: [0x00000, 0x00070, 0x000fc, 0x1e3fc, 0x3f7fe, 0x7fffe, 0xfffff, 0xfffff, 0xfffff, 0xfffff, 0xfffff, 0xfffff, 0xfffff, 0xfffff, 0xfffff, 0xfffff, 0x7fffe, 0x1fff8, 0x07fe0, 0x00000],
  },
  arch: {
    eyes: [6, 10, 7],
    small: [0x03e0, 0x0ff8, 0x1ffc, 0x1ffc, 0x3ffe, 0x3ffe, 0x3ffe, 0x3ffe, 0x3ffe, 0x3ffe, 0x3ffe, 0x3ffe, 0x3ffe, 0x3ffe, 0x1ffc],
    large: [0x01f80, 0x07fe0, 0x0fff0, 0x1fff8, 0x3fffc, 0x3fffc, 0x3fffc, 0x7fffe, 0x7fffe, 0x7fffe, 0x7fffe, 0x7fffe, 0x7fffe, 0x7fffe, 0x7fffe, 0x7fffe, 0x7fffe, 0x3fffc, 0x3fffc, 0x1fff8],
  },
  shield: {
    eyes: [6, 10, 5],
    small: [0x3ffe, 0x7fff, 0x7fff, 0x7fff, 0x7fff, 0x7fff, 0x7fff, 0x7fff, 0x3ffe, 0x3ffe, 0x1ffc, 0x0ff8, 0x07f0, 0x03e0, 0x01c0],
    large: [0x3fffc, 0x7fffe, 0xfffff, 0xfffff, 0xfffff, 0xfffff, 0xfffff, 0xfffff, 0xfffff, 0xfffff, 0x7fffe, 0x7fffe, 0x3fffc, 0x3fffc, 0x1fff8, 0x0fff0, 0x07fe0, 0x03fc0, 0x01f80, 0x00f00],
  },
  drop: {
    eyes: [5, 9, 9],
    small: [0x0080, 0x01c0, 0x03e0, 0x07f0, 0x0ff8, 0x1ffc, 0x3ffe, 0x3ffe, 0x7fff, 0x7fff, 0x7fff, 0x3ffe, 0x3ffe, 0x1ffc, 0x07f0],
    large: [0x00000, 0x00600, 0x00f00, 0x01f80, 0x07fe0, 0x0fff0, 0x0fff0, 0x1fff8, 0x3fffc, 0x7fffe, 0x7fffe, 0xfffff, 0xfffff, 0xfffff, 0x7fffe, 0x7fffe, 0x3fffc, 0x3fffc, 0x0fff0, 0x03fc0],
  },
  leaf: {
    eyes: [6, 10, 6],
    small: [0x0000, 0x01fe, 0x07fe, 0x0ffe, 0x1ffe, 0x1ffe, 0x3ffe, 0x3ffe, 0x3ffe, 0x3ffc, 0x3ffc, 0x3ff8, 0x3ff0, 0x3fc0, 0x0000],
    large: [0x00000, 0x007f8, 0x01ffc, 0x07ffe, 0x0fffe, 0x1fffe, 0x1fffe, 0x3fffe, 0x3fffe, 0x7fffe, 0x7fffe, 0x7fffc, 0x7fffc, 0x7fff8, 0x7fff8, 0x7fff0, 0x7ffe0, 0x3ff80, 0x1fe00, 0x00000],
  },
  hex: {
    eyes: [6, 10, 6],
    small: [0x0080, 0x03e0, 0x0ff8, 0x3ffe, 0x3ffe, 0x3ffe, 0x3ffe, 0x3ffe, 0x3ffe, 0x3ffe, 0x3ffe, 0x3ffe, 0x0ff8, 0x03e0, 0x0080],
    large: [0x00000, 0x00f00, 0x03fc0, 0x0fff0, 0x3fffc, 0x7fffe, 0x7fffe, 0x7fffe, 0x7fffe, 0x7fffe, 0x7fffe, 0x7fffe, 0x7fffe, 0x7fffe, 0x7fffe, 0x3fffc, 0x0fff0, 0x03fc0, 0x00f00, 0x00000],
  },
  octagon: {
    eyes: [6, 10, 7],
    small: [0x03e0, 0x07f0, 0x0ff8, 0x1ffc, 0x3ffe, 0x7fff, 0x7fff, 0x7fff, 0x7fff, 0x7fff, 0x3ffe, 0x1ffc, 0x0ff8, 0x07f0, 0x03e0],
    large: [0x01f80, 0x03fc0, 0x07fe0, 0x0fff0, 0x1fff8, 0x3fffc, 0x7fffe, 0xfffff, 0xfffff, 0xfffff, 0xfffff, 0xfffff, 0xfffff, 0x7fffe, 0x3fffc, 0x1fff8, 0x0fff0, 0x07fe0, 0x03fc0, 0x01f80],
  },
  heart: {
    eyes: [5, 9, 6],
    small: [0x0000, 0x1e3c, 0x3f7e, 0x7fff, 0x7fff, 0x7fff, 0x7fff, 0x3ffe, 0x3ffe, 0x1ffc, 0x0ff8, 0x07f0, 0x03e0, 0x01c0, 0x0080],
    large: [0x00000, 0x0e070, 0x3f9fc, 0x7fffe, 0xfffff, 0xfffff, 0xfffff, 0xfffff, 0xfffff, 0x7fffe, 0x7fffe, 0x3fffc, 0x1fff8, 0x0fff0, 0x0fff0, 0x07fe0, 0x01f80, 0x00f00, 0x00600, 0x00000],
  },
}

// Hold distinct looks when animation is disabled. Units are whole lamps on
// the 20 × 20 grid, with the lid position represented by the number of lit rows.
const gaze: Record<FaceActivity, [number, number, number]> = {
  thinking: [1, -1, 4], reading: [-1, 0, 3], searching: [0, 0, 5], running: [0, 1, 3],
  writing: [-1, 1, 3], browsing: [-1, 1, 4], messaging: [2, 0, 4], creating: [-1, -1, 4],
  replying: [0, 0, 4], asking: [1, 0, 5], success: [0, -1, 4], failure: [0, 1, 2],
}

// Animate only the light passing across the lamps. The grid and the eye cutouts
// are shared by the base colors and the flare, so the light cannot fill the eyes.
function effect(pose: FaceActivity): string {
  switch (pose) {
    case 'thinking':
      return '<circle class="dh-orbit" cx="10" cy="10" r="7.5" fill="none" stroke="currentColor" stroke-width="3" stroke-dasharray="8 42" stroke-linecap="round"/>'
    case 'searching':
      return '<path class="dh-orbit" d="M10 10L5 -2H11Z"/>'
    case 'reading':
      return '<rect class="dh-scan" y="-2" width="20" height="2"/>'
    case 'running':
      return '<path class="dh-rain" d="M1 -5v3M3 -14v5M5 -7v4M7 -18v6M9 -10v4M11 -6v3M13 -16v5M15 -8v4M17 -12v5M19 -18v3" stroke="currentColor"/>'
    case 'writing':
      return '<path class="dh-type" d="M4 12.5H16M5 14.5H15" stroke="currentColor" stroke-dasharray="22 22"/>'
    case 'browsing':
      return '<circle class="dh-cursor" cx="6" cy="13.5" r="2.5"/>'
    case 'messaging':
    case 'success':
      return `<circle class="dh-wave" cx="${pose === 'messaging' ? 2 : 10}" cy="10" r="10" fill="none" stroke="currentColor" stroke-width="2"/>`
    case 'creating':
      return '<path class="dh-twinkle" d="M6 4h0M14 5h0M4 10h0M17 12h0M8 15h0M13 16h0" stroke="currentColor" stroke-linecap="round" stroke-width="3"/>'
    default:
      return '<rect class="dh-pulse" width="20" height="20"/>'
  }
}

function smooth(x: number) {
  const t = Math.max(0, Math.min(1, x))
  return t*t*(3-2*t)
}

/** The same masks work against both palettes. Ink inverts on dark surfaces.
 * All color values come from the HQ palette, never interpolated profile text. */
export function matrixMarkup(head: Head, accent: string, id: string, size: number, forward: boolean, pose?: FaceActivity) {
  const shape = outlines[matrixOutline(head.form)]
  const small = size < 30
  const rows = small ? shape.small : shape.large
  const grid = rows.length
  const full = small ? .86 : .74 + .16 * smooth((44 - size / grid * 15) / 22)
  // Batch all the lamps into one path of round caps. No work per frame per LED.
  let lamps = ''
  for (let y = 0; y < grid; y++) {
    for (let x = 0; x < grid; x++) {
      if (rows[y] & (1 << (grid - x - 1))) lamps += `M${x+.5} ${y+.5}h0`
    }
  }
  const [left, right, line] = shape.eyes
  const [x, y, height] = pose ? gaze[pose] : [forward ? 0 : 1, 0, 4]
  const top = small ? line - 1 + Math.min(y, 0) : Math.round((line + .5)*4/3) + 2 - height + y
  const width = small ? 2 : 1
  const eye = (col: number) => {
    const start = small ? col + Math.min(x, 1) - (col === left ? 1 : 0) : Math.floor((col + .5)*4/3) + x
    return `<rect x="${start}" y="${top}" width="${width}" height="${small ? Math.max(1, height - 1) : height}"/>`
  }
  const ink = head.color === 'ink'
  const lit = ink ? 'light-dark(#212121,#eff0f0)'
    : `light-dark(oklch(from ${accent} clamp(.55,l,.64) max(.11,c) h),oklch(from ${accent} clamp(.68,l,.8) max(.11,c) h))`
  const dim = `color-mix(in oklab,${lit} ${small ? 85 : 12}%,light-dark(#bebebe,#535353))`
  const highlight = `color-mix(in oklab,${lit} 70%,white)`
  const hole = ink ? 'none' : 'light-dark(#1b1b23,transparent)'
  const flare = `color-mix(in oklab,${lit} 40%,light-dark(black,white))`
  const box = `maskUnits="userSpaceOnUse" x="0" y="0" width="${grid}" height="${grid}"`
  return `<g class="dh-body"><g transform="scale(${1024/grid})">
    <defs>
      <mask id="${id}led" ${box}><path d="${lamps}" stroke="#fff" stroke-linecap="round" stroke-width="${full}" fill="none"/></mask>
      <mask id="${id}eyes" ${box}>
        <rect width="${grid}" height="${grid}" fill="#fff"/>
        <g class="dh-slits" fill="#000">${eye(left)}${eye(right)}</g>
      </mask>
      <radialGradient id="${id}lamp" cx=".75" cy=".1" r="1.02">
        <stop offset=".6" stop-color="${lit}"/><stop offset=".97" stop-color="${dim}"/>
      </radialGradient>
      <radialGradient id="${id}hot" cx=".66" cy=".25" r=".31">
        <stop stop-color="${highlight}"/><stop offset="1" stop-color="${highlight}" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="${id}halo">
        <stop stop-color="${lit}" stop-opacity=".18"/><stop offset="1" stop-color="${lit}" stop-opacity="0"/>
      </radialGradient>
    </defs>
    <rect width="${grid}" height="${grid}" fill="url(#${id}halo)" opacity="var(--matrix-glow,0)"/>
    <g mask="url(#${id}led)">
      <rect width="${grid}" height="${grid}" fill="${hole}"/>
      <g mask="url(#${id}eyes)">
        <rect width="${grid}" height="${grid}" fill="url(#${id}lamp)"/>
        <rect class="dh-glint" width="${grid}" height="${grid}" fill="url(#${id}hot)"/>
        ${pose ? `<g class="dh-flare" transform="scale(${grid/20})" color="${flare}" fill="currentColor">${effect(pose)}</g>` : ''}
      </g>
    </g>
  </g></g>`
}
