import assert from 'node:assert/strict'
import test from 'node:test'
import {
  noBotsYet,
  noteRoster,
  plainReason,
  rosterEmpty,
  rosterRead,
  staleNote,
} from '../src/shared/rosterNotice'

test('only words written for a person are shown as the reason', () => {
  for (const text of [
    'The gateway refused this sign-in. Sign in again.',
    'Check your network, then try again.',
  ])
    assert.equal(plainReason(text), text)
  for (const text of [
    undefined,
    '',
    'Offline.',
    'session not found',
    'connect ECONNREFUSED 127.0.0.1:9119',
    'HTTP 502 Bad gateway.',
    'Traceback (most recent call last).',
    '{"error":"no"} Failed.',
    'Closed with code 1006.',
    'Reconnecting to Studio.',
    'A ' + 'long '.repeat(60) + 'one.',
  ])
    assert.equal(plainReason(text), undefined, text)
})

test('old rows say since when, or that they are the last ones', () => {
  const at = new Date(2026, 7, 4, 9, 41).getTime()
  assert.equal(staleNote(false, at, at + 60_000), 'Can’t refresh bots. Showing the list from 9:41 AM.')
  assert.equal(
    staleNote(true, at, at + 86_400_000),
    'Waiting for your gateway. Showing the list from Yesterday.',
  )
  assert.equal(staleNote(true), 'Waiting for your gateway. Showing the last list.')
  noteRoster('one', at)
  assert.equal(rosterRead('one'), at)
  assert.equal(rosterRead('two'), undefined)
})

test('an empty list names its reason, and only when nothing else is listed', () => {
  const otto = { hidden: true },
    ivy = {},
    room = { members: ['otto', 'ivy'] }
  const list = (patch: Partial<Parameters<typeof rosterEmpty>[0]>) =>
    rosterEmpty({ bots: [ivy], others: 0, kind: 'all', activity: 'all', hiddenOpen: false, ...patch })
  assert.equal(list({}), undefined)
  assert.equal(list({ kind: 'groups' }), 'groups')
  assert.equal(list({ kind: 'groups', bots: [ivy, room] }), undefined)
  assert.equal(list({ kind: 'groups', activity: 'recent' }), undefined)
  assert.equal(list({ kind: 'groups', others: 1 }), undefined)
  assert.equal(list({ bots: [otto] }), 'hidden')
  assert.equal(list({ bots: [otto], hiddenOpen: true }), undefined)
  assert.equal(list({ bots: [otto, room] }), undefined)
  assert.equal(list({ bots: [otto, room], kind: 'bots' }), 'hidden')
  assert.equal(list({ bots: [otto, { ...room, hidden: true }] }), 'hidden')
  assert.equal(list({ bots: [otto], others: 2 }), undefined)
})

test('a gateway that answered with no bots is told apart from one that failed', () => {
  assert.equal(noBotsYet('No Bots are available on this OpenClaw gateway. Check your account access.'), true)
  assert.equal(noBotsYet('The gateway didn’t answer.'), false)
  assert.equal(noBotsYet(), false)
})
