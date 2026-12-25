import test from 'node:test'
import assert from 'node:assert/strict'
import { dropLiveChoices, liveChoices, renameLiveChoices, withLiveChoices } from '../src/shared/liveChoices'

const all = { auto: true, share: true, review: false }

test('answers are kept for one Bot and one voice provider, and asking again forgets only those', () => {
  const liveTalk = withLiveChoices({}, 'otto', 'gpt-live', all)
  assert.deepEqual(liveChoices({ liveTalk }, 'otto', 'gpt-live'), all)
  assert.equal(liveChoices({ liveTalk }, 'otto', 'grok-live'), undefined)
  assert.equal(liveChoices({ liveTalk }, 'ivy', 'gpt-live'), undefined)
  assert.equal(liveChoices({}, 'constructor', 'gpt-live'), undefined)
  const both = withLiveChoices({ liveTalk }, 'otto', 'grok-live', { ...all, auto: false })
  const again = withLiveChoices({ liveTalk: both }, 'otto', 'gpt-live')
  assert.equal(liveChoices({ liveTalk: again }, 'otto', 'gpt-live'), undefined)
  assert.equal(liveChoices({ liveTalk: again }, 'otto', 'grok-live')?.auto, false)
})

test('an unreadable answer is not consent', () => {
  for (const saved of [null, 'yes', { auto: 'true', share: true }, { auto: true }])
    assert.equal(
      liveChoices({ liveTalk: { otto: { 'gpt-live': saved } } as never }, 'otto', 'gpt-live'),
      undefined,
    )
})

test('a renamed Bot keeps its answers and a deleted one loses them', () => {
  const map = { otto: { 'gpt-live': all }, ivy: { 'gpt-live': { ...all, destination: 'otto' } } }
  const renamed = renameLiveChoices(map, 'otto', 'wren')
  assert.deepEqual(renamed, {
    wren: { 'gpt-live': all },
    ivy: { 'gpt-live': { ...all, destination: 'wren' } },
  })
  assert.deepEqual(Object.keys(dropLiveChoices(map, 'otto')), ['ivy'])
})
