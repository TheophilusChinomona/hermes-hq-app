import assert from 'node:assert/strict'
import test from 'node:test'
import { PlacePictures } from '../electron/placePictures'
import { appBrand, cardBrand } from '../src/shared/appBrand'
import { cardsFor } from '../src/shared/chatCards'
import { isOfferList, offerFacts, offerHeader, offerRow, offersShown } from '../src/shared/offerFacts'
import { dragged, placeView, scaleFor, spotAt, zoomed } from '../src/shared/placeMap'
import type { Message } from '../src/shared/types'
import { escapeBlocks, hasMarkup } from '../src/shared/userMarkdown'

const cards = (name: string, args: object) =>
  cardsFor({
    id: 'a',
    role: 'tool',
    name,
    args: JSON.stringify(args),
    result: '{"ok":true}',
    text: '',
    time: 1,
  } as Message)

const flight = (n: number, more = {}) => ({
  airline: 'Reed Air',
  flight_number: 'RA ' + n,
  origin: 'ELM',
  destination: 'OAK',
  depart_time: n + ':05',
  arrive_time: n + 3 + ':40',
  duration: '3h 35m',
  price: 100 + n,
  currency: 'USD',
  url: 'https://example.com/f' + n,
  stops: 1,
  cabin: 'Economy',
  ...more,
})

test('a list of flights shares its route and says what tells each one apart', () => {
  const list = cards('show_flights', {
    flights: [
      flight(1, { was: 140, badge: 'Cheapest', carry_on: '1 bag', refund_rule: 'Not refundable' }),
      flight(2, { fare_tier: 'Main' }),
    ],
    relaxed_filters: ['nonstop'],
  })
  assert.equal(isOfferList(list), true)
  assert.equal(isOfferList(list.slice(0, 1)), false)
  assert.deepEqual(offerHeader(list), { title: 'ELM → OAK', note: '', relaxed: 'nonstop' })
  assert.deepEqual(offerRow(list[0], list), {
    title: '1:05 – 4:40',
    detail: 'Reed Air · 3h 35m · 1 stop · Economy',
    extra: '1 bag · Not refundable',
    price: list[0].amount,
    was: '$140.00',
    badge: 'Cheapest',
  })
  assert.match(offerRow(list[1], list).detail, /1 stop · Main$/)
  const mixed = cards('show_flights', { trip: 'May 7', flights: [flight(1), flight(2, { origin: 'PNE' })] })
  assert.equal(offerHeader(mixed).title, 'May 7')
  assert.equal(offerRow(mixed[1], mixed).title, '2:05 – 5:40  ·  PNE → OAK')
})

test('a flight’s page has its legs, its rules and its reasons apart', () => {
  const [card] = cards('show_flights', {
    flights: [
      flight(1, {
        carry_on: '1 bag',
        change_rule: 'Free',
        aircraft: 'A220',
        why: ['Short stop'],
        caution: 'Tight connection',
        segments: [
          {
            origin: 'ELM',
            destination: 'PNE',
            depart_time: '1:05',
            arrive_time: '2:00',
            duration: '55m',
            airline: 'Reed Air',
            flight_number: 'RA 1',
            layover: '40 min in Pine',
          },
          { origin: 'PNE', destination: 'OAK', duration: '2h' },
          { origin: 'PNE' },
        ],
      }),
    ],
  })
  const facts = offerFacts(card)
  assert.deepEqual(
    facts.legs.map((leg) => [leg.route, leg.duration, leg.detail, leg.layover]),
    [
      ['ELM → PNE', '55m', '1:05 – 2:00 · Reed Air RA 1', '40 min in Pine'],
      ['PNE → OAK', '2h', '', ''],
    ],
  )
  assert.deepEqual(facts.rules, ['Carry-on · 1 bag', 'Changes · Free'])
  assert.deepEqual([facts.why, facts.caution], [['Short stop'], ['Tight connection']])
  assert.deepEqual(facts.details, ['Flight · RA 1', 'Aircraft · A220'])
})

test('a long list folds the way each kind does on iPhone', () => {
  assert.deepEqual(
    [
      offersShown('flight', 6),
      offersShown('hotel', 8),
      offersShown('shopping', 8),
      offersShown('shopping', 9),
      offersShown('hotel', 12),
    ],
    [4, 8, 8, 5, 5],
  )
})

test('stays and products say their rating, place, stock and price', () => {
  const stays = cards('show_hotels', {
    location: 'Oak City',
    hotels: [
      {
        name: 'Harbor House',
        price: 180,
        currency: 'USD',
        rating: 4.34,
        neighborhood: 'Quay',
        cancellation: 'Free cancellation until May 5',
        url: 'https://example.com/a',
      },
      {
        name: 'Reed Inn',
        price: 90,
        was: 120,
        currency: 'USD',
        address: '1 Example Road',
        url: 'https://example.com/b',
      },
    ],
  })
  assert.equal(offerHeader(stays).title, 'Oak City')
  assert.equal(offerRow(stays[0], stays).detail, '4.3/5 · Quay · Free cancellation')
  assert.deepEqual(
    [offerRow(stays[1], stays).detail, offerRow(stays[1], stays).price, offerRow(stays[1], stays).was],
    ['1 Example Road', '$90.00/nt', '$120.00'],
  )
  const products = cards('show_products', {
    currency: 'USD',
    products: [
      {
        title: 'Reed notebook',
        store: 'Paper Shop',
        price: 28,
        rating: 4.6,
        stock: 'in',
        url: 'https://example.com/n',
      },
      { title: 'Pond notebook', store: 'Paper Shop', price: 19, url: 'https://example.com/p' },
    ],
  })
  assert.match(offerRow(products[0], products).detail, /^Paper Shop · ★ 4\.6 · In stock$/)
})

test('a card finds its app by name, by its link’s own site or by its sender', () => {
  assert.deepEqual(appBrand('Slack — DM'), { slug: 'slack' })
  assert.deepEqual(appBrand('Gmail Work'), { slug: 'gmail' })
  assert.deepEqual(appBrand('MS Teams'), { slug: 'microsoft_teams' })
  assert.deepEqual(appBrand('Email', 'https://mail.google.com/mail/1'), { slug: 'gmail' })
  assert.deepEqual(appBrand('Email', 'https://mail.google.com.example.com/1'), { kind: 'mail' })
  assert.deepEqual(appBrand('Email', '', ['Ivy <fictional.reader@outlook.com>']), { slug: 'outlook' }) // leak-check: ok
  assert.deepEqual(appBrand('', 'https://docs.google.com/spreadsheets/d/1'), { slug: 'googlesheets' })
  assert.deepEqual(appBrand('Calendar'), { kind: 'calendar' })
  assert.equal(appBrand(''), undefined)
  assert.deepEqual(appBrand('Paper Shop', 'https://pay.papershop.example/a'), {
    app: 'papershop',
    site: 'https://pay.papershop.example/',
  })
  for (const link of [
    'https://example.com/papershop',
    'https://papershop.example.com/a',
    'http://papershop.example/a',
  ])
    assert.deepEqual(appBrand('Paper Shop', link), { app: 'papershop', site: undefined })
  assert.deepEqual(appBrand('constructor'), { app: 'constructor', site: undefined })
  const [draft] = cards('draft_message', {
    app: 'Email',
    to: 'jordan@gmail.com',
    from: 'wren@example.com',
    body: 'Hello',
  })
  assert.deepEqual(cardBrand(draft), { kind: 'mail' })
  const [ask] = cards('ask_to_act', { app: 'GitHub', question: 'Merge it?', choices: ['Yes', 'No'] })
  assert.deepEqual(cardBrand(ask), { slug: 'github' })
  assert.equal(cardBrand(cards('show_flights', { flights: [flight(1)] })[0]), undefined)
})

test('the map moves, zooms and stops where the iPhone’s does', () => {
  const home = spotAt(40.7829, -73.9654),
    per = scaleFor(40.7829, 0.012, 190)
  assert.ok(Math.abs(home.x - 0.294540555) < 1e-9 && home.y > 0.375 && home.y < 0.376)
  assert.deepEqual(spotAt(0, 0), { x: 0.5, y: 0.5 })
  assert.equal(zoomed(40, 190, per, true), per / 2)
  let far = per
  for (let i = 0; i < 40; i++) far = zoomed(40, 190, far, false)
  assert.equal(far, scaleFor(40, 60, 190))
  const moved = dragged(home, per, 100, -50)
  assert.ok(moved.x < home.x && moved.y > home.y)
  assert.ok(dragged({ x: 0.001, y: 0 }, 0.001, 10, 10).x > 0.98)
})

test('a map picture is asked for with numbers only, once, and again after a failure', async () => {
  const asked: string[][] = []
  let png = true
  const pictures = new PlacePictures(async (args) => {
    asked.push(args)
    return Buffer.from(png ? '\x89PNG....' : 'nothing', 'latin1')
  })
  const view = { x: 0.29, y: 0.37, per: 2.3e-7, width: 460, height: 190, dark: true }
  const [a, b] = await Promise.all([pictures.get(view), pictures.get({ ...view })])
  assert.ok(a?.startsWith('data:image/png;base64,') && a === b)
  assert.deepEqual(asked, [
    ['0.290000000000', '0.370000000000', '0.0000002300000000', '460', '190', '2', 'dark'],
  ])
  for (const bad of [
    undefined,
    null,
    'x',
    { ...view, x: '0.2; ls' },
    { ...view, per: 0 },
    { ...view, width: 1e6 },
    { ...view, y: NaN },
  ]) {
    assert.equal(placeView(bad), undefined)
    assert.equal(await pictures.get(bad as never), undefined)
  }
  assert.equal(asked.length, 1)
  png = false
  assert.equal(await pictures.get({ ...view, dark: false }), undefined)
  png = true
  assert.ok(await pictures.get({ ...view, dark: false }))
  assert.equal(await new PlacePictures(undefined).get(view), undefined)
})

test('your own message formats words and code, and keeps the lines you typed', () => {
  assert.ok(!hasMarkup('Plain words, 3 > 2 and that is it.\n- a list\n# A heading'))
  assert.ok(hasMarkup('Be **bold**') && hasMarkup('> quoted') && hasMarkup('see https://example.com'))
  assert.ok(!hasMarkup('*'.repeat(200_001)))
  assert.equal(
    escapeBlocks(
      '# Title\n- one\n+ two\n* three\n1. four\n2) five\n| a | b |\n|---|---|\n---\n<b>\n[x]: y\n*word* and -5',
    ),
    '\\# Title\n\\- one\n\\+ two\n\\* three\n1\\. four\n2\\) five\n\\| a | b |\n\\|---|---|\n\\---\n\\<b>\n\\[x]: y\n*word* and -5',
  )
  assert.equal(escapeBlocks('    deep\n\tdeeper'), '    deep\n    deeper')
  assert.equal(escapeBlocks('> # quoted'), '> \\# quoted')
  assert.equal(
    escapeBlocks('```sh\r\n# stays\n  - stays\n```\n# after'),
    '```sh\n# stays\n  - stays\n```\n\\# after',
  )
  assert.equal(escapeBlocks('~~~~\n~~~\n~~~~\n- x'), '~~~~\n~~~\n~~~~\n\\- x')
})
