import assert from 'node:assert/strict'
import test from 'node:test'
import {
  builtInChanges,
  changesFor,
  fallbackLine,
  mergeChanges,
  releaseChanges,
  releasesUrl,
  tidyLine,
  versionWords,
} from '../src/shared/addOnNotes'
import { browserPlugin, pushPlugin, versionAtLeast, wantedBrowser, wantedPush } from '../src/shared/addOns'

const commits = (...subjects: string[]) => subjects.map((message) => ({ commit: { message } }))

test('built-in notes cover the version HQ asks for, newest first and once each', () => {
  for (const [plugin, wanted] of [
    [pushPlugin, wantedPush],
    [browserPlugin, wantedBrowser],
  ]) {
    const rows = builtInChanges(plugin, undefined, 100)
    assert.equal(rows[0].version, wanted)
    assert.equal(new Set(rows.map((row) => row.version)).size, rows.length)
    rows.slice(1).forEach((row, i) => assert(versionAtLeast(rows[i].version, row.version), row.version))
  }
  assert.deepEqual(
    builtInChanges(pushPlugin, '0.9.92').map((row) => row.version),
    ['0.9.94', '0.9.93'],
  )
  assert.deepEqual(builtInChanges(pushPlugin, wantedPush), [])
})

test('release commits become one line for each newer version', () => {
  const rows = releaseChanges(
    commits(
      'hermes-hq-push 0.9.98: fix a test',
      'hermes-hq-push 0.9.98: adds quiet hours (owner 2026-11-23); the app reads them',
      'hermes-hq-push 0.9.97 & hermes-hq-browser 3.14.0: works together (studio_exec only)',
      'hermes-hq-browser 3.13.9: not this one',
      'hermes-hq-push v0.9.96: \n\nbody',
      'hermes-hq-push 0.9.90: old',
      'Update readme: words',
      'hermes-hq-pushy 9.9.9: another add-on',
      'hermes-hq-push next: no version',
    ),
    pushPlugin,
    '0.9.95',
  )
  assert.deepEqual(rows, [
    { version: '0.9.98', line: 'Adds quiet hours' },
    { version: '0.9.97', line: 'Works together' },
  ])
  assert.deepEqual(
    releaseChanges(
      commits('Hermes-HQ-Push 0.9.97 & hermes-hq-browser 3.14.0: joint'),
      browserPlugin,
      '3.13.2',
    ),
    [{ version: '3.14.0', line: 'Joint' }],
  )
  for (const bad of [undefined, null, {}, { message: 'Rate limited' }, [null, 1, { commit: {} }]])
    assert.deepEqual(releaseChanges(bad, pushPlugin), [])
})

test('a commit line loses code names and stays short', () => {
  assert.equal(tidyLine('turned off entirely (tools hidden; pages too)'), 'Turned off entirely')
  assert.equal(tidyLine('reads `x` (hermes-hq-app#413) (issue #11) well'), 'Reads `x` well')
  const long = tidyLine('word '.repeat(60))
  assert(long.length <= 120 && long.endsWith('…'))
})

test('built-in words win over a commit’s, and newer releases still appear', () => {
  const rows = mergeChanges(
    [
      { version: '0.9.99', line: 'Next' },
      { version: '0.9.94', line: 'commit words' },
    ],
    pushPlugin,
    '0.9.93',
  )
  assert.deepEqual(
    rows.map((row) => row.version),
    ['0.9.99', '0.9.94'],
  )
  assert.notEqual(rows[1].line, 'commit words')
})

test('each add-on says its versions and falls back to a plain sentence', () => {
  const first = changesFor(pushPlugin, { setUp: true, bots: [] })
  assert.deepEqual([first.lines.length, first.loading, first.to], [5, true, wantedPush])
  assert.deepEqual(versionWords(first, true), { key: 'New · %@', values: [wantedPush] })
  const update = changesFor(pushPlugin, {
    from: '0.9.85',
    setUp: false,
    bots: ['Otto'],
    live: [{ version: '0.9.99', line: 'Next' }],
  })
  assert.deepEqual(
    [update.to, update.loading, versionWords(update, false)],
    ['0.9.99', false, { key: '%1$@ → %2$@', values: ['0.9.85', '0.9.99'] }],
  )
  const same = changesFor(pushPlugin, { from: wantedPush, setUp: false, bots: ['Otto'], live: [] })
  assert.deepEqual([same.lines, versionWords(same, false).key], [[], '%@ · newer build'])
  assert.match(fallbackLine(same, false), /remaining Bots/)
  assert.match(fallbackLine({ ...same, bots: [] }, false), /Reinstalls/)
  assert.equal(changesFor(browserPlugin, { from: 'abc1234', setUp: false, bots: [] }).from, undefined)
  assert.equal(new URL(releasesUrl(browserPlugin)).searchParams.get('path'), browserPlugin)
})
