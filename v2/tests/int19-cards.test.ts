import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { cardId, cardsFor, paymentApproval, reviewDetails, type Card } from '../src/shared/chatCards'
import {
  bookings,
  cardChoices,
  cardMessage,
  cardReceipt,
  comparisonTerms,
  decisionState,
  expiresAt,
} from '../src/shared/cardActions'
import { toMessages } from '../src/shared/messages'
import type { Message } from '../src/shared/types'

const now = 1800000000000
const tool = (name: string, args: Record<string, unknown>, result: unknown = { ok: true }) =>
  toMessages([
    { role: 'tool', name, timestamp: now / 1000, args, tool_call_id: name, text: JSON.stringify(result) },
  ])[0]
const user = (text: string) => toMessages([{ role: 'user', text }])[0]
const wire = async (card: Card, action: string, entry = '', previous?: Card) => {
  const choice = cardChoices(card, previous).find((c) => c.action === action)
  assert.ok(choice, 'Missing ' + action)
  return cardMessage(card, await cardId(card), choice, entry, previous)
}
const v1 = (kind: string, ...parts: string[]) =>
  kind + '-' + createHash('sha256').update(parts.join('\n')).digest('hex').slice(0, 8)
const product = {
  title: 'Ripple pad',
  store: 'Willow Works',
  stock: 'in',
  price: 18,
  url: 'https://willow.example.test/pad',
  currency: 'CAD',
  options: [
    { name: 'Paper', value: 'Dot', values: ['Dot', 'Plain'] },
    { name: 'Format', value: 'A5' },
  ],
}
const quote = {
  store: product.store,
  currency: 'CAD',
  total: 17,
  items: [{ title: product.title, qty: 1, price: 18, options: product.options }],
  charges: [{ label: 'Credit', amount: -1 }],
  pay_with: 'Shop Pay · Visa ending 1234',
}
const flight = {
  airline: 'Lark Air',
  flight_number: 'LK 11',
  origin: 'elm',
  destination: 'oak',
  price: 127,
  depart_time: '22:40',
  arrive_time: '06:15 +1',
  fare_tier: 'Basic',
  checked_bag: 'Extra fee',
  change_rule: 'No changes',
  refund_rule: 'No refund',
  carry_on: 'One bag',
  url: 'https://lark.example.test/11',
  segments: [
    { from: 'ELM', to: 'PNE', depart_time: '22:40', arrive_time: '23:55', layover: '1h 10m' },
    { from: 'PNE', to: 'OAK', departTime: '01:05', arriveTime: '06:15 +1' },
  ],
}
const stay = {
  name: 'Elm Lodge',
  address: 'Oak Square',
  stars: 3,
  rating: 8.8,
  room: 'Twin',
  pricePerNight: 80,
  total_price: 179,
  taxes: 19,
  cancellation: 'No free cancellation',
  refundable: false,
  url: 'https://stays.example.test/elm',
}
const trip = { location: 'Oak Square', checkIn: 'May 7', checkOut: 'May 9', guests: 'Two guests' }

test('the pinned v1 shopping vectors still address the same product and order', async () => {
  const store = 'Example Outfitters'
  const title = 'Trail Runner 2'
  const [listed] = cardsFor(
    tool('show_products', {
      products: [{ title, store, url: 'https://example.com/p/trail-runner-2' }],
    }),
  )
  assert.equal(await cardId(listed), 'p-d6dc20a2')
  const args = {
    store,
    total: 140.39,
    currency: 'USD',
    items: [
      { title, qty: 1 },
      { title: 'Wool Socks', qty: 2 },
    ],
  }
  const [order] = cardsFor(tool('order_card', args))
  assert.equal(await cardId(order), 'o-4a928c2e')
  assert.notEqual(await cardId(cardsFor(tool('order_card', { ...args, total: 140.4 }))[0]), 'o-4a928c2e')
})

test('keep the first twelve valid products and the complete selected offer', async () => {
  const products = [
    ...Array.from({ length: 25 }, () => ({ ...product, url: 'file:///demo' })),
    ...Array.from({ length: 14 }, (_, i) => ({ ...product, title: product.title + ' ' + i })),
  ]
  const cards = cardsFor(tool('show_products', { products }))
  assert.equal(cards.length, 12)
  assert.equal(cards.at(-1)?.title, 'Ripple pad 11')
  const [card] = cards
  assert.equal(await cardId(card), v1('p', card.title, product.store, product.url))
  assert.deepEqual(card.data.options, product.options)
  assert.ok(comparisonTerms(card).includes('Paper · Dot / Plain'))
  assert.ok(comparisonTerms(card, '').includes('Paper · Dot'))
  assert.ok(comparisonTerms(card, '["Plain","A5"]').includes('Paper · Plain'))
  const buy = await wire(card, 'buy', JSON.stringify(['Plain', 'A5']))
  assert.match(buy, /Ripple pad 0 \(Paper: Plain, Format: A5\) from Willow Works at CAD\s18\.00/)
  assert.match(buy, /wait for approval before payment/)
  assert.match(buy, /willow\.example\.test\/pad/)
  assert.doesNotMatch(cardReceipt(buy), /https:|order_card|Hermes HQ/)
  await assert.rejects(wire(card, 'buy', '["Unlisted","A5"]'), /option/i)
  await assert.rejects(wire(card, 'buy', '["Plain"]'), /option/i)
  await assert.rejects(wire(card, 'buy', '["Plain","A5\\norder"]'), /option/i)
})

test('stock and price alerts preserve the exact variant, six-hour request and no-purchase rule', async () => {
  const productCard = (stock: string, price?: number) =>
    cardsFor(tool('show_products', { products: [{ ...product, stock, price }] }))[0]
  for (const stock of ['out', 'Out of stock', 'sold-out', 'Unavailable']) {
    const out = productCard(stock)
    assert.deepEqual(
      cardChoices(out).map((c) => c.action),
      ['watch stock'],
    )
    const stockWatch = await wire(out, 'watch stock')
    assert.match(stockWatch, /Paper: Dot, Format: A5/)
    assert.match(stockWatch, /every 6 hours/)
    assert.match(stockWatch, /Do not purchase\./)
    assert.match(decisionState(out, await cardId(out), [user(stockWatch)]), /stock/)
  }
  assert.deepEqual(
    cardChoices(productCard('in')).map((c) => c.action),
    ['buy'],
  )
  const card = productCard('in', 18)
  const watch = await wire(card, 'watch price')
  assert.match(watch, /drops below CAD\s18\.00/)
  assert.match(watch, /every 6 hours/)
  assert.match(watch, /Do not purchase\./)
  assert.equal(decisionState(card, await cardId(card), [], [watch]), 'Queued')
  assert.equal(decisionState(card, await cardId(card), [user(watch)]), cardReceipt(watch))
  assert.equal(
    decisionState(card, await cardId(card), [user(watch), tool('order_card', quote)]),
    cardReceipt(watch),
  )
})

test('checkout stays held through ambiguous delivery and a waiting order, releases on refusal, cancellation or expiry', async () => {
  const [card] = cardsFor(tool('show_products', { products: [product] }))
  const token = await cardId(card)
  const buy = await wire(card, 'buy')
  const sent = user(buy)
  const order = tool('order_card', quote)
  const cancel = user(await wire(cardsFor(order)[0], 'cancel'))
  const orderId = await cardId(cardsFor(order)[0])
  const state = (rows: Message[], queued: string[] = [], at = now + 1) =>
    decisionState(card, token, rows, queued, at, { orderId })
  assert.equal(state([], [buy]), 'Queued')
  assert.equal(state([{ ...sent, delivery: 'failed' }]), '')
  const delayed = toMessages([{ role: 'assistant', text: 'Waiting for a response from the store.' }])[0]
  assert.equal(state([sent, delayed]), cardReceipt(buy))
  assert.equal(state([{ ...sent, delivery: 'unknown' }, order, cancel]), 'Delivery unconfirmed')
  assert.ok(state([sent, order]))
  assert.ok(state([order]))
  assert.ok(state([sent, order, { ...cancel, delivery: 'queued' }]))
  assert.equal(state([sent, order, cancel]), '')
  assert.equal(state([sent, order, cancel], [buy]), 'Queued')
  assert.equal(state([sent, order], [], now + 86400000), '')
  assert.equal(state([sent, tool('order_card', quote, { order: 'failed' })]), '')
  assert.equal(state([sent, tool('order_card', quote, { ok: false })]), '')
  assert.equal(state([sent, { ...order, toolFailed: true }]), '')
  assert.equal(state([sent, tool('order_card', quote, { status: 'refused' })]), '')
  assert.ok(state([sent, tool('order_card', quote, { status: 'charged', ok: false })]))
  const other = tool('order_card', { ...quote, store: 'Other shop' })
  const unrelatedCancel = user(await wire(cardsFor(other)[0], 'cancel'))
  assert.ok(decisionState(card, token, [sent, order, unrelatedCancel], [], now + 1, { orderId }))
  assert.equal(decisionState(card, token, [sent, order, cancel], [], now + 1, { orderId }), '')
  assert.ok(
    state([sent, tool('order_card', quote, { id: await cardId(cardsFor(order)[0]) }), unrelatedCancel]),
  )
  assert.ok(state([sent, order, user(await wire(cardsFor(order)[0], 'pay'))]))
  const update = tool('show_products', { products: [{ ...product, price: 20 }] })
  assert.equal(state([update]), 'Replaced')
})

test('exact Shop Pay review keeps the wire identity, preserves credits, and carries no service secret', async () => {
  const [card] = cardsFor(tool('order_card', quote))
  assert.equal(await cardId(card), v1('o', product.store, '17.00', 'CAD', '1 x Ripple pad'))
  assert.match(card.details.join('\n'), /Credit · −CAD\s1\.00/)
  assert.match(cardChoices(card)[0].label, /Shop Pay.*CAD\s17\.00/)
  const direct = await wire(card, 'pay')
  assert.match(direct, /Pay exactly this total/)
  assert.match(direct, /Shop Pay/)
  assert.match(direct, /options/)
  assert.doesNotMatch(direct, /Visa|1234/)
  const cancellation = await wire(card, 'cancel')
  assert.match(cancellation, /Nothing should be charged/)
  for (const approve_url of [
    'https://app.link.com/activity/approve/mock_1',
    'https://www.paypal.com/checkoutnow?token=mock_2',
  ]) {
    const [external] = cardsFor(tool('order_card', { ...quote, approve_url }))
    const message = await wire(external, 'pay')
    assert.match(message, /Do not pay separately/)
    assert.doesNotMatch(message, /mock_|Place this order now|Shop Pay/)
    assert.match(cardReceipt(message), /^Sent to (Link|PayPal) for approval$/)
  }
})

test('refuse ambiguous, contradictory, rounded and already-settled orders, including result-only status changes', () => {
  for (const patch of [
    { total: 17.005 },
    { total: '17.00001' },
    { currency: 'USD$', total: 17 },
    { currency: 'ZZZ' },
    { currency: '' },
    { currency: {} },
    { items: [{ title: product.title, qty: true }] },
    { items: [{ title: 'One\nTwo' }] },
    { items: [{ title: product.title, price: 18.001 }] },
    { items: [{ title: product.title, currency: 'EUR', price: 18 }] },
    { charges: [{ label: 'Tax', amount: '??' }] },
    { charges: [{ label: 'Tax', amount: 0.001 }] },
    { approve_url: {} },
    { approve_url: 'https://other.test/pay' },
    {
      approve_url: 'https://app.link.com/activity/approve/mock',
      approveUrl: 'https://www.paypal.com/checkoutnow',
    },
    { canceled: true },
    { paid: true },
    { status: 'declined' },
    { status: 'refunded' },
    { status: 'charged' },
    { status: 'processing' },
    { submitted: true },
    { pay_with: {} },
    { payWith: 'Another method' },
    { ship_to: 'Hidden address' },
    { ship_to: { name: 'Morgan', address: [1] } },
    { ship_to: { name: 'Morgan' }, shipTo: { name: 'Lee' } },
    { expires_at: 'invalid' },
  ]) {
    assert.deepEqual(
      cardsFor(tool('order_card', { ...quote, ...patch })).flatMap((c) => cardChoices(c)),
      [],
      JSON.stringify(patch),
    )
  }
  for (const result of [
    { order: 'expired' },
    { status: 'paid' },
    { cancelled: true },
    { order: 'cancelled' },
    { status: 'failed' },
  ]) {
    assert.deepEqual(
      cardsFor(tool('order_card', quote, result)).flatMap((c) => cardChoices(c)),
      [],
    )
  }
  const current = tool('order_card', quote)
  const mismatch = cardsFor(
    tool('order_card', { ...quote, total: 21, approve_url: 'https://app.link.com/activity/approve/test' }),
  )[0]
  assert.deepEqual(
    cardChoices(mismatch).map((c) => c.action),
    ['cancel'],
  )
  assert.equal(mismatch.approval, undefined)
  assert.match(mismatch.details.join(' '), /don’t match/)
  assert.deepEqual(cardChoices(cardsFor({ ...current, time: 0 })[0]), [])
  const earlier = now / 1000 + 90
  assert.equal(
    expiresAt(cardsFor(tool('order_card', { ...quote, expires_at: String(earlier) }))[0]),
    earlier * 1000,
  )
  assert.equal(expiresAt(cardsFor(tool('order_card', quote, { expires_at: earlier }))[0]), earlier * 1000)
  assert.equal(
    expiresAt(cardsFor(tool('order_card', quote, { expires_at: earlier * 1000 }))[0]),
    earlier * 1000,
  )
  assert.equal(
    expiresAt(cardsFor(tool('order_card', quote, { deadline_at: String(earlier * 1000) }))[0]),
    earlier * 1000,
  )
})

test('an ordinary item, site or offer link cannot double as a payment handoff', () => {
  const approve_url = 'https://app.link.com/activity/approve/mock'
  for (const url of [
    'https:///app.link.com/activity/approve/mock',
    'https://@app.link.com/activity/approve/mock',
    approve_url + '#unreviewed',
    'https://%61pp.link.com/activity/approve/mock',
    'https://www.paypal.com/checkoutnow/../other',
    'https://app.link.com:443/activity/approve/mock',
  ])
    assert.equal(paymentApproval(url), undefined, url)
  assert.equal(cardsFor(tool('order_card', { ...quote, approve_url, site: approve_url }))[0].link, undefined)
  assert.deepEqual(cardsFor(tool('show_products', { products: [{ ...product, url: approve_url }] })), [])
  const signed = 'https://www.paypal.com/agreements/approve?token=a%2Fb'
  assert.equal(paymentApproval(signed)?.url, signed)
  for (const url of [
    'https://app.link.com/%61ctivity/approve/demo',
    'https://www.paypal.com//checkoutnow',
    'https://www.paypal.com./cgi-bin/webscr',
  ]) {
    assert.deepEqual(cardsFor(tool('show_products', { products: [{ ...product, url }] })), [])
  }
})

test('v1 departure participates in flight identity and the booking includes the itinerary and paid-action boundary', async () => {
  const [card] = cardsFor(tool('show_flights', { trip: 'May 6 · Two travelers', flights: [flight] }))
  assert.equal(await cardId(card), v1('f', flight.airline, 'ELM', 'OAK', flight.depart_time, flight.url))
  assert.match(card.details.join(' '), /22:40.*06:15 \+1.*1 stop/)
  const terms = comparisonTerms(card).join('\n')
  for (const text of ['Basic', 'No changes', 'No refund', 'One bag', 'Extra fee', '23:55', '01:05']) {
    assert.ok(terms.includes(text), text)
  }
  const booking = await wire(card, 'book')
  assert.match(booking, /LK 11.*ELM → OAK.*22:40.*06:15 \+1/)
  assert.match(booking, /May 6 · Two travelers/)
  assert.match(booking, /Stop before payment/)
  assert.match(booking, /reservation/)
  assert.doesNotMatch(cardReceipt(booking), /Hermes HQ|Trip:|Stop before payment|https:/)
  const partial = cardsFor(
    tool('show_flights', { flights: [{ ...flight, depart_time: '', segments: [] }] }),
  )[0]
  assert.match(partial.details.join(' '), /06:15 \+1/)
  assert.doesNotMatch(partial.details.join(' '), /Nonstop|stops/)
  const invalid = [0, -3, 10_000_000, 1.005].map((price) => ({ ...flight, price }))
  assert.deepEqual(cardsFor(tool('show_flights', { flights: invalid })), [])
})

test('the stay keeps nightly and total rates distinct and carries guests, dates, fees and refund restrictions', async () => {
  const [card] = cardsFor(tool('show_hotels', { ...trip, hotels: [stay] }))
  assert.equal(await cardId(card), v1('h', stay.name, stay.address, stay.url))
  assert.equal(card.amount, '$179.00 total')
  assert.match(card.details.join(' '), /\$80\.00 per night/)
  assert.match(comparisonTerms(card).join(' '), /Hotel class · 3 stars.*Guest rating · 4\.4\/5/)
  const watch = await wire(card, 'watch price')
  assert.match(watch, /below \$80\.00 per night/)
  assert.match(watch, /May 7.*May 9.*Two guests/)
  assert.match(watch, /Do not book/)
  const booking = await wire(card, 'book')
  assert.match(booking, /Twin/)
  assert.match(booking, /No free cancellation/)
  assert.match(booking, /Taxes · \$19\.00/)
  assert.match(booking, /Refundable · No/)
  const [restricted] = cardsFor(
    tool('show_hotels', { hotels: [{ ...stay, free_cancellation: true, was: 70 }] }),
  )
  assert.doesNotMatch(comparisonTerms(restricted).join(' '), /Free cancellation · Yes|Previously/)
  assert.match(booking, /reservation/)
  const [totalOnly] = cardsFor(tool('show_hotels', { hotels: [{ ...stay, pricePerNight: undefined }] }))
  assert.match(await wire(totalOnly, 'watch price'), /below \$179\.00 total/)
})

for (const kind of ['flight', 'hotel'] as const) {
  test(kind + ' switches use only the latest pick and acknowledge queued changes in order', async () => {
    const list = [1, 2, 3].map((i) =>
      kind === 'flight'
        ? { ...flight, depart_time: '1' + i + ':05', url: flight.url + i }
        : { ...stay, name: 'Elm ' + i, url: stay.url + i },
    )
    const source = tool('show_' + kind + 's', { [kind + 's']: list, ...trip })
    const cards = cardsFor(source)
    const ids = await Promise.all(cards.map(cardId))
    const first = await wire(cards[0], 'book')
    const second = await wire(cards[1], 'book', '', cards[0])
    const third = await wire(cards[2], 'book', '', cards[1])
    assert.match(
      third,
      kind === 'flight' ? /12:05.*drop that one/ : /Elm 2 I asked for before: drop that one/,
    )
    assert.doesNotMatch(third, kind === 'flight' ? /11:05/ : /Elm 1 /)
    const rows = [user(first)]
    assert.deepEqual(bookings(cards, ids, rows, [second, third]), ids)
    assert.equal(decisionState(cards[0], ids[0], rows, [second, third]), '')
    assert.equal(decisionState(cards[1], ids[1], rows, [second, third]), '')
    assert.equal(decisionState(cards[2], ids[2], rows, [second, third]), 'Queued')
    assert.ok(decisionState(cards[2], ids[2], [{ ...user(first), delivery: 'unknown' }]))
    assert.equal(
      decisionState(cards[0], ids[0], [user(first), { ...source, id: 'repeat' }]),
      cardReceipt(first),
    )
    assert.deepEqual(bookings(cards, ids, [{ ...source, id: 'repeat' }, user(first)], []), [])
    assert.equal(decisionState(cards[0], ids[0], [], []), '')
    assert.notEqual(reviewDetails(cards[0]), reviewDetails({ ...cards[0], amount: 'Different' }))
  })
}
