// Draw the same paths as the Electron rail, at both Retina scales. Pack the
// selected poses into one 8 × 8 sheet per icon for TabMotion's tinted playback.
import { Resvg } from '@resvg/resvg-js'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { synonyms, openClaw, groups, moreTones, taskTones, tileTones, ideaTones } from '../src/icons/catalog.ts'
import { frameCount, hqPlaces, navigationArt } from '../src/navigationArt.ts'

const catalog = join(process.argv[2], 'App/Resources/Assets.xcassets')
function asset(name, size, content) {
  const folder = join(catalog, name + '.imageset')
  mkdirSync(folder, { recursive: true })
  const images = [2, 3].map((scale) => {
    const filename = name + '@' + scale + 'x.png'
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size * scale}" height="${size * scale}"
      viewBox="0 0 ${size} ${size}" color="black" fill-rule="evenodd" stroke-linejoin="round" stroke-linecap="round">${content}</svg>`
    writeFileSync(
      join(folder, filename),
      new Resvg(svg, { font: { loadSystemFonts: false } }).render().asPng(),
    )
    return { filename, idiom: 'universal', scale: scale + 'x' }
  })
  writeFileSync(
    join(folder, 'Contents.json'),
    JSON.stringify({ images, info: { author: 'xcode', version: 1 } }),
  )
}

function vector(id, selected, t = 0, running = false) {
  return navigationArt(id, selected, t, running)
    .filter((p) => p.d)
    .map(
      (p) =>
        `<path d="${p.d}" fill="${p.fill}" stroke="${p.stroke}" stroke-width="${p.strokeWidth}" transform="${p.transform}"/>`,
    )
    .join('')
}

// Generate Swift names and aliases from the same catalog used by the rail.
// Additional action symbols in the downloadable set are not tab destinations.
const destinationArt = new Set([...Object.values(synonyms), ...Object.values(openClaw)])
const places = hqPlaces.filter(
  (id) => destinationArt.has(id) || id === 'search' || id === 'apps' || (!Object.hasOwn(groups.Controls, id) && !Object.hasOwn(groups.Composer, id)),
)
const aliases = Object.entries({
  ...synonyms,
  ...Object.fromEntries(Object.entries(openClaw).map(([k, v]) => ['openclaw-' + k, v])),
})
const systemColor = (tone) => '.system' + tone[0].toUpperCase() + tone.slice(1)
const inkTable = (tones) =>
  Object.entries(tones)
    .map(([key, tone]) => `        "${key}": featureTint(${systemColor(tone)}),`)
    .join('\n')
const toneCases = Object.entries(moreTones).map(([tone, ids]) => {
  const cases = ids.map((id) => '.' + id).join(', ')
  return `        case ${cases}: ${systemColor(tone)}`
})
const catalogSource = `// Generated from src/icons/catalog.ts. Do not edit this archive copy.
import UIKit

@MainActor
enum HQNavigation: String, CaseIterable {
${places.map((id) => '    case ' + id).join('\n')}

    static let aliases: [String: HQNavigation] = [
${aliases.map(([key, id]) => '        "' + key + '": .' + id + ',').join('\n')}
    ]

    nonisolated static let taskTints: [String: UIColor] = [
${inkTable(taskTones)}
    ]
    static let tileTints: [String: UIColor] = [
${inkTable(tileTones)}
    ]
    static let ideaTints: [String: UIColor] = [
${inkTable(ideaTones)}
    ]

    var moreColor: UIColor {
        switch self {
${toneCases.join('\n')}
        default: .systemBlue
        }
    }
}
`
writeFileSync(join(process.argv[2], 'App/Root/HQNavigationCatalog.swift'), catalogSource)
for (const id of places) {
  const name = 'HQTab-' + id
  asset(name, 24, vector(id, false))
  asset(name + '-selected', 24, vector(id, true))
  const poses = Array.from({ length: frameCount }, (_, i) => {
    const x = 4 + (i % 8) * 32,
      y = 4 + Math.floor(i / 8) * 32
    return `<g transform="translate(${x} ${y})">${vector(id, true, i / (frameCount - 1))}</g>`
  })
  asset(name + '-motion', 256, poses.join(''))
}
asset('HQTab-jobs-running', 24, vector('jobs', false, 0, true))
