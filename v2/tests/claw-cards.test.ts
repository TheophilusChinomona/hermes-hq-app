import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cardAnswers } from '../electron/cardAnswers'
import { openClawOperations } from '../electron/openClawAccount'
import { OpenClawChat } from '../electron/openClawChat'
import { Recovery } from '../electron/recovery'
import { cardId, cardsFor, reviewDetails } from '../src/shared/chatCards'
import { decisionState } from '../src/shared/cardActions'
import type { Message } from '../src/shared/types'

const profile = 'juno'
const sid = 'agent:juno:main'
type Fields = Record<string, unknown>
type Hooks = Parameters<ConstructorParameters<typeof OpenClawChat>[0]>[0]
const time = Date.now() - 5000
const calls: [string, Fields, string][] = [
  [
    'draft_message',
    { app: 'Mail', to: 'otto@example.com', subject: 'Proofs', body: 'The proofs are ready.' },
    'send',
  ],
  ['ask_to_act', { question: 'Reorder paper?', choices: ['Reorder', 'Wait'] }, '1'],
  [
    'show_products',
    {
      products: [{ title: 'Cotton paper', store: 'Paper Shop', price: 12, url: 'https://example.com/paper' }],
      currency: 'USD',
    },
    'watch price',
  ],
]

async function setup(t: TestContext, name: string, args: Fields, lost = false) {
  const history: Fields[] = [
    { id: 'ask', role: 'user', timestamp: time, content: 'Help with the print run' },
    {
      id: 'made',
      role: 'assistant',
      timestamp: time + 1,
      content: [{ type: 'toolCall', id: 'call-1', name, arguments: args }],
    },
    {
      id: 'result',
      role: 'toolResult',
      timestamp: time + 2,
      toolCallId: 'call-1',
      toolName: name,
      content: [{ type: 'text', text: '{"ok":true}' }],
    },
  ]
  const sent: Fields[] = []
  const reply: Record<string, (p: Fields) => unknown> = {
    'agents.list': () => ({ defaultId: profile, mainKey: 'main', agents: [{ id: profile, name: 'Juno' }] }),
    'sessions.list': () => ({ sessions: [{ key: sid, agentId: profile }] }),
    'chat.history': () => ({
      sessionKey: sid,
      sessionId: 'one',
      messages: history,
      sessionInfo: { agentId: profile },
    }),
    'chat.send': (p) => {
      sent.push(p)
      if (lost) throw Object.assign(Error('Gone'), { code: 'CONNECTION_LOST' })
      history.push({ id: 'answer', role: 'user', timestamp: Date.now(), content: p.message })
      return { status: 'completed', runId: p.idempotencyKey }
    },
  }
  const chat = new OpenClawChat(
    (_hooks: Hooks) => ({
      ready: true,
      close() {},
      connect: async () => ({ features: { methods: Object.keys(reply) }, policy: {}, auth: {} }),
      request: async (method: string, params: Fields = {}) => {
        if (!reply[method]) throw Error('Unexpected ' + method)
        return reply[method](params) as Fields
      },
    }),
    () => {},
  )
  await chat.roster({})
  const dir = mkdtempSync(join(tmpdir(), 'claw-cards-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const journal = new Recovery(
    dir,
    {
      isEncryptionAvailable: () => true,
      encryptString: (s: string) => Buffer.from(s).reverse(),
      decryptString: (b: Buffer) => Buffer.from(b).reverse().toString(),
    },
    () => 'isolated-test-home',
  )
  return { chat, sent, history, answer: cardAnswers(chat, journal, () => assert.fail('journal')) }
}
const cardRow = (rows: Message[]) => rows.find((row) => cardsFor(row).length)!

for (const [name, args, action] of calls)
  test('An OpenClaw chat answers ' + name + ' and keeps the answer after a refresh', async (t) => {
    const { chat, sent, answer } = await setup(t, name, args)
    const open = await chat.open({ profile, sid })
    const source = cardRow(open.rows)
    assert.ok(source, 'the tool result draws a card')
    const card = cardsFor(source)[0]
    const token = await cardId(card)
    const q = {
      profile,
      sid,
      generation: open.generation,
      source: source.callId ? 'call:' + source.callId : source.id,
      token,
      review: reviewDetails(card),
      action,
      entry: action === 'send' ? card.body! : '',
    }
    await assert.rejects(answer({ ...q, review: q.review + ' ' }), /changed/)
    await assert.rejects(answer({ ...q, action: 'nothing' }), /no longer available/)
    assert.equal(sent.length, 0)
    const receipt = await answer(q)
    assert.equal(sent.length, 1)
    assert.equal(sent[0].sessionKey, sid)
    assert.match(String(sent[0].message), /^\[Hermes HQ /)
    assert.match(String(sent[0].idempotencyKey), /^card-/)
    const after = await chat.open({ profile, sid })
    const saved = after.rows.at(-1)!
    assert.equal(saved.decision?.id, token)
    assert.equal(saved.text, receipt.label)
    assert.doesNotMatch(saved.text, /\[Hermes HQ/)
    const later = after.rows.slice(after.rows.indexOf(cardRow(after.rows)) + 1)
    assert.ok(decisionState(card, token, later), 'the card reads as answered')
    await assert.rejects(answer({ ...q, generation: after.generation }), /already answered/)
    assert.equal(sent.length, 1)
  })

test('A lost OpenClaw answer stays unconfirmed instead of being sent twice', async (t) => {
  const { chat, sent, answer } = await setup(t, ...(calls[0].slice(0, 2) as [string, Fields]), true)
  const open = await chat.open({ profile, sid })
  const source = cardRow(open.rows),
    card = cardsFor(source)[0]
  const q = {
    profile,
    sid,
    generation: open.generation,
    source: 'call:' + source.callId,
    token: await cardId(card),
    review: reviewDetails(card),
    action: 'send',
    entry: card.body!,
  }
  assert.equal((await answer(q)).status, 'unknown')
  await assert.rejects(answer(q), /unconfirmed delivery/)
  assert.equal(sent.length, 1)
})

test('OpenClaw windows may answer cards but never change Hermes Tasks', () => {
  for (const op of ['answerCard', 'orderCheckout', 'dismissQuestionCard'] as const)
    assert.ok(openClawOperations.has(op))
  for (const op of ['taskUpdate', 'taskChange', 'deck'] as const) assert.ok(!openClawOperations.has(op))
})
