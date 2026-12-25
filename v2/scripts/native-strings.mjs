import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'))
// The app's own Chinese, and the strings that only the extensions show.
const catalog = { ...read('../src/shared/chinese.json'), ...read('../electron/nativeStrings.json') }
const holes = (text) =>
  (text.match(/%(?:\d+\$)?(?:lld|@)/g) ?? [])
    .map((hole) => hole.replace(/\d+\$/, ''))
    .sort()
    .join()

/** The compiler writes down every string it will look up. `folder` must exist. */
export const stringFlags = (folder) => ['-emit-localized-strings', '-emit-localized-strings-path', folder]

/** Those strings, without the ones that only carry a name. */
export function nativeStrings(folder) {
  const keys = new Set()
  for (const name of readdirSync(folder).filter((name) => name.endsWith('.stringsdata')))
    for (const row of JSON.parse(readFileSync(join(folder, name), 'utf8')).tables?.Localizable ?? [])
      if (/\p{L}/u.test(row.key.replace(/%(?:\d+\$)?(?:lld|@)/g, ''))) keys.add(row.key)
  return [...keys].sort()
}

/** Each string with its Simplified and Traditional Chinese. A missing one stops the build. */
export function translated(keys) {
  if (!keys.length) throw Error('The compiler wrote down no strings.')
  const missing = keys.filter((key) => {
    const pair = catalog[key]
    return (
      !Array.isArray(pair) ||
      pair.length !== 2 ||
      pair.some((text) => !text?.trim() || holes(text) !== holes(key))
    )
  })
  if (missing.length)
    throw Error('Translate these in electron/nativeStrings.json: ' + JSON.stringify(missing))
  return keys.map((key) => [key, ...catalog[key]])
}

/** Puts the three languages in an extension's Resources. macOS picks one, as it does for HQ. */
export function writeStrings(resources, folder) {
  const rows = translated(nativeStrings(folder))
  for (const [at, language] of ['en', 'zh-Hans', 'zh-Hant'].entries()) {
    mkdirSync(join(resources, language + '.lproj'), { recursive: true })
    const table = execFileSync('/usr/bin/plutil', ['-convert', 'binary1', '-o', '-', '-'], {
      input: JSON.stringify(Object.fromEntries(rows.map((row) => [row[0], row[at]]))),
    })
    writeFileSync(join(resources, language + '.lproj', 'Localizable.strings'), table)
  }
}
