import assert from 'node:assert/strict'
import test from 'node:test'
import { KeepAwake, replyCap } from '../electron/keepAwake'
import { awakeLevel } from '../src/shared/keepAwake'

function setup() {
  let next = 0
  const on = new Map<number, string>()
  const calls: string[] = []
  const awake = new KeepAwake({
    start: (kind) => {
      on.set(++next, kind)
      calls.push('start ' + kind)
      return next
    },
    stop: (id) => {
      calls.push('stop ' + on.get(id))
      on.delete(id)
    },
  })
  return { awake, calls, kinds: () => [...on.values()] }
}
const token = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')

test('the system is asked once per kind, while anyone still needs it', () => {
  const { awake, calls, kinds } = setup()
  awake.request('window:1:', { token: token(1), reason: 'screen', level: 'display' })
  awake.request('window:1:', { token: token(2), reason: 'reply', level: 'display' })
  awake.hold('phone:', 'app')
  assert.deepEqual(kinds(), ['prevent-display-sleep', 'prevent-app-suspension'])
  awake.request('window:1:', { token: token(1), reason: 'screen' })
  assert.equal(kinds().length, 2)
  awake.request('window:1:', { token: token(2), reason: 'reply' })
  awake.release('phone:')
  awake.release('phone:')
  assert.deepEqual(kinds(), [])
  assert.equal(calls.length, 4)
})
test('a lock lets the display sleep, a call goes on, and a closed window gives everything back', () => {
  const { awake, kinds } = setup()
  awake.request('window:1:', { token: token(1), reason: 'screen', level: 'display' })
  awake.request('window:12:', { token: token(1), reason: 'voice', level: 'app' })
  awake.locked(true)
  assert.deepEqual(kinds(), ['prevent-app-suspension'])
  awake.locked(false)
  assert.deepEqual(kinds().sort(), ['prevent-app-suspension', 'prevent-display-sleep'])
  awake.releaseAll('window:1:')
  assert.deepEqual(kinds(), ['prevent-app-suspension'])
  awake.releaseAll('window:12:')
  assert.deepEqual(kinds(), [])
})
test('one reply holds the display for ten minutes at most', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { awake, kinds } = setup()
  awake.request('window:1:', { token: token(1), reason: 'reply', level: 'display' })
  t.mock.timers.tick(replyCap - 1)
  assert.equal(kinds().length, 1)
  t.mock.timers.tick(1)
  assert.equal(kinds().length, 0)
})
test('an invalid or endless request holds nothing', () => {
  const { awake, kinds } = setup()
  for (const bad of [
    { token: 'x', reason: 'screen', level: 'display' },
    { token: token(1), reason: 'game', level: 'display' },
    { token: token(1), reason: 'screen', level: 'constructor' },
  ])
    assert.throws(() => awake.request('window:1:', bad as never), /Invalid/)
  assert.equal(kinds().length, 0)
  for (let i = 0; i < 32; i++) awake.request('window:1:', { token: token(i), reason: 'voice', level: 'app' })
  assert.throws(() => awake.request('window:1:', { token: token(40), reason: 'voice', level: 'app' }))
})
test('out of sight only sound keeps HQ running', () => {
  assert.equal(awakeLevel('screen', true), 'display')
  assert.equal(awakeLevel('screen', false), undefined)
  assert.equal(awakeLevel('reply', false), undefined)
  for (const reason of ['voice', 'note', 'microphone'] as const)
    assert.equal(awakeLevel(reason, false), 'app')
})
