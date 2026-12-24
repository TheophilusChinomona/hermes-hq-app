// Run from v2 with node --import tsx android/scripts/dock.mjs.
// Use the same 64 selected poses as scripts/ios-navigation.mjs. The Android
// renderer crops and tints one cell at a time, at the current display density.
import { Resvg } from '@resvg/resvg-js'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { groups, openClaw, synonyms } from '../../src/icons/catalog.ts'
import { duration, frameCount, hqPlaces, navigationArt } from '../../src/navigationArt.ts'

const folder = 'android/app/src/main/assets/tab-motion'
const destinations = new Set([...Object.values(synonyms), ...Object.values(openClaw), 'apps', 'search'])
const icons = hqPlaces.filter(
  (id) => destinations.has(id) || (!Object.hasOwn(groups.Controls, id) && !Object.hasOwn(groups.Composer, id)),
)
if (frameCount !== 64 || Math.round(duration * 1000) !== 1067) {
  throw Error('Update the Android tab motion timing and grid before exporting.')
}
mkdirSync(folder, { recursive: true })
for (const id of icons) {
  const cells = Array.from({ length: frameCount }, (_, index) => {
    const paths = navigationArt(id, true, index / (frameCount - 1))
      .filter((p) => p.d)
      .map(
        (p) =>
          `<path d="${p.d}" stroke="${p.stroke}" fill="${p.fill}" stroke-width="${p.strokeWidth}" transform="${p.transform}"/>`,
      )
    if (!paths.length) throw Error('Missing frame for ' + id)
    return `<g transform="translate(${4 + 32 * (index % 8)} ${4 + 32 * Math.floor(index / 8)})">${paths.join('')}</g>`
  })
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="768" height="768" viewBox="0 0 256 256"
    color="black" fill-rule="evenodd" stroke-linejoin="round" stroke-linecap="round">${cells.join('')}</svg>`
  writeFileSync(join(folder, id + '.png'), new Resvg(svg, { font: { loadSystemFonts: false } }).render().asPng())
}
console.log('Exported Android tab motion for', icons.length, 'destinations.')
