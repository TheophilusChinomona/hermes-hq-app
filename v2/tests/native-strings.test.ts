import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import own from '../electron/nativeStrings.json'
import catalog from '../src/shared/chinese.json'
// @ts-expect-error Build scripts are plain JavaScript.
import { nativeStrings, stringFlags, translated, writeStrings } from '../scripts/native-strings.mjs'
// @ts-expect-error Build scripts are plain JavaScript.
import { compileWidgets, widgetSources } from '../scripts/build-mac-widgets.mjs'
// @ts-expect-error Build scripts are plain JavaScript.
import { shareSources } from '../scripts/build-mac-share.mjs'

const table = (path: string) =>
  JSON.parse(
    execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', path], { encoding: 'utf8' }),
  ) as Record<string, string>
/** Words in the source that the compiler was not told to look up. */
function untold(files: string[], keys: string[]) {
  const known = new Set(keys.map((key) => key.replace(/%(?:\d+\$)?(?:lld|@)/g, '%')))
  return files
    .flatMap((file) =>
      readFileSync(file, 'utf8')
        .split('\n')
        .filter((line) => !/^\s*\/\//.test(line))
        .flatMap((line) =>
          [...line.matchAll(/"((?:\\\([^)]*\)|[^"\\])*)"/g)].map((found) =>
            found[1].replace(/\\\([^)]*\)/g, '%'),
          ),
        ),
    )
    .filter(
      (text) =>
        /^(?:% · |· % )?[A-Z][a-z’]+[ .…]/.test(text) &&
        !/^Bundle |^Library\//.test(text) &&
        !known.has(text),
    )
}

test('a string without both translations, or with a different blank, stops the build', () => {
  assert.throws(() => translated(['Nobody translated this']), /Nobody translated this/)
  assert.throws(() => translated([]))
  for (const [key, pair] of Object.entries(own)) {
    assert.equal(translated([key])[0].length, 3, key)
    assert.equal(pair.length, 2)
    assert.equal(Object.hasOwn(catalog, key), false, 'kept once: ' + key)
  }
})
test(
  'every word in the share sheet and the widgets has Simplified and Traditional Chinese',
  { skip: process.platform !== 'darwin', timeout: 300_000 },
  (t) => {
    const root = mkdtempSync(join(tmpdir(), 'hq-strings-'))
    t.after(() => rmSync(root, { recursive: true, force: true }))
    const files = shareSources.map((name: string) => join('electron', name)),
      strings = join(root, 'share')
    mkdirSync(strings)
    execFileSync(
      '/usr/bin/xcrun',
      [
        'swiftc',
        '-parse-as-library',
        '-emit-library',
        '-module-name',
        'HQBotShare',
        '-application-extension',
        '-target',
        (process.arch === 'arm64' ? 'arm64' : 'x86_64') + '-apple-macosx13.0',
        ...stringFlags(strings),
        ...files,
        '-o',
        join(root, 'share.dylib'),
      ],
      { stdio: 'pipe' },
    )
    const keys: string[] = nativeStrings(strings)
    assert.ok(keys.includes('Send to %@') && keys.includes('Enter a shorter message or share fewer items.'))
    assert.deepEqual(untold(files, keys), [])
    writeStrings(join(root, 'Resources'), strings)
    const share = ['en', 'zh-Hans', 'zh-Hant'].map((language) =>
      table(join(root, 'Resources', language + '.lproj/Localizable.strings')),
    )
    for (const key of keys) assert.ok(share[0][key] === key && share[1][key] !== key && share[2][key], key)
    assert.deepEqual(
      share.map((rows) => rows['Send']),
      ['Send', '发送', '傳送'],
    )

    const extension = join(root, 'HQBotWidgets.appex'),
      resources = join(extension, 'Contents/Resources')
    compileWidgets(extension, { bundleID: 'com.example.hq', productName: 'HQ', version: '1.0' })
    assert.deepEqual(
      readdirSync(resources)
        .filter((name) => name.endsWith('.lproj'))
        .sort(),
      ['en.lproj', 'zh-Hans.lproj', 'zh-Hant.lproj'],
    )
    const widgets = table(join(resources, 'zh-Hant.lproj/Localizable.strings'))
    assert.equal(widgets['Waiting on You'], '等你處理')
    assert.equal(widgets['+%lld more'], '還有 %lld 項')
    assert.deepEqual(
      untold(
        widgetSources.map((name: string) => join('electron/widgets', name)),
        Object.keys(widgets),
      ),
      [],
    )
  },
)
