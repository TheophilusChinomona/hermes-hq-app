// Shared source artwork for the Mac Dock and iOS icon catalog.
import { readFileSync } from 'node:fs'
import { Resvg } from '@resvg/resvg-js'
import { PNG } from 'pngjs'
const source = readFileSync(new URL('../assets/hq-bot.svg', import.meta.url), 'utf8')
const [definitions] = source.match(/<defs>[\s\S]*?<\/defs>/)
const [face] = source.match(/<g filter="url\(#lift\)">[\s\S]*<\/g>/)
export const [tile] = source.match(/<path d="[^"]+"/)

// Light and dark grounds, four petal stops and two dot stops. The primary uses
// the original petal and dot directly from the desktop artwork.
export const themes = {
  AppIcon: ['f4efff', '1b1920'],
  'AppIcon-Lagoon': ['eaf5ff', '0b1a32', 'bcfaff', '62d8ff', '3786ff', '374add', 'fff9be', 'ffc542'],
  'AppIcon-Mint': ['e6faf3', '0a2424', 'caffdf', '66edbd', '18c39f', '008778', 'fff4bf', 'ff9065'],
  'AppIcon-Ember': ['fff1df', '2a1819', 'fff5ac', 'ffbb62', 'ff7148', 'df3951', 'b9f9ff', '50cfff'],
  'AppIcon-Rose': ['ffedf3', '291525', 'ffe3f1', 'ff9acc', 'f85891', 'cc397d', 'fffbc2', 'ffd143'],
  'AppIcon-Slate': ['edf0f5', '15181e', 'ffffff', 'd6dfea', '929fb5', '68768d', 'dbffde', '59ed97'],
}

function svg(body, size = 1024) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="99 98 826 826">${body}</svg>`
}

export function artwork(colors, look, size, layer = false) {
  const tinted = look === 'tinted'
  const light = look === 'light'
  const ground = tinted ? '000000' : colors[light ? 0 : 1]
  let defs = definitions
  for (const [i, color] of colors.slice(2).entries()) {
    const original = ['eee6ff', 'c4a6ff', 'a678ff', '8861dc', 'ffcaed', 'fb50ac'][i]
    defs = defs.replace('#' + original, '#' + color)
  }
  let body = face.replace('#16141a', '#' + ground)
  if (light) defs = defs.replace('flood-opacity=".48"', 'flood-opacity=".15"')
  if (tinted) {
    // Cut the eyes and the space around the dot out of the glass layer.
    const stencil = face
      .replace(' filter="url(#lift)"', '')
      .replace('url(#petal)', 'white')
      .replace('#171520', 'black')
      .replace('#16141a', 'black')
      .replace('url(#warm)', 'white')
    defs = `<defs><mask id="mark">${stencil}</mask></defs>`
    body = '<rect width="1024" height="1024" fill="white" mask="url(#mark)"/>'
  }
  if (!layer) body = `<rect width="1024" height="1024" fill="#${ground}"/>` + body
  // LaunchIcon is also used directly on the welcome and account screens.
  if (size < 1024) {
    defs += `<clipPath id="tile">${tile}/></clipPath>`
    body = `<g clip-path="url(#tile)">${body}</g>`
  }
  const rendered = new Resvg(svg(defs + body, size)).render()
  if (layer || size < 1024) return rendered.asPng()
  // App Store fallback icons must be opaque RGB, including the corners.
  return PNG.sync.write({ width: size, height: size, data: rendered.pixels }, { colorType: 2 })
}
