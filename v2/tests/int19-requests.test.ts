import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cardAnswers, orderCheckout } from '../electron/cardAnswers'
import type { Hermes } from '../electron/gateway'
import { Recovery } from '../electron/recovery'
import { cardId, cardsFor, reviewDetails } from '../src/shared/chatCards'
import { toMessages } from '../src/shared/messages'
import type { Chat, Message, Ops, Outgoing } from '../src/shared/types'

const profile = 'jasper',
  sid = 'jasper-main'
const item = { title: 'Reed notebook', price: 42, qty: 1, options: [{ name: 'Cover', value: 'Plum' }] }
const order = {
  items: [item],
  store: 'Rain Paper',
  currency: 'USD',
  total: 42,
  approve_url: 'https://app.link.com/activity/approve/fictional',
}
const product = { ...item, store: order.store, url: 'https://rain.example.test/reed' }
const hotels = ['Oak', 'Elm', 'Pine'].map((name) => ({
  name,
  total_price: 204,
  cancellation: 'Prepaid',
  url: 'https://lodge.example.test/' + name,
}))
const flights = ['06:30', '09:15', '11:45'].map((depart_time) => ({
  airline: 'Maple Air',
  from: 'PNE',
  to: 'OAK',
  depart_time,
  price: 88,
  url: 'https://maple.example.test/seats',
}))
const tool = (name: string, args: Record<string, unknown>, id = 'quote') =>
  toMessages([
    { role: 'tool', name, timestamp: Date.now() / 1000, args, tool_call_id: id, text: '{"ok":true}' },
  ])[0]
const receipt = (message: Outgoing) => toMessages([{ role: 'user', text: message.text }])[0]

async function query(source: Message, action: string, index = 0): Promise<Ops['answerCard'][0]> {
  const card = cardsFor(source)[index]
  return {
    action,
    entry: '',
    profile,
    sid,
    generation: 2,
    source: 'call:' + source.callId,
    review: reviewDetails(card),
    token: await cardId(card),
  }
}

function service(t: TestContext, source: Message, writable = () => true) {
  const dir = mkdtempSync(join(tmpdir(), 'int19-review-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const makeJournal = () =>
    new Recovery(
      dir,
      {
        isEncryptionAvailable: () => true,
        encryptString: (s: string) => Buffer.from(s).reverse(),
        decryptString: (b: Buffer) => Buffer.from(b).reverse().toString(),
      },
      () => 'isolated-test-home',
    )
  const chat: Chat = { rows: [source], sid, generation: 2, running: false, queued: [], prompts: [] }
  const outgoing: Outgoing[] = []
  const fake = { state: 'started', wait: undefined as Promise<void> | undefined }
  const gateway = {
    hasChat: (owner: string, session: string) => owner === profile && session === sid,
    open: async () => chat,
    send: async (q: Outgoing) => {
      outgoing.push(q)
      await fake.wait
      if (fake.state === 'refused') throw Error('Refused')
      if (fake.state === 'lost') throw Error('Connection lost')
      return { sid, status: fake.state, run: 'run-' + q.id }
    },
  } as unknown as Hermes
  const restart = () =>
    cardAnswers(gateway, makeJournal(), () => assert.fail('Fixture journal failed'), undefined, writable)
  return {
    chat,
    fake,
    outgoing,
    restart,
    journal: makeJournal,
    answer: restart(),
    handoff: (q: Ops['orderCheckout'][0]) => orderCheckout(gateway, q),
  }
}

test('the main process checks owner, session, generation and every term before a paid decision', async (t) => {
  const source = tool('order_card', order)
  const { answer, chat, outgoing, handoff } = service(t, source)
  const approve = await query(source, 'pay')
  for (const change of [
    { profile: 'scout' },
    { sid: 'scout-main' },
    { generation: 1 },
    { source: 'call:stale' },
  ]) {
    await assert.rejects(answer({ ...approve, ...change }))
    await assert.rejects(handoff({ ...approve, ...change }))
  }
  for (const patch of [
    { items: [{ ...item, options: [{ name: 'Cover', value: 'Orange' }] }] },
    { items: [{ ...item, qty: 2 }] },
    { currency: 'EUR' },
    { total: 45 },
    { store: 'Other Paper' },
    { pay_with: 'Shop Pay' },
    { ship_to: { address: 'Willow Court' } },
    { approve_url: order.approve_url + '-new' },
    { status: 'cancelled' },
  ]) {
    chat.rows = [tool('order_card', { ...order, ...patch })]
    await assert.rejects(answer(approve), /changed/)
  }
  chat.rows = [source, { ...source, id: 'later' }]
  await assert.rejects(answer(approve), /uniquely/)
  chat.rows = [source]
  chat.running = true
  await assert.rejects(answer(approve), /Wait/)
  chat.running = false
  chat.held = true
  await assert.rejects(answer(approve), /changed/)
  chat.held = false
  chat.readonly = 'Archived'
  await assert.rejects(answer(approve), /changed/)
  assert.deepEqual(outgoing, [])
})

test('one in-flight decision wins, a refused retry keeps its admission ID, and a receipt prevents another charge', async (t) => {
  const source = tool('order_card', { ...order, approve_url: undefined, pay_with: 'Shop Pay' })
  const { answer, fake, chat, outgoing, restart } = service(t, source)
  const approve = await query(source, 'pay')
  let release!: () => void
  fake.wait = new Promise<void>((resolve) => {
    release = resolve
  })
  fake.state = 'refused'
  const first = answer(approve)
  await assert.rejects(answer(approve), /already being submitted/)
  await assert.rejects(answer({ ...approve, action: 'cancel' }), /already being submitted/)
  release()
  await assert.rejects(first, /Refused/)
  fake.state = 'started'
  const accepted = await answer(approve)
  assert.equal(accepted.label, 'Approve $42.00')
  assert.equal(outgoing.length, 2)
  assert.equal(outgoing[0].id, outgoing[1].id)
  assert.match(outgoing[1].text, /Pay exactly this total/)
  assert.match(outgoing[1].text, /Shop Pay/)
  assert.deepEqual(outgoing[1].files, [])
  chat.rows.push(receipt(outgoing[1]))
  await assert.rejects(restart()(approve), /already answered/)
  await assert.rejects(answer({ ...approve, action: 'cancel' }), /already answered/)
  assert.equal(outgoing.length, 2)
})

test('unknown delivery survives restart, blocks retry and permits only a delivered unchanged handoff', async (t) => {
  const source = tool('order_card', order)
  const { answer, fake, chat, outgoing, restart, handoff, journal } = service(t, source)
  const approve = await query(source, 'pay')
  await assert.rejects(handoff(approve))
  fake.state = 'unknown'
  const result = await answer(approve)
  assert.equal(result.label, 'Sent to Link for approval')
  const [pending] = journal().list()
  assert.equal(pending.text, result.label)
  assert.doesNotMatch(JSON.stringify(pending), /activity\/approve|fictional|Pay exactly/)
  await assert.rejects(journal().draft(profile, pending.id), /no longer available/)
  await assert.rejects(restart()(approve), /unconfirmed/)
  const row = receipt(outgoing[0])
  for (const delivery of ['sending', 'queued', 'unknown', 'failed'] as const) {
    chat.rows = [source, { ...row, delivery }]
    await assert.rejects(handoff(approve))
  }
  chat.rows = [source, row]
  assert.equal(await handoff(approve), order.approve_url)
  await assert.rejects(restart()(approve), /already answered/)
  for (const changed of [
    [source, row, row],
    [source, row, tool('order_card', order, 'new')],
    [{ ...source, time: Date.now() - 86400001 }, row],
    [tool('order_card', { ...order, approve_url: order.approve_url + '-new' }), row],
    [tool('order_card', { ...order, canceled: true }), row],
  ]) {
    chat.rows = changed
    await assert.rejects(handoff(approve))
  }
  assert.equal(outgoing.length, 1)
})

test('a lost approval stays unconfirmed after restart until its actual outcome is checked', async (t) => {
  const source = tool('order_card', order)
  const { answer, fake, outgoing, restart, handoff, journal } = service(t, source)
  const first = await query(source, 'pay')
  fake.state = 'lost'
  await assert.rejects(answer(first), /Connection lost/)
  await assert.rejects(restart()(first), /unconfirmed/)
  await assert.rejects(handoff(first))
  assert.equal(journal().list().length, 1)
  assert.equal(outgoing.length, 1)
})

test('an identical later order cannot inherit a previous approval or cancellation', async (t) => {
  const source = tool('order_card', order)
  const { answer, chat, outgoing, handoff } = service(t, source)
  const first = await query(source, 'pay')
  await answer(first)
  chat.rows.push(receipt(outgoing[0]))
  assert.equal(await handoff(first), order.approve_url)
  const next = tool('order_card', order, 'second')
  chat.rows.push(next)
  const cancel = await query(next, 'cancel')
  assert.equal(cancel.token, first.token)
  assert.equal((await answer(cancel)).label, 'Cancel the order')
  chat.rows.push(receipt(outgoing[1]))
  await assert.rejects(handoff(cancel))
  await assert.rejects(answer({ ...cancel, action: 'pay' }))
  const final = tool('order_card', order, 'third')
  chat.rows.push(final)
  const approve = await query(final, 'pay')
  await answer(approve)
  chat.rows.push(receipt(outgoing[2]))
  assert.equal(await handoff(approve), order.approve_url)
  await assert.rejects(handoff(first))
  assert.equal(new Set(outgoing.map((q) => q.id)).size, 3)
})

test('a queued product counts immediately, unlisted selections and stale stock cannot be submitted', async (t) => {
  const source = tool('show_products', { products: [product] })
  const { answer, chat, outgoing, fake } = service(t, source)
  const buy = await query(source, 'buy')
  await assert.rejects(answer({ ...buy, entry: '["Ochre"]' }), /option/)
  chat.rows = [tool('show_products', { products: [{ ...product, stock: 'out' }] })]
  await assert.rejects(answer(buy), /changed/)
  chat.rows = [source]
  chat.running = true
  fake.state = 'queued'
  assert.equal((await answer(buy)).status, 'queued')
  assert.equal(outgoing[0].queued, true)
  chat.queued.push({
    text: outgoing[0].text,
    admission_id: 'queued',
    status: 'queued',
  } as Chat['queued'][number])
  await assert.rejects(answer(buy), /already answered/)
  assert.equal(outgoing.length, 1)
})

test('two offers with the same v1 ID are ambiguous even when the submitted row matches', async (t) => {
  for (const [name, item, action] of [
    ['products', product, 'buy'],
    ['flights', flights[0], 'book'],
    ['hotels', hotels[0], 'book'],
  ] as const) {
    const source = tool('show_' + name, { [name]: [item, { ...item, note: 'Alternate choice' }] })
    const { answer, outgoing } = service(t, source)
    for (const i of [0, 1]) await assert.rejects(answer(await query(source, action, i)), /changed/)
    assert.equal(outgoing.length, 0)
  }
})

for (const [name, entries] of [
  ['flights', flights],
  ['hotels', hotels],
] as const) {
  test(
    name +
      ' reject stale terms and previous selections and never turn an uncertain switch into another booking',
    async (t) => {
      const source = tool('show_' + name, { [name]: entries })
      const { answer, chat, outgoing, fake } = service(t, source)
      const [a, b, c] = await Promise.all([0, 1, 2].map((i) => query(source, 'book', i)))
      chat.rows = [
        tool('show_' + name, { [name]: [{ ...entries[0], refundable: false }, ...entries.slice(1)] }),
      ]
      await assert.rejects(answer(a), /changed/)
      chat.rows = [source]
      await answer(a)
      chat.rows.push(receipt(outgoing[0]))
      await assert.rejects(answer(a), /already answered/)
      await assert.rejects(answer(b), /selected option changed/)
      await answer({ ...b, previous: a.token })
      chat.rows.push(receipt(outgoing[1]))
      await assert.rejects(answer({ ...c, previous: a.token }), /selected option changed/)
      chat.running = true
      await assert.rejects(answer({ ...c, previous: b.token }), /Wait/)
      chat.running = false
      fake.state = 'unknown'
      await answer({ ...c, previous: b.token })
      await assert.rejects(answer({ ...a, previous: b.token }), /unconfirmed/)
      assert.equal(outgoing.length, 3)
      for (const message of outgoing.slice(1)) {
        assert.match(message.text, /drop that one/)
        assert.match(message.text, /Do not make a reservation/)
      }
    },
  )
}

test('checkout stays attached to its original product across relisting and unrelated cancellations', async (t) => {
  const original = tool('show_products', { products: [product] }, 'first')
  const quote = tool('order_card', order, 'pending')
  const other = tool('order_card', { ...order, store: 'Other paper' }, 'other')
  const listed = tool('show_products', { products: [product] }, 'second')
  const { chat, outgoing, answer } = service(t, original)
  const buy = await query(listed, 'buy')
  const cancel = async (row: Message) => {
    const serviceForOrder = service(t, row)
    await serviceForOrder.answer(await query(row, 'cancel'))
    return receipt(serviceForOrder.outgoing[0])
  }
  const unrelated = await cancel(other)
  const exact = await cancel(quote)
  for (const rows of [
    [original, quote, listed],
    [listed, quote, unrelated],
    [listed, quote, other, unrelated],
    [listed, quote, other, exact],
    [quote, { ...exact, delivery: 'unknown' as const }, listed],
  ]) {
    chat.rows = rows
    await assert.rejects(answer(buy), /already answered/)
  }
  assert.equal(outgoing.length, 0)
  chat.rows = [original, quote, exact, listed]
  await answer(buy)
  assert.equal(outgoing.length, 1)
})

test('a reviewed request cannot follow a changed account, and a queued turn pauses handoff', async (t) => {
  const source = tool('order_card', order)
  const approve = await query(source, 'pay')
  let allowed = true
  const { answer, outgoing, chat, handoff } = service(t, source, () => allowed)
  const pending = answer(approve)
  allowed = false
  await assert.rejects(pending, /original account/)
  assert.equal(outgoing.length, 0)
  allowed = true
  await answer(approve)
  chat.rows.push(receipt(outgoing[0]))
  chat.queued.push({ text: 'Wait for me', status: 'queued', admission_id: 'later' } as Chat['queued'][number])
  await assert.rejects(handoff(approve), /latest order/)
  chat.queued = []
  assert.equal(await handoff(approve), order.approve_url)
})

test('a booking from a different result cannot clear the active pick for the selected itinerary', async (t) => {
  const source = tool('show_flights', { flights })
  const other = tool('show_flights', { flights: [{ ...flights[0], depart_time: '15:10' }] }, 'other')
  const { answer, outgoing, chat } = service(t, source)
  const first = await query(source, 'book')
  await answer(first)
  const different = service(t, other)
  await different.answer(await query(other, 'book'))
  chat.rows.push(receipt(outgoing[0]), receipt(different.outgoing[0]))
  await assert.rejects(answer({ ...first, previous: first.token }), /already answered/)
  assert.equal(outgoing.length, 1)
})
