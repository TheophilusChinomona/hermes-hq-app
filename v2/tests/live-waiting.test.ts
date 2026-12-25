import test from 'node:test'
import assert from 'node:assert/strict'
import { WaitingReader } from '../electron/liveChats'
import { confirmWaiting, waitingKeys } from '../src/liveWaiting'
import type { CanonicalListResult, CanonicalProfileRow } from '../vendor/hermes/gateway-contract.generated'
import type { Thread } from '../src/shared/types'

const live = (key: string, status: string) => ({ session_key: key, status, last_active: 1, preview: '' })
function reader(sessions: () => unknown[], lists: Record<string, unknown[]>, fail: { code?: number } = {}) {
  const asked: string[] = []
  const rows = new Map([
    ['otto', { name: 'otto', canonical_session: { id: 'root', resolved_id: 'tip' } }],
    ['wren', { name: 'wren', canonical_session: { id: 'wren-main', resolved_id: 'wren-main' } }],
  ]) as unknown as Map<string, CanonicalProfileRow>
  const waiting = new WaitingReader({
    client: () => ({
      request: (async () => {
        if (fail.code) throw Object.assign(Error('failed'), { code: fail.code })
        return { sessions: sessions() }
      }) as never,
    }),
    rows: () => rows,
    list: async (profile) => {
      asked.push(profile)
      if (!lists[profile]) throw Error('offline')
      return { sessions: lists[profile] } as CanonicalListResult
    },
  })
  return { waiting, asked, fail }
}

test('waiting chats are found on every Bot, and only ordinary ones count', async () => {
  let sessions = [
    live('tip', 'waiting'),
    live('wren-main', 'working'),
    live('side', 'waiting'),
    live('run', 'waiting'),
  ]
  const f = reader(() => sessions, {
    wren: [
      { id: 'side', source: 'desktop' },
      { id: 'run', source: 'cron' },
    ],
  })
  assert.deepEqual(await f.waiting.read(), {
    busy: true,
    working: [{ profile: 'wren', sid: 'wren-main', main: true }],
    chats: [
      { profile: 'otto', sid: 'tip', main: true },
      { profile: 'wren', sid: 'side', main: false },
    ],
  })
  assert.deepEqual(f.asked, ['otto', 'wren'])
  // A chat nobody lists is not looked up again on every read.
  await f.waiting.read()
  assert.equal(f.asked.length, 2)
  sessions = [live('side', 'idle')]
  assert.deepEqual(await f.waiting.read(), { busy: false, chats: [] })
  assert.equal(f.asked.length, 2)
})

test('a listed chat needs no lookup, an older Hermes reports none, and another failure is not an answer', async () => {
  const f = reader(() => [live('side', 'waiting')], {})
  f.waiting.note('otto', [{ id: 'side', source: 'desktop' }])
  assert.deepEqual((await f.waiting.read()).chats, [{ profile: 'otto', sid: 'side', main: false }])
  assert.deepEqual(f.asked, [])
  f.fail.code = -32000
  await assert.rejects(f.waiting.read())
  f.fail.code = -32601
  assert.deepEqual(await f.waiting.read(), { busy: false, chats: [] })
  f.fail.code = undefined
  assert.deepEqual((await f.waiting.read()).chats, [])
  f.waiting.forget()
  f.waiting.note('otto', [{ id: 'side', source: 'desktop' }])
  assert.equal((await f.waiting.read()).chats.length, 1)
})

test('two reads confirm a waiting chat and one read clears it', () => {
  const chat = { profile: 'otto', sid: 'tip', main: true }
  const first = confirmWaiting([chat], new Set(), new Set())
  assert.deepEqual(first.chats, [])
  const second = confirmWaiting([chat], new Set(), first.once)
  assert.deepEqual([second.chats, second.once.size], [[chat], 0])
  assert.deepEqual(confirmWaiting([chat], new Set(['otto::tip']), second.once).chats, [chat])
  assert.deepEqual(confirmWaiting([], new Set(['otto::tip']), second.once).chats, [])
})

test('an attached chat answers for itself', () => {
  const chats = [
    { profile: 'otto', sid: 'tip', main: true },
    { profile: 'otto', sid: 'side', main: false },
    { profile: 'otto', sid: 'new', main: false },
  ]
  const thread = (extra: Partial<Thread>) => ({ profile: 'otto', ...extra }) as Thread
  assert.deepEqual([...waitingKeys(chats, {})], ['otto::', 'otto::side', 'otto::new'])
  assert.deepEqual(
    [
      ...waitingKeys(chats, {
        'otto::': thread({ sid: 'tip' }),
        'otto::side': thread({ sid: 'side', promptDisconnected: true }),
        'otto::draft-new': thread({ storedId: 'new' }),
      }),
    ],
    ['otto::side', 'otto::draft-new'],
  )
})
