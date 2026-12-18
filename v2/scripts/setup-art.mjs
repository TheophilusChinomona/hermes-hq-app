// Keep one piece of launch art for Electron and both native targets. Render
// once for the asset catalog so it needs neither a WebView nor a network.
import { Resvg } from '@resvg/resvg-js'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const folder = join(process.argv[2], 'App/Resources/Assets.xcassets/HQDawn.imageset')
mkdirSync(folder, { recursive: true })
const source = readFileSync(new URL('../assets/hq-dawn.svg', import.meta.url))
const filename = 'HQDawn.png'
const image = new Resvg(source, { fitTo: { mode: 'width', value: 1600 }, font: { loadSystemFonts: false } })
writeFileSync(join(folder, filename), image.render().asPng())
writeFileSync(
  join(folder, 'Contents.json'),
  JSON.stringify({ images: [{ filename, idiom: 'universal' }], info: { version: 1, author: 'xcode' } }),
)
