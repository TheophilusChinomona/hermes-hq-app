import assert from 'node:assert/strict'
import test from 'node:test'
import { MicHold, offerHold, startsHold, takeHold } from '../src/shared/micHold'
import { memoRelease } from '../src/shared/voiceMemo'

const point = (type: string, clientX: number, clientY: number, pointerId = 1) =>
  Object.assign(new Event(type), { pointerId, clientX, clientY })
function press() {
  const window = new EventTarget()
  const hold = new MicHold({ pointerId: 1, clientX: 400, clientY: 300 }, window)
  const heard: string[] = []
  const follow = () =>
    hold.follow({
      move: (i) => heard.push('move ' + i),
      up: (i) => heard.push('up ' + i),
      lost: () => heard.push('lost'),
    })
  return { window, hold, heard, follow }
}

test('a press is followed over the whole window and ends once', () => {
  const { window, hold, heard, follow } = press()
  follow()
  window.dispatchEvent(point('pointermove', 390, 300))
  window.dispatchEvent(point('pointermove', 270, 300))
  window.dispatchEvent(point('pointermove', 395, 300))
  window.dispatchEvent(point('pointerup', 395, 300, 2))
  assert.equal(hold.down, true)
  window.dispatchEvent(point('pointerup', 395, 300))
  window.dispatchEvent(point('pointerup', 395, 300))
  window.dispatchEvent(new Event('blur'))
  assert.deepEqual(heard, ['move hold', 'move cancel', 'move hold', 'up hold'])
})
test('sliding up locks for good', () => {
  const { window, heard, follow } = press()
  follow()
  window.dispatchEvent(point('pointermove', 400, 220))
  window.dispatchEvent(point('pointermove', 100, 300))
  window.dispatchEvent(point('pointerup', 100, 300))
  assert.deepEqual(heard, ['move lock', 'up lock'])
  assert.equal(memoRelease('lock', 5000, true), 'locked')
})
test('a quick click goes on hands-free, a hold sends or stops for review', () => {
  assert.equal(memoRelease('hold', 200, true), 'locked')
  assert.equal(memoRelease('hold', 1500, true), 'send')
  assert.equal(memoRelease('hold', 1500, false), 'review')
  assert.equal(memoRelease('cancel', 1500, true), 'discard')
})
test('the recorder takes the press once, for its own chat, while it is fresh', () => {
  const { window, hold, heard, follow } = press()
  offerHold(hold, 'otto', 1000)
  assert.equal(takeHold('ivy', 1100), undefined)
  assert.equal(takeHold('otto', 1100), undefined, 'one offer is not kept for a later chat')
  offerHold(hold, 'otto', 1000)
  assert.equal(takeHold('otto', 7000), undefined)
  offerHold(hold, 'otto', 1000)
  assert.equal(takeHold('otto', 1100), hold)
  window.dispatchEvent(point('pointerup', 400, 300))
  follow()
  assert.deepEqual([hold.down, hold.intent, heard], [false, 'hold', []])
})
test('a press the system took before recording starts nothing', () => {
  const { window, hold } = press()
  window.dispatchEvent(new Event('blur'))
  assert.deepEqual([hold.down, hold.intent], [false, 'cancel'])
  const other = press()
  other.follow()
  other.window.dispatchEvent(point('pointercancel', 400, 300))
  assert.deepEqual(other.heard, ['lost'])
})
test('only a plain main-button press starts recording', () => {
  assert.equal(startsHold({ button: 0, isPrimary: true, ctrlKey: false }), true)
  for (const other of [{ button: 2 }, { isPrimary: false }, { ctrlKey: true }])
    assert.equal(startsHold({ button: 0, isPrimary: true, ctrlKey: false, ...other }), false)
})
