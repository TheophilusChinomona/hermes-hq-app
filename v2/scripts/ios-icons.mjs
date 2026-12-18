// Stage the HQ Bot family in a fresh native source archive before XcodeGen.
// Use the same vector face as package.mjs. iOS supplies the outer mask and rim.
import { themes, artwork } from './icon-art.mjs'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const resources = join(process.argv[2], 'App/Resources')
const catalog = join(resources, 'Assets.xcassets')
const readJSON = (path) => JSON.parse(readFileSync(path, 'utf8'))
const writeJSON = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2) + '\n')
const bundle = (id) => join(resources, id === 'AppIcon' ? '' : 'AppIcons', id + '.icon')
const suffixes = ['', '-Light', '-Dark']
const lookOf = (entry) => entry.appearances?.[0].value ?? 'light'
function fill(hex) {
  const rgb = hex.match(/../g).map((byte) => (parseInt(byte, 16) / 255).toFixed(5))
  return { solid: 'srgb:' + rgb.join(',') + ',1.00000' }
}

// Keep the old default as a selectable alternate, including both pinned looks.
// Its original documents provide the platform and glass settings for the family.
const halo = 'AppIcon-Halo'
for (const suffix of suffixes) {
  renameSync(bundle('AppIcon' + suffix), bundle(halo + suffix))
}
for (const suffix of [...suffixes.map((s) => s + '.appiconset'), '-Preview.imageset']) {
  renameSync(join(catalog, 'AppIcon' + suffix), join(catalog, halo + suffix))
}

for (const [id, colors] of Object.entries(themes)) {
  const layers = {}
  const pictures = {}
  for (const look of ['light', 'dark', 'tinted']) {
    layers[look] = artwork(colors, look, 1024, true)
    pictures[look] = artwork(colors, look, 1024)
  }
  for (const suffix of suffixes) {
    const pin = suffix.slice(1).toLowerCase()
    const dest = bundle(id + suffix)
    const doc = readJSON(join(bundle(halo + suffix), 'icon.json'))
    const layer = doc.groups[0].layers[0]
    layer.name = id
    mkdirSync(join(dest, 'Assets'), { recursive: true })
    for (const item of doc['fill-specializations']) {
      item.value = fill(colors[(pin || item.appearance) === 'dark' ? 1 : 0])
    }
    for (const item of layer['image-name-specializations']) {
      const look = item.appearance === 'tinted' ? 'tinted' : pin || item.appearance || 'light'
      item.value = look + '.png'
      writeFileSync(join(dest, 'Assets', item.value), layers[look])
    }
    writeJSON(join(dest, 'icon.json'), doc)
  }
  for (const suffix of [...suffixes.map((s) => s + '.appiconset'), '-Preview.imageset']) {
    const dest = join(catalog, id + suffix)
    mkdirSync(dest)
    const contents = readJSON(join(catalog, halo + suffix, 'Contents.json'))
    const pin = suffix.match(/^-(Light|Dark)\./)?.[1].toLowerCase()
    for (const item of contents.images) {
      const look = lookOf(item)
      item.filename = item.filename.replace(/^AppIcon/, id)
      writeFileSync(join(dest, item.filename), pictures[look === 'tinted' ? look : pin || look])
    }
    writeJSON(join(dest, 'Contents.json'), contents)
  }
}
const launch = join(catalog, 'LaunchIcon.imageset')
for (const item of readJSON(join(launch, 'Contents.json')).images) {
  writeFileSync(join(launch, item.filename), artwork(themes.AppIcon, lookOf(item), 96 * parseInt(item.scale)))
}
