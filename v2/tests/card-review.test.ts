import assert from 'node:assert/strict'
import test from 'node:test'
import { cardRevision, cardReviews, reviewScope, reviewThread } from '../src/cardReview'
import { bookings, decisionState, reviewWindow } from '../src/shared/cardActions'
import { cardId, cardsFor, type Card } from '../src/shared/chatCards'
import type { Message } from '../src/shared/types'
import { emptyThread, toMessages } from '../src/shared/messages'

const tool = (name: string, args: Record<string, unknown>, call = 'same-call') =>
  toMessages([{ role: 'tool', name, args, tool_call_id: call, content: '{"ok":true}' }])[0]
const order = (id: string, approval: string) => ({
  ...tool(
    'order_card',
    {
      store: 'Studio',
      currency: 'USD',
      items: [{ qty: 1, title: 'Paper' }],
      total: 9,
      approve_url: 'https://app.link.com/activity/approve/' + approval,
    },
    id,
  ),
  time: 1700000000000,
})
const message = (id: string): Message => ({ id, role: 'user', text: id, time: 1700000001000 })

test('large card revisions are computed once, survive equivalent refreshes and cover terms omitted by the wire ID', async () => {
  const source = order('one', 'first')
  const card = cardsFor(source)[0]
  const changed = cardsFor(order('one', 'second'))[0]
  assert.equal(await cardId(card), await cardId(changed))
  assert.notEqual(cardRevision(card), cardRevision(changed))
  assert.notEqual(cardRevision(card), cardRevision({ ...card, readOnly: true }))
  assert.notEqual(cardRevision(card), cardRevision({ ...card, deadline: 1 }))
  assert.equal(cardRevision(card), cardRevision(structuredClone(card)))
  let accesses = 0
  const body = 'sample'.repeat(15000)
  const large: Card = {
    ...card,
    get body() {
      accesses++
      return body
    },
  }
  const revision = cardRevision(large)
  for (let n = 0; n < 100; n++) assert.equal(cardRevision(large), revision)
  assert.equal(accesses, 1)
  assert.ok(revision.length < 100)
  assert.notEqual(cardRevision({ ...large, body: body + '!' }), revision)
})

test('duplicate message and call IDs in different chats, profiles and accounts never share editor scope', () => {
  const row = order('same', 'first')
  const thread = { profile: 'A', sid: 'session' }
  const scope = reviewScope('owner', 'key', thread, row)
  assert.equal(scope, reviewScope('owner', 'key', thread, { ...row }))
  assert.notEqual(scope, reviewScope('another', 'key', thread, row))
  assert.notEqual(scope, reviewScope('owner', 'key2', thread, row))
  assert.notEqual(scope, reviewScope('owner', 'key', { ...thread, sid: 'other' }, row))
  assert.notEqual(scope, reviewScope('owner', 'key', { ...thread, profile: 'B' }, row))
  assert.notEqual(scope, reviewScope('owner', 'key', thread, { ...row, id: 'second' }))
})

test('index keeps order revocations even for malformed replacements and scopes receipts to their occurrence', async () => {
  const original = order('first', 'first')
  const card = cardsFor(original)[0]
  const id = await cardId(card)
  const revoked = { ...order('second', 'second'), toolFailed: true }
  assert.equal(cardsFor(revoked).length, 0)
  const answer = { ...message('paid'), decision: { id, kind: 'order', choice: 'pay' } }
  const filler = Array.from({ length: 5000 }, (_, i) => ({
    ...message('noise' + i),
    role: 'assistant' as const,
  }))
  const rows = [original, ...filler, revoked, answer]
  const index = cardReviews(rows)
  assert.equal(index, cardReviews(rows))
  const later = index.later(original, card, [id])
  assert.deepEqual(later, [revoked, answer])
  assert.equal(reviewWindow(card, later).replaced, true)
  assert.equal(decisionState(card, id, later, [], original.time + 1), 'Replaced')
  const second = cardReviews([original, answer, revoked]).later(original, card, [id])
  assert.equal(decisionState(card, id, second, [], original.time + 1), 'paid')
  assert.equal(decisionState(card, id, index.later(original, card, [id]), [], original.time + 1), 'Replaced')
})

test('indexed decisions agree with full transcript across edits, queued answers, human cutoffs and booking changes', async () => {
  const ask = tool('ask_to_act', { question: 'What time?', choices: ['Early', 'Late'] })
  const draft = tool('draft_message', { app: 'Mail', to: 'Studio', body: 'Hello' })
  const stays = tool('show_hotels', {
    hotels: ['Bay', 'Hill'].map((name, i) => ({ name, url: 'https://example.org/' + i, total: 200 })),
  })
  for (const source of [ask, draft, stays]) {
    const cards = cardsFor(source)
    assert.ok(cards.length)
    const ids = await Promise.all(cards.map(cardId))
    const decision = { ...message('chosen'), decision: { kind: cards[0].kind, id: ids[0], choice: 'book' } }
    const alternate = { ...decision, decision: { ...decision.decision, id: ids.at(-1)! } }
    const noise = { ...message('noise'), protectedTurn: true }
    for (const later of [
      [noise, message('1')],
      [message('1'), noise, message('2')],
      [decision, alternate],
      [{ ...decision, delivery: 'failed' as const }],
      [{ ...source, id: 'second' }, decision],
      [decision, { ...source, id: 'second' }],
      [{ ...decision, delivery: 'unknown' as const }, noise, alternate],
    ]) {
      const rows = [source, ...later]
      const index = cardReviews(rows)
      for (const [i, card] of cards.entries()) {
        const found = index.later(source, card, ids)
        const queued = ['[Hermes HQ draft ' + ids[i] + ': send]']
        assert.equal(
          decisionState(card, ids[i], found, queued, 1, { ids, rows: index.orderRows }),
          decisionState(card, ids[i], later, queued, 1, { ids, rows }),
        )
        assert.deepEqual(bookings(cards, ids, found, queued), bookings(cards, ids, later, queued))
      }
    }
  }
})

test('review subscription ignores draft edits while tracking changes to eligibility and ownership', () => {
  const thread = { ...emptyThread('jasper'), sid: 'sample' }
  const original = reviewThread(thread, 'one')
  assert.equal(reviewThread(thread, 'one'), original)
  assert.deepEqual(reviewThread({ ...thread, draft: 'unrelated', typing: 'working' }, 'one'), original)
  assert.notDeepEqual(reviewThread({ ...thread, held: true }, 'one'), original)
  assert.notDeepEqual(reviewThread({ ...thread, generation: thread.generation + 1 }, 'one'), original)
  assert.notDeepEqual(reviewThread(thread, 'two'), original)
})

test('a matching order only releases the product after a confirmed cancellation', async () => {
  const product = tool('show_products', {
    currency: 'USD',
    products: [{ store: 'Studio', title: 'Paper', url: 'https://example.org/paper', price: 9 }],
  })
  const card = cardsFor(product)[0]
  const id = await cardId(card)
  const quote = order('quote', 'one')
  const orderId = await cardId(cardsFor(quote)[0])
  const bought = { ...message('prepare'), decision: { id, kind: 'shopping', choice: 'buy' } }
  const canceled = { ...message('cancel'), decision: { id: orderId, kind: 'order', choice: 'cancel' } }
  for (const reply of [undefined, { ...canceled, delivery: 'unknown' as const }, canceled]) {
    const later = [bought, quote, ...(reply ? [reply] : [])]
    const rows = [product, ...later]
    const index = cardReviews(rows)
    const state = decisionState(card, id, index.later(product, card, [id]), [], quote.time + 1, {
      rows: index.orderRows,
      orderId,
    })
    assert.equal(state, decisionState(card, id, later, [], quote.time + 1, { rows, orderId }))
    assert.equal(!state, reply === canceled)
  }
})
