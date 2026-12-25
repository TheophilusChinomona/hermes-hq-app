import test from 'node:test'
import assert from 'node:assert/strict'
import { openRequests, otherRequests, unopenedRequests, waitingChats } from '../src/components/quick/requests'
import { allowsQuery } from '../src/shared/readOnly'

const chat = (profile: string, sid: string, prompts: { id: string; type: string }[] = [], extra = {}) =>
  ({ profile, sid, rows: [], running: false, generation: 1, queued: [], prompts, ...extra }) as never
const active = (id: string, status: string) =>
  ({ id: 'live-' + id, session_key: id, title: 'Title ' + id, status }) as never
const live = (id: string, extra = {}) => ({ id, title: 'Trip ' + id, ...extra }) as never

test('every open request is listed, approvals before questions', () => {
  const threads = {
    a: chat('otto', 'one', [
      { id: 'q1', type: 'clarify' },
      { id: 'a1', type: 'approval' },
    ]),
    b: chat('wren', 'two', [{ id: 'a2', type: 'approval' }]),
    c: chat('ivy', 'old', [{ id: 'a3', type: 'approval' }], { archived: true }),
    d: chat('gone', 'x', [{ id: 'a4', type: 'approval' }]),
  }
  assert.deepEqual(
    openRequests(threads, ['otto', 'wren', 'ivy']).map((r) => [r.chatKey, r.question.id]),
    [
      ['a', 'a1'],
      ['b', 'a2'],
      ['a', 'q1'],
    ],
  )
  assert.deepEqual(
    openRequests(threads, ['otto', 'wren', 'ivy'], 'wren').map((r) => r.question.id),
    ['a2'],
  )
})

test('a waiting chat needs the Bot’s own live row', () => {
  const rows = waitingChats(
    'otto',
    [active('one', 'waiting'), active('two', 'working'), active('foreign', 'waiting')],
    [live('one'), live('two')],
  )
  assert.deepEqual(rows, [{ profile: 'otto', sid: 'one', title: 'Trip one' }])
  // An older gateway cannot say, which is not the same as nothing waiting.
  assert.equal(waitingChats('otto', undefined, [live('one')]), undefined)
  assert.equal(waitingChats('otto', [active('one', 'waiting')], undefined), undefined)
})

test('an open, current chat wins over an older read', () => {
  const w = (sid: string) => ({ profile: 'otto', sid, title: '' })
  const reads = [
    { profile: 'otto', waiting: [w('new'), w('shown'), w('answered'), w('cached')] },
    { profile: 'wren' },
  ]
  const threads = [
    chat('otto', 'shown', [{ id: 'a', type: 'approval' }]),
    chat('otto', 'answered', [], { epoch: 'e' }),
    chat('otto', 'cached', [], { epoch: 'e', cachedAt: 1 }),
  ]
  assert.deepEqual(
    unopenedRequests(reads, threads).map((r) => r.sid),
    ['new', 'cached'],
  )
  assert.deepEqual(unopenedRequests(reads, threads, 'wren'), [])
})

test('other gateways list only their waiting Bots', () => {
  const bot = (profile: string, attention?: string) => ({
    profile,
    name: profile,
    unread: 0,
    working: false,
    attention,
  })
  const sections = [
    { id: 'studio', name: 'x', state: 'online', bots: [bot('juno', 'sid-1'), bot('ivy')] },
    { id: 'claw', name: 'x', state: 'online', engine: 'openclaw', bots: [bot('main', 'sid-2')] },
    { id: 'off', name: 'x', state: 'offline', bots: [bot('old', 'sid-3')] },
    { id: 'unknown', name: 'x', state: 'online', bots: [bot('old', 'sid-4')] },
  ] as never
  assert.deepEqual(
    otherRequests(sections, [
      { id: 'studio', name: 'Studio' },
      { id: 'claw', name: 'Claw' },
      { id: 'off', name: 'Off' },
    ]).map((r) => [r.name, r.bot, r.sid, r.openClaw]),
    [
      ['Studio', 'juno', 'sid-1', false],
      ['Claw', 'main', 'sid-2', true],
    ],
  )
})

test('a read-only gateway still reports waiting chats', () =>
  assert.equal(allowsQuery('session.active_list', {}), true))
