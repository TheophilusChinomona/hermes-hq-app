import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { editParams } from '../../../electron/profiles.ts'
import {
  FORMS,
  HEAD_KEY,
  HQ_FORMS,
  OFFERED_THEMES,
  PATTERNS,
  rollHead,
  seededRandom,
  storedHead,
} from '../../../src/hq/heads/head.ts'
import { toBot } from '../../../src/shared/identity.ts'

const [binary, ...devices] = process.argv.slice(2)
const input = binary + '.json'
assert.equal(HEAD_KEY, 'dispatch-head')
const profiles = ['default', '', 'Ivy', '  IVY ', 'studio-2', 'Lumière', '空', '🛰️']
const defaults = Object.fromEntries(profiles.map((name) => [name, storedHead(toBot({ name }).head)]))

// Use the Mac roster and gateway edit path, including a stale shape from an earlier preview.
function roundTrip(raw) {
  const row = {
    name: 'ivy',
    ui_meta: { [HEAD_KEY]: raw, 'hq-bot': { shape: 'blob' } },
    ui_meta_revisions: { [HEAD_KEY]: 3 },
  }
  const { head, headRevision } = toBot(row)
  assert.equal(headRevision, 3)
  const params = editParams(row, { head, headRevision })
  assert.equal(params.ui_meta_expected_revisions[HEAD_KEY], 3)
  return params.ui_meta[HEAD_KEY]
}

const rolls = Object.fromEntries(
  OFFERED_THEMES.map((theme) => {
    const random = seededRandom(128)
    return [theme, Array.from({ length: 6 }, () => roundTrip(rollHead(random, theme)))]
  }),
)
const legacy = [
  { shape: 'dome', headset: true },
  { v: 3, theme: 'dots', pattern: 'face', seed: 24 },
  { v: 4, theme: 'shape', mouth: 'smile', blush: true, tile: 'color' },
  { v: 5, theme: 'shape', tile: 'dark', color: 'butter', hat: 'halo' },
  { v: 6, theme: 'glyph', glyph: 'test 🧑🏽‍🚀' },
  ...['pill', 'blob', 'triangle', 'star'].map((form) => ({ theme: 'matrix', form, ears: 'headset' })),
  ...FORMS.map((form) => ({ v: 6, theme: 'shape', form })),
  ...PATTERNS.map((pattern) => ({ v: 6, theme: 'dots', pattern, eyes: false })),
  ...HQ_FORMS.map((form) => ({ v: 6, theme: 'hq', form, color: 'ink', accentDot: false })),
  { v: 6, theme: 'hq', form: 'unknown' },
]
writeFileSync(input, JSON.stringify({ defaults, rolls, legacy }))
for (const [index, device] of (devices.length ? devices : [null]).entries()) {
  const output = binary + '.' + index + '.json'
  if (device) execFileSync('xcrun', ['simctl', 'spawn', device, binary, input, output])
  else execFileSync(binary, [input, output])
  const { native, upgraded } = JSON.parse(readFileSync(output, 'utf8'))
  assert.deepEqual(upgraded, legacy.map(roundTrip))
  assert.deepEqual(native.map(roundTrip), native)
  const hq = native.filter((record) => record.theme === 'hq')
  assert.deepEqual(
    hq.map((record) => record.form),
    HQ_FORMS,
  )
  assert.deepEqual(new Set(hq.map((record) => record.accentDot)), new Set([true, false]))
  assert.deepEqual(new Set(native.map((record) => record.theme)), new Set(OFFERED_THEMES))
  console.log(
    `Verified ${OFFERED_THEMES.length} face themes, ${profiles.length} defaults, ${native.length} native saves and ${legacy.length} older records on ${device ?? 'macOS'}`,
  )
}
