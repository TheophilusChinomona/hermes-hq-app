import assert from 'node:assert/strict'
import test from 'node:test'
import type { GatewaySection } from '../src/shared/gateways'
import { linkedSources, readLinkedBots } from '../src/shared/linkedBots'

import { LinkedChats } from '../electron/linkedChat'
import type { Bot, Chat, DesktopEvent, Outgoing } from '../src/shared/types'
import type { LinkedSource, LinkedView } from '../src/shared/linkedBots'
import { allowsRead } from '../src/shared/readOnly'

const bot = (profile: string, name = profile) => ({
  profile,
  name,
  unread: 2,
  working: true,
  attention: 'private-sid',
})
const local: GatewaySection = { id: '', name: 'Local Hermes', state: 'online', bots: [bot('main')] }
const remote: GatewaySection = { ...local, id: 'work', name: 'Office', bots: [bot('main'), bot('room:abc')] }
const claw: GatewaySection = {
  ...local,
  id: 'shop',
  name: 'Print shop',
  engine: 'openclaw',
  bots: [bot('main'), bot('maple')],
}
const directory = [local, remote, claw]

test('link membership uses the source gateway and profile, excludes self and groups, and stores labels only', () => {
  const add = { id: 'work', enabled: true }
  assert.deepEqual(linkedSources([], directory, '', add), [])
  assert.deepEqual(linkedSources([], directory, '', { ...add, profile: 'room:abc' }), [])
  assert.deepEqual(linkedSources([], directory, 'work', { ...add, profile: 'main' }), [])
  const first = linkedSources([], directory, '', { ...add, profile: 'main' })
  const both = linkedSources(first, directory, '', { id: 'shop', profile: 'main', enabled: true })
  assert.deepEqual(
    both.map((s) => [s.id, s.bots.map((b) => b.profile)]),
    [
      ['work', ['main']],
      ['shop', ['main']],
    ],
  )
  assert.doesNotMatch(JSON.stringify(both), /attention|private-sid|unread|working|maple/)
  assert.deepEqual(linkedSources(both, directory, '', { id: 'shop', profile: 'main', enabled: false }), first)
  assert.equal(linkedSources([], directory, 'work', { id: '', profile: 'main', enabled: true })[0].id, '')
})

test('a whole OpenClaw follows the roster, retains individual choices, and drops unavailable or forgotten Bots', () => {
  const single = linkedSources([], directory, '', { id: 'shop', profile: 'main', enabled: true })
  const all = linkedSources(single, directory, '', { id: 'shop', enabled: true })
  assert.deepEqual(
    all[0].bots.map((b) => b.profile),
    ['main', 'maple'],
  )
  const updated = { ...claw, name: 'Studio', bots: [bot('main', 'Nova'), bot('ivy')] }
  const next = linkedSources(all, [updated], '')
  assert.equal(next[0].name, 'Studio')
  assert.deepEqual(
    next[0].bots.map((b) => b.name),
    ['Nova', 'ivy'],
  )
  const restored = linkedSources(next, [updated], '', { id: 'shop', enabled: false })
  assert.deepEqual(
    restored[0].bots.map((b) => b.name),
    ['Nova'],
  )
  assert.deepEqual(linkedSources(restored, [{ ...claw, bots: [] }], ''), [])
  assert.deepEqual(linkedSources(next, [local], ''), [])
})

test('offline links survive reload, can be removed, and cannot inject group, duplicate or unrelated data', () => {
  const saved = linkedSources([], directory, '', { id: 'shop', profile: 'maple', enabled: true })
  const offline: GatewaySection[] = [{ ...claw, state: 'closed', bots: [] }]
  assert.deepEqual(linkedSources(saved, offline, ''), saved)
  assert.deepEqual(linkedSources(saved, offline, '', { id: 'shop', profile: 'maple', enabled: false }), [])
  assert.deepEqual(
    readLinkedBots([
      null,
      {},
      {
        ...saved[0],
        secret: 'x',
        bots: [...saved[0].bots, ...saved[0].bots, { ...bot('room:f'), individual: true }, undefined],
      },
    ]),
    saved,
  )
})

function fixture() {
  let saved: LinkedSource[] | undefined
  const events: LinkedView[] = []
  const sent: Outgoing[] = []
  const state = {
    main: 'owned',
    hidden: false,
    readOnly: false,
    status: 'started',
    closes: 0,
    notify: (_: DesktopEvent) => {},
    chat: {
      sid: 'owned',
      running: false,
      generation: 1,
      prompts: [],
      queued: [],
      rows: [{ id: 'a', role: 'assistant', text: 'Hi', thought: 'private', time: 10 }],
    } as Chat,
  }
  const links = new LinkedChats(
    '',
    {
      read: () => saved,
      save: (next) => {
        saved = next
      },
    },
    async () => directory,
    (id, emit) => {
      assert.equal(id, 'shop')
      state.notify = emit
      return {
        roster: async () => [{ id: 'main', hidden: state.hidden } as Bot],
        mainSession: async () => state.main,
        open: async (input) => {
          assert.deepEqual(input, { profile: 'main' })
          return state.chat
        },
        send: async (input) => {
          sent.push(input)
          return { sid: 'owned', run: input.id, status: state.status }
        },
        close: () => {
          state.closes++
        },
      }
    },
    (id) => id === 'shop' && state.readOnly,
    (_, view) => events.push(view),
  )
  const open = { action: 'open', token: 'tab', id: 'shop', profile: 'main' } as const
  const send = { action: 'send', token: 'tab', text: 'Hello' } as const
  const enable = async () => {
    await links.list({ refresh: true })
    await links.list({ change: { id: 'shop', profile: 'main', enabled: true } })
  }
  return { links, open, send, state, events, sent, enable }
}

test('the linked client accepts only the chosen main chat and text, with no borrowed grants or approvals', async () => {
  const { links, open, send, state, events, sent, enable } = fixture()
  await assert.rejects(links.request(open), /link changed/)
  await enable()
  await assert.rejects(links.request({ ...open, id: 'work' }), /link changed/)
  assert.deepEqual((await links.request(open))?.rows, [{ role: 'assistant', text: 'Hi' }])
  await assert.rejects(links.request({ ...send, token: 'stale' }), /link changed/)
  state.readOnly = true
  await assert.rejects(links.request(send), /read-only/)
  state.readOnly = false
  const forged = { ...send, profile: 'other', sid: 'side', files: ['secret'], command: true }
  await links.request(forged)
  assert.deepEqual(sent, [{ profile: 'main', sid: 'owned', text: 'Hello', files: [], id: sent[0].id }])
  assert.equal(allowsRead('linkedChat', send), false)
  assert.equal(allowsRead('linkedChat', open), true)
  await links.list({ change: { id: 'shop', profile: 'main', enabled: false } })
  assert.equal(state.closes, 1)
  assert.equal(events.at(-1)?.disconnected, true)
  await assert.rejects(links.request(send), /link changed/)
})

test('missing data and uncertain delivery require an explicit reconnect and never retry automatically', async () => {
  const { links, open, send, state, events, sent, enable } = fixture()
  await enable()
  state.hidden = true
  await assert.rejects(links.request(open), /link changed/)
  state.hidden = false
  await links.request(open)
  state.notify({ kind: 'chat', type: 'session.replay_gap', profile: 'main', sid: 'owned', payload: {} })
  await assert.rejects(links.request(send), /Connection lost/)
  await links.request(open)
  state.status = 'unknown'
  await assert.rejects(links.request(send), /unconfirmed/)
  assert.equal(events.at(-1)?.disconnected, true)
  await assert.rejects(links.request(send), /Connection lost/)
  assert.equal(sent.length, 1)
  links.close()
})

test('a changed main session cannot silently redirect an unsent message', async () => {
  const { links, open, send, state, sent, events, enable } = fixture()
  await enable()
  await links.request(open)
  state.main = 'replacement'
  await assert.rejects(links.request(send), /link changed/)
  assert.deepEqual(sent, [])
  assert.equal(events.at(-1)?.disconnected, true)
})
