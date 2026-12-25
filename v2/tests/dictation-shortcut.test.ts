import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { readBackup, writeBackup, chooseBackup } from '../src/shared/backup'
import {
  defaultDictationKey,
  dictationShortcut,
  matchesDictationKey,
  recordDictationKey,
  shortcutConflict,
} from '../src/shared/dictationShortcut'
import { goCommands } from '../electron/desktopMenu'
import { chatMenuItems } from '../src/shared/chatMenu'
import { allowedSetting } from '../src/shared/sync'

const key = { code: 'KeyD', key: 'd', shiftKey: false, ctrlKey: false, altKey: false, metaKey: false }

test('Mac dictation preserves v1 flags, case, Off and both old desktop presets', () => {
  assert.equal(defaultDictationKey, '1179648:d')
  assert.equal(dictationShortcut(undefined, true)?.display, '⇧ ⌘ D')
  assert.equal(dictationShortcut(undefined, false), undefined)
  assert.equal(dictationShortcut('', true), undefined)
  assert.equal(dictationShortcut('KeyD', true)?.display, '⌃ ⌘ D')
  assert.equal(dictationShortcut('KeyM', false)?.display, 'Ctrl Alt M')
  assert.equal(dictationShortcut('1310720:M', true)?.value, 'KeyM')
  assert.equal(dictationShortcut('524288::', true)?.display, '⌥ :')
  assert.equal(dictationShortcut('262144:É', true)?.aria, 'Control+É')
  const option = recordDictationKey({ ...key, key: '∂', altKey: true })!
  assert.equal(option.display, '⌥ D')
  assert.ok(matchesDictationKey({ ...key, altKey: true }, option))
  assert.ok(!matchesDictationKey({ ...key, altKey: true, ctrlKey: true }, option))
  assert.ok(
    matchesDictationKey(
      { ...key, metaKey: true, shiftKey: true, key: 'D' },
      dictationShortcut(undefined, true)!,
    ),
  )
  assert.ok(!matchesDictationKey({ ...key, metaKey: true }, dictationShortcut(undefined, true)!))
  assert.ok(
    matchesDictationKey({ ...key, key: 'δ', metaKey: true, ctrlKey: true }, dictationShortcut('KeyD', true)!),
  )
  for (const invalid of [
    '17:d',
    '0:d',
    '131072:d',
    '262144: ',
    '262144:\u200b',
    '262144:\u0000',
    '262144:aa',
    '262144:Enter',
    '9999999:d',
    'KeyZ',
    '262144:\ud800',
    '262144:\n',
  ])
    assert.equal(dictationShortcut(invalid, true), undefined)
})

test('native app and text editing commands cannot be recorded or imported for dictation', () => {
  for (const [flags, keys] of [
    [1048576, 'abcfghiklmnoqrtvwxz,/[]0=+-123456789'],
    [1179648, 'aefgklmnprtuwz,/?[]{}+=-0345'],
    [1310720, 'aeflqs'],
    [1572864, 'bghmnwi'],
    [1703936, 'nv'],
  ] as const) {
    for (const letter of keys) {
      const value = flags + ':' + letter
      assert.equal(dictationShortcut(value, true), undefined, value)
      assert.throws(() => readBackup(JSON.stringify({ 'hqn.dictationShortcut': value }), []))
    }
  }
  assert.equal(shortcutConflict(recordDictationKey({ ...key, key: 'C', metaKey: true })!), 'Copy')
  assert.equal(recordDictationKey({ ...key, shiftKey: true }), undefined)
})

test('every key of the app’s own menus is refused, and an older ⌃⌘M says what else it does', () => {
  const flags: Record<string, number> = {
    CmdOrCtrl: 1 << 20,
    Command: 1 << 20,
    Control: 1 << 18,
    Shift: 1 << 17,
    Alt: 1 << 19,
  }
  const talk = chatMenuItems(undefined, 'live').flat(),
    go = goCommands({ places: [], ready: true, canUseFavorites: true, terminal: true }, () => {})
  const main = [
    ...readFileSync(new URL('../electron/main.ts', import.meta.url), 'utf8').matchAll(
      /'((?:CmdOrCtrl|Command|Control)\+[^']+)'/g,
    ),
  ].map((m) => ({ accelerator: m[1] }))
  const keys = [...talk, ...go, ...main].flatMap(({ accelerator }) => {
    const parts = String(accelerator ?? '')
      .replace(/\+\+$/, '+Plus')
      .split('+')
    const key = parts.pop()!.replace('Plus', '+').toLowerCase()
    return key.length === 1
      ? [{ accelerator, flags: parts.reduce((sum, part) => sum + flags[part], 0), key }]
      : []
  })
  assert(keys.length > 30)
  for (const { accelerator, flags, key } of keys) {
    const value = flags === 1310720 && key === 'm' ? 'KeyM' : flags + ':' + key
    assert.ok(shortcutConflict({ flags, key, value, display: '', aria: '' }), String(accelerator))
  }
  const older = dictationShortcut('KeyM', true)!
  assert.equal(shortcutConflict(older), 'Choose Model')
  assert.equal(shortcutConflict(dictationShortcut('KeyM', false)!), 'Choose Model')
  assert.equal(shortcutConflict(dictationShortcut('KeyD', true)!), undefined)
})

test('a v1 shortcut is a separately reviewed local backup field, never a synced control', () => {
  const backup = readBackup('{"hqn.tabOrder":["favorites"],"hqn.dictationShortcut":"1310720:k"}', [])
  assert.equal(backup.ignored, 0)
  assert.equal(chooseBackup({}, backup, ['destinations']).dictationKey, undefined)
  const choice = chooseBackup({}, backup, ['shortcut'])
  assert.deepEqual(choice, { dictationKey: '1310720:k' })
  assert.deepEqual(readBackup(writeBackup(choice, []), []).shortcut, choice)
  assert.deepEqual(readBackup('{"hqn.dictationShortcut":""}', []).shortcut, { dictationKey: '' })
  const invalid = readBackup('{"hqn.tabOrder":["favorites"],"hqn.dictationShortcut":"1048576:c"}', [])
  assert.equal(invalid.shortcut, undefined)
  assert.equal(invalid.ignored, 1)
  assert.equal(allowedSetting('hqn.dictationShortcut'), false)
  assert.equal(allowedSetting('dictationKey'), false)
})
