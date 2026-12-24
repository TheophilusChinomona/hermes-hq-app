// Run from v2 with node --import tsx android/scripts/assets.mjs after artwork changes.
// Keep Android Studio and Gradle builds independent of Node.
import { Resvg } from '@resvg/resvg-js'
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs'
import { navigationArt, hqPlaces } from '../../src/navigationArt.ts'
import { synonyms, openClaw, moreTones } from '../../src/icons/catalog.ts'

const out = 'android/app/src/main'
mkdirSync(out + '/assets', {recursive:true})
mkdirSync(out + '/res/drawable-nodpi', {recursive:true})
for (const [name, target, width] of [['hq-dawn', 'dawn', 1080], ['hq-bot', 'hq_icon', 256]]) {
  const svg = readFileSync('assets/' + name + '.svg')
  const art = new Resvg(svg, {fitTo:{mode:'width',value:width},font:{loadSystemFonts:false}})
  writeFileSync(out + '/res/drawable-nodpi/' + target + '.png', art.render().asPng())
}
const ink = Object.fromEntries(Object.entries(moreTones).flatMap(([tone,ids]) => ids.map(id=>[id,tone])))
const shapes = Object.fromEntries(hqPlaces.map(id => [id, [false,true].map(selected =>
  navigationArt(id,selected).filter(p=>p.d).map(p=>[p.d,p.strokeWidth,p.transform]))]))
writeFileSync(out + '/assets/navigation.json',JSON.stringify({shapes,ink,synonyms,openClaw}))
copyFileSync('src/shared/hq2Guide.json', out + '/assets/guide.json')
for (const art of ['hq-art.json', 'hq-motion.json']) {
  copyFileSync('src/hq/heads/' + art, out + '/assets/' + art)
}
