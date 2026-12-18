// Stage masked and padded Dock art from the same licensed HQ assets used
// by the native build. Only the app process can install the resulting PNGs.
import { Resvg } from '@resvg/resvg-js'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { artwork, themes, tile } from './icon-art.mjs'

const choices = JSON.parse(readFileSync('src/shared/dockIcons.json', 'utf8'))
const out = 'dist/electron/dock'
mkdirSync(out, { recursive: true })
const render = (image, side) =>
  new Resvg(
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="' +
      side +
      '" height="' +
      side +
      '" viewBox="0 0 1024 1024">' +
      '<defs><clipPath id="mask">' +
      tile +
      '/></clipPath></defs>' +
      '<g clip-path="url(#mask)"><image x="99" y="98" width="826" height="826" xlink:href="data:image/png;base64,' +
      Buffer.from(image).toString('base64') +
      '"/></g></svg>',
  )
    .render()
    .asPng()
const common = createHash('sha256')
for (const src of ['scripts/build-dock-icons.mjs', 'scripts/icon-art.mjs', 'assets/hq-bot.svg'])
  common.update(readFileSync(src))
const stamp = join(out, 'build.json')
const previous = existsSync(stamp) ? JSON.parse(readFileSync(stamp, 'utf8')) : {}
const current = {}
for (const id of Object.keys(choices)) {
  const colors = themes[id === 'AppIcon' ? id : 'AppIcon-' + id]
  for (const look of ['light', 'dark']) {
    const key = id + '-' + look
    const png = colors ? undefined : readFileSync('assets/dock/' + key + '.png')
    const signature = common
      .copy()
      .update(key)
      .update(png || '')
      .digest('hex')
    current[key] = signature
    const full = join(out, key + '.png')
    const sample = join(out, key + '-small.png')
    if (previous[key] === signature && existsSync(full) && existsSync(sample)) continue
    const input = png || artwork(colors, look, 1024)
    writeFileSync(full, render(input, 1024))
    writeFileSync(sample, render(input, 128))
  }
}
writeFileSync(stamp, JSON.stringify(current))
