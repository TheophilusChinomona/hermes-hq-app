import type { FaceActivity } from '../../shared/faceActivity'
import type { Head, HeadColor, HQForm } from './head'
import art from './hq-art.json' with { type: 'json' }

// The iOS renderer uses the same outlines, eye positions and gradient stops.
export const inkFill = 'light-dark(#000000, #ffffff)'
export const inkEyes = 'light-dark(#ffffff, #000000)'

const moreTone: Partial<Record<HeadColor, string>> = {
  lilac: '--more-indigo', sky: '--blue', teal: '--more-teal',
  grass: '--positive', peach: '--more-orange', pink: '--more-pink',
}

function palette(color: HeadColor) {
  const stops = art.palettes[color].map((light, i) => `light-dark(${light}, ${art.darkPalettes[color][i]})`)
  const tone = moreTone[color]
  if (tone) {
    // Match the live More icon tint. Exported SVGs without app tokens use the shared palette.
    const fallback = stops[1]
    const tint = `color-mix(in srgb, var(${tone}, ${fallback}) 88%, var(--text, ${fallback}))`
    stops[1] = stops[2] = tint
  }
  return stops
}

export function hqSwatch(color: HeadColor): string {
  const [top, mid, accent, base] = palette(color)
  return `linear-gradient(150deg, ${top}, ${mid} 32%, ${accent} 79%, ${base})`
}

export function hqMarkup(head: Head, id: string, size: number, front: boolean, pose?: FaceActivity): string {
  const form = art.forms[head.form as HQForm]
  const { eyeX, eyeY, eyeTilt, eyeScale, dotX, dotY } = form
  const monochrome = head.color === 'ink'
  const colors = palette(head.color)
  const [top, mid, accent, base] = colors
  const [, , , , dotTop, dotBase] = monochrome ? palette(form.inkAccent as HeadColor) : colors
  const eyes = monochrome ? inkEyes : head.color === 'paper' ? '#171520' : 'light-dark(#ffffff, #171520)'
  const fill = `url(#${id}body)`
  const outline = head.color === 'paper' ? ' stroke="#B8AD95" stroke-width="6"' : ''
  // Keep the same pair of capsule eyes through every activity. The neutral
  // position also anchors each eye's independent motion in the live view.
  // Sparkle's lower notches need more clearance when the eyes read down.
  const y = 'centerY' in form ? form.centerY : 506 + .69 * (eyeY - 447)
  const rest = !front && !pose
    ? `translate(${(eyeX - 506) / eyeScale} ${(eyeY - y) / eyeScale}) rotate(${eyeTilt}) `
    : ''
  const eye = (x: number) => `<rect x="-30" y="-68" width="60" height="136" rx="30" transform="${rest}translate(${x} 0)"/>`
  const dot = size >= 32 && head.accentDot === true
  const gradient = `<linearGradient id="${id}body" x1=".32" y1="0" x2=".85" y2="1">`
    + `<stop stop-color="${top}"/><stop offset=".32" stop-color="${mid}"/>`
    + `<stop offset=".79" stop-color="${accent}"/><stop offset="1" stop-color="${base}"/></linearGradient>`
  // Cut the gap out of the shell, so the very same picture works on a selected row or a plain background.
  const cutout = !dot ? '' : `<mask id="${id}gap" maskUnits="userSpaceOnUse" width="1024" height="1024">`
    + `<rect width="1024" height="1024" fill="white"/><circle cx="${dotX}" cy="${dotY}" r="83" fill="black"/></mask>`
    + `<linearGradient id="${id}dot" x1="0" y1=".2" x2="1" y2=".8"><stop stop-color="${dotTop}"/><stop offset="1" stop-color="${dotBase}"/></linearGradient>`
  // The app icon's face occupies a 638-unit square inside the 1024-unit frame.
  return `<defs>${gradient}${cutout}</defs><g transform="scale(${1024 / 638}) translate(-188 -192)">`
    + `<g class="dh-body"><g${dot ? ` mask="url(#${id}gap)"` : ''}>`
    + `<path class="dh-shell" d="${form.path}" transform="rotate(${form.rotation} 506 512)" fill="${fill}"${outline}/></g>`
    + `<g transform="translate(506 ${y}) scale(${eyeScale})">`
    + `<g class="dh-face" fill="${eyes}" style="--blink:-${(dotX * 53) % 5100}ms">${eye(-67.5)}${eye(67.5)}</g></g>`
    + (dot ? `<circle class="dh-accent" cx="${dotX}" cy="${dotY}" r="61" fill="url(#${id}dot)"/>` : '')
    + '</g></g>'
}
