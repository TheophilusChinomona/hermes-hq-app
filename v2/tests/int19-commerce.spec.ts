import type { ElectronApplication, Locator, Page, TestInfo } from '@playwright/test'
import { expect, jasper, test, type Fixture } from './support/fixture'

const tool = (name: string, args: Record<string, unknown>, row_id = 901) => ({
  role: 'tool',
  name,
  args,
  row_id,
  tool_call_id: 'mock-' + row_id,
  text: '{"ok":true}',
  timestamp: Date.now() / 1000,
})
const product = {
  title: 'Reed notebook',
  price: 28,
  currency: 'EUR',
  store: 'Rain Paper',
  stock: 'in',
  url: 'https://rain.example.test/notebook',
  image: 'https://pictures.example.test/a',
  images: ['https://pictures.example.test/a', 'https://pictures.example.test/b', 'file:///invalid'],
  options: [
    { name: 'Cover', value: 'Plum', values: ['Plum', 'Ochre'] },
    { name: 'Size', value: 'A5' },
  ],
  specs: [{ label: 'Paper', value: '90 gsm' }],
  why: ['Flat binding'],
  caution: ['No elastic'],
  offers: [{ store: 'Lake Paper', price: 35, stock: 'in', url: 'https://lake.example.test/notebook' }],
}
const quote = () => ({
  store: product.store,
  currency: 'EUR',
  total: 28,
  pay_with: 'Shop Pay · Visa ending 1234',
  items: [{ title: product.title, qty: 1, price: 28, options: [{ name: 'Cover', value: 'Ochre' }] }],
  ship_to: { name: 'Ivy Moss', address: 'Willow Court' },
})
const flight = (i: number) => ({
  airline: 'Maple Air',
  origin: i === 3 ? 'PNE' : 'ELM',
  destination: 'OAK',
  depart_time: '2' + i + ':40',
  arrive_time: '07:20 +1',
  flight_number: 'MA ' + i,
  price: 200 + i,
  currency: 'USD',
  checked_bag: 'Extra fee',
  change_rule: 'No changes',
  fare_tier: 'Basic',
  stops: 1,
  url: 'https://maple.example.test/' + i,
})
const hotel = (i: number) => ({
  name: 'Lark Lodge ' + i,
  total_price: 180 + i,
  pricePerNight: 80,
  fees: 20 + i,
  rating: 8.8,
  stars: 3,
  cancellation: i === 1 ? 'Free cancellation until May 5' : 'No free cancellation',
  refundable: i === 1,
  room: 'Twin',
  amenities: ['Courtyard'],
  latitude: 41.5,
  longitude: -87.3,
  image: 'https://pictures.example.test/lodge-' + i,
  url: 'https://stays.example.test/' + i,
})
const button = (scope: Locator, name: string) => scope.getByRole('button', { name, exact: true })
const sends = (server: Fixture) => server.calls.filter((c) => c.method === 'prompt.submit')
const submitted = (server: Fixture) => sends(server).map((c) => c.params.text as string)
// Several offers read as a short list. Each one opens a page with its card.
async function openOffer(page: Page, index: number) {
  const sheet = page.locator('.offer-page')
  if (await sheet.count()) await sheet.getByRole('button', { name: 'Close dialog' }).press('Enter')
  await expect(sheet).toHaveCount(0)
  await page.locator('.offer-row').nth(index).press('Enter')
  const card = sheet.locator('.result-card')
  await expect(card).toHaveCount(1)
  return card
}
const returned = (server: Fixture) => expect.poll(() => server.active.has('jasper-main')).toBe(false)
async function recordLinks(app: ElectronApplication) {
  const links = await app.evaluateHandle(({ shell }) => {
    const opened: string[] = []
    shell.openExternal = async (url) => {
      opened.push(url)
    }
    return opened
  })
  return () => links.jsonValue()
}

async function inspect(page: Page, card: Locator, info: TestInfo, name: string) {
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
    expect(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true)
    expect(await card.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThan(2)
    const submit = card.locator('form button[type="submit"]')
    await expect(submit).toBeInViewport({ ratio: 0.98 })
    await expect
      .poll(() =>
        submit.evaluate((el) => {
          const box = el.getBoundingClientRect()
          return [box.left + 10, box.left + box.width / 2, box.right - 10].every((x) =>
            el.contains(document.elementFromPoint(x, box.top + box.height / 2)),
          )
        }),
      )
      .toBe(true)
    const path = info.outputPath(name + '-' + colorScheme + '.png')
    if (await page.evaluate(() => innerWidth <= 520)) await page.screenshot({ path, scale: 'css' })
    else await card.screenshot({ path, scale: 'css' })
  }
}

test('compare products, select a supplied variant, back out and prepare checkout once with the draft intact', async ({
  hq: { app, page, server, resize },
}, info) => {
  const opened = await recordLinks(app)
  server.threads.get('jasper-main')!.push(
    tool('show_products', {
      products: [product, { ...product, title: 'Pond notebook', price: undefined, stock: 'out' }],
      follow_ups: ['Find more paper'],
    }),
  )
  await jasper(page)
  await resize(520, 500)
  const draft = page.locator('#composer')
  await draft.fill('Keep this separate')
  const compare = page.locator('.result-stack > details.result-card')
  await compare.locator('summary').press('Enter')
  await expect(compare).toContainText('Compare 2 products')
  await expect(compare).toContainText('90 gsm')
  await expect(compare).toContainText('No elastic')
  await expect(compare).toContainText('Lake Paper')
  await expect(compare).toContainText('Plum / Ochre')
  await expect(page.locator('.offer-row')).toHaveCount(2)
  const pond = await openOffer(page, 1)
  await expect(button(pond, 'Notify when available')).toBeVisible()
  await expect(button(pond, 'Buy')).toHaveCount(0)
  await expect(button(pond, 'Watch price')).toHaveCount(0)
  const card = await openOffer(page, 0)
  await expect(card).toContainText('Flat binding')
  await expect(card).toContainText('Lake Paper')
  const photos = card.getByRole('group', { name: /Photos of Reed notebook/ })
  await photos.dispatchEvent('wheel', { deltaX: 45, deltaY: 1 })
  await card.getByRole('button', { name: /View photo 2 of 2/ }).press('ArrowLeft')
  await card.getByRole('button', { name: /View photo 1 of 2/ }).press('ArrowRight')
  await card.getByRole('button', { name: /View photo 2 of 2/ }).press('Enter')
  await card.getByRole('button', { name: 'Open rain.example.test' }).press('Enter')
  await expect.poll(opened).toEqual(['https://pictures.example.test/b', product.url])
  const cover = card.getByRole('combobox', { name: 'Cover' })
  await cover.selectOption('Ochre')
  const buy = button(card, 'Buy')
  await buy.press('Enter')
  const review = card.locator('form')
  await expect(review).toContainText('Cover · Ochre')
  await expect(review).not.toContainText('Cover · Plum')
  await expect(review).toContainText('Size · A5')
  await expect(review).toContainText('EUR')
  await button(review, 'Back').press('Escape')
  await expect(buy).toBeFocused()
  await expect(cover).toHaveValue('Ochre')
  await buy.press('Space')
  await inspect(page, card, info, 'product-review-520')
  expect(sends(server)).toHaveLength(0)
  const prepare = button(review, 'Prepare checkout')
  await prepare.evaluate((el: HTMLButtonElement) => {
    el.click()
    el.click()
  })
  await expect(card.locator('.result-receipt')).toContainText('Cover: Ochre')
  await expect(page.getByText('Find more paper', { exact: true })).toHaveCount(0)
  await expect(draft).toHaveValue('Keep this separate')
  expect(submitted(server)).toHaveLength(1)
  expect(submitted(server)[0]).toContain('wait for approval before payment')
  expect(submitted(server)[0]).not.toMatch(/Keep this separate|Pay exactly/)
  await returned(server)
  await expect(button(card, 'Buy')).toHaveCount(0)
  server.threads.get('jasper-main')!.push(tool('order_card', quote(), 902))
  await page.reload()
  await expect(page.locator('.offer-row').first()).toContainText('Order awaiting approval')
  await openOffer(page, 0)
  await expect(card.locator('.result-receipt')).toHaveText('Order awaiting approval')
  await expect(button(card, 'Buy')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(card).toHaveCount(0)
  const order = page.locator('.result-card.order')
  await order.locator('summary').press('Enter')
  await expect(order).toContainText('Cover · Ochre')
  await expect(order).not.toContainText('Cover · Plum')
  await expect(order.getByRole('button', { name: /Reed notebook · rain/ })).toBeVisible()
  await button(order, 'Cancel order').click()
  await button(order.locator('form'), 'Cancel order').press('Enter')
  await expect(order.locator('.result-receipt')).toHaveText('Cancel the order')
  await openOffer(page, 0)
  await expect(buy).toBeEnabled()
  expect(submitted(server)).toHaveLength(2)
  expect(submitted(server)[1]).toContain('Nothing should be charged.')
  expect(await opened()).toHaveLength(2)
})

test('a refreshed product or variant cannot be accepted from an older review', async ({
  hq: { server, page },
}) => {
  const offer = { ...product }
  server.threads.get('jasper-main')!.push(tool('show_products', { products: [offer] }))
  await jasper(page)
  const card = page.locator('.result-card.shopping')
  await card.getByRole('combobox', { name: 'Cover' }).selectOption('Ochre')
  await button(card, 'Buy').click()
  offer.options = [{ name: 'Cover', value: 'Plum', values: ['Plum'] }]
  await button(card, 'Prepare checkout').click()
  await expect(card.getByRole('alert')).toContainText('changed')
  expect(sends(server)).toHaveLength(0)
  await page.reload()
  await button(card, 'Watch price').press('Enter')
  offer.price = 35
  await button(card, 'Request alert').press('Enter')
  await expect(card.getByRole('alert')).toContainText('changed')
  expect(sends(server)).toHaveLength(0)
})

for (const [stock, choice, marker] of [
  ['in', 'Watch price', 'watch price'],
  ['out', 'Notify when available', 'watch stock'],
]) {
  test(
    choice + ' requests only a six-hour alert and remembers it on reload',
    async ({ hq: { server, page } }) => {
      const offer = { ...product, stock, price: stock === 'out' ? undefined : 28 }
      server.threads.get('jasper-main')!.push(tool('show_products', { products: [offer] }))
      await jasper(page)
      const card = page.locator('.result-card.shopping')
      await button(card, choice).press('Enter')
      await expect(card.locator('form')).toContainText('every 6 hours')
      expect(sends(server)).toHaveLength(0)
      await button(card, 'Request alert').press('Enter')
      const receipt = card.locator('.result-receipt')
      await expect(receipt).toBeVisible()
      const shown = await receipt.innerText()
      expect(submitted(server)).toHaveLength(1)
      expect(submitted(server)[0]).toContain(': ' + marker + ']')
      expect(submitted(server)[0]).toMatch(/every 6 hours.*Do not purchase/)
      await page.reload()
      await expect(receipt).toHaveText(shown)
      await expect(button(card, choice)).toHaveCount(0)
      expect(sends(server)).toHaveLength(1)
    },
  )
}

for (const kind of ['flight', 'hotel'] as const) {
  const data = () =>
    kind === 'flight'
      ? { trip: 'May 7 · Two travelers', flights: [1, 2, 3].map(flight), follow_ups: ['Other trips'] }
      : {
          location: 'Oak City',
          check_in: 'May 7',
          check_out: 'May 9',
          guests: 'Two guests',
          hotels: [1, 2, 3].map(hotel),
          follow_ups: ['Other trips'],
        }
  test(
    kind + ' review shows the exact offer, switches twice and starts fresh on a repeated search',
    async ({ hq: { app, page, server, resize } }, info) => {
      const opened = await recordLinks(app)
      const rows = server.threads.get('jasper-main')!
      const name = 'show_' + kind + 's'
      rows.push(tool(name, data()))
      await jasper(page)
      await resize(520, 500)
      const cards = page.locator('.offer-row')
      await expect(cards).toHaveCount(3)
      if (kind === 'flight') {
        await expect(cards.last()).toContainText('PNE → OAK')
      } else {
        await openOffer(page, 2)
        await expect(page.locator('.offer-page')).toContainText('No free cancellation')
      }
      const first = await openOffer(page, 0)
      if (kind === 'flight') {
        await expect(first).toContainText('ELM → OAK')
        await expect(first).toContainText('07:20 +1')
        await expect(first).toContainText('Checked bags · Extra fee')
      } else {
        await expect(first).toContainText('Hotel class · 3 stars')
        await expect(first).toContainText('Guest rating · 4.4/5')
        await expect(first).toContainText('$80.00 per night')
        await expect(first).toContainText('$181.00 total')
        await expect(first).toContainText('Free cancellation until May 5')
        await first.getByRole('button', { name: /View photo/ }).click()
        await first.getByRole('button', { name: /View map/ }).click()
        await expect.poll(opened).toEqual([hotel(1).image, 'https://maps.apple.com/?ll=41.5,-87.3'])
      }
      await button(first, 'Book').press('Enter')
      await expect(first.locator('form')).toContainText('May 7')
      await expect(first.locator('form')).toContainText('before making a reservation')
      await inspect(page, first, info, kind + '-review-520')
      expect(sends(server)).toHaveLength(0)
      await button(first, 'Request booking').press('Enter')
      for (const i of [1, 2]) {
        await expect(page.locator('.offer-page .result-receipt')).toBeVisible()
        await expect(page.getByText('Other trips', { exact: true })).toHaveCount(0)
        await returned(server)
        const next = await openOffer(page, i)
        await button(next, 'Book instead').press('Enter')
        await expect(next.locator('form')).toContainText(
          kind === 'flight' ? flight(i).depart_time : hotel(i).name,
        )
        await button(next, 'Switch selection').evaluate((el: HTMLButtonElement) => {
          el.click()
          el.click()
        })
      }
      await expect(page.locator('.offer-page .result-receipt')).toBeVisible()
      const messages = submitted(server)
      expect(messages).toHaveLength(3)
      expect(messages[0]).not.toContain('drop that one')
      expect(messages[1]).toContain('drop that one')
      expect(messages[2]).toContain(kind === 'flight' ? flight(2).depart_time : hotel(2).name)
      expect(messages[2]).not.toContain(kind === 'flight' ? flight(1).depart_time : hotel(1).name)
      for (const message of messages)
        expect(message).toMatch(/Stop before payment.*Do not make a reservation/)
      await returned(server)
      await page.reload()
      await openOffer(page, 2)
      await expect(page.locator('.offer-page .result-receipt')).toBeVisible()
      await expect(page.locator('.user .bubble').last()).not.toContainText('Hermes HQ')
      await expect(button(await openOffer(page, 0), 'Book instead')).toBeVisible()
      rows.push(tool(name, data(), 902))
      await page.reload()
      await expect(cards).toHaveCount(6)
      await expect(button(await openOffer(page, 5), 'Book')).toBeEnabled()
      await expect(page.getByText('Other trips', { exact: true })).toHaveCount(1)
      expect(sends(server)).toHaveLength(3)
    },
  )

  test(
    kind + ' watch includes the original trip and a changed fare or policy requires review again',
    async ({ hq: { server, page, resize } }, info) => {
      const listing = data()
      server.threads.get('jasper-main')!.push(tool('show_' + kind + 's', listing))
      await jasper(page)
      await resize(1440, 900)
      const card = await openOffer(page, 0)
      const watch = kind === 'flight' ? 'Watch fare' : 'Watch rate'
      await button(card, watch).press('Enter')
      if (listing.flights) listing.flights[0].price = 312
      if (listing.hotels) listing.hotels[0].cancellation = 'No refunds'
      await button(card, 'Request alert').press('Enter')
      await expect(card.getByRole('alert')).toContainText('changed')
      expect(sends(server)).toHaveLength(0)
      await page.reload()
      await openOffer(page, 0)
      await button(card, watch).press('Enter')
      if (listing.hotels) {
        await expect(card.locator('form')).toContainText('Refund terms conflict.')
        await expect(card.locator('form')).not.toContainText('Refundable · Yes')
      }
      await inspect(page, card, info, kind + '-watch-1440')
      await button(card, 'Request alert').press('Enter')
      await expect(card.locator('.result-receipt')).toBeVisible()
      const [message] = submitted(server)
      expect(message).toContain(kind === 'flight' ? 'below $312.00' : 'below $80.00 per night')
      expect(message).toContain(kind === 'flight' ? 'Two travelers' : 'Two guests')
      expect(message).toContain('May 7')
      expect(message).toContain('Do not book.')
      await page.reload()
      await openOffer(page, 0)
      await expect(card.locator('.result-receipt')).toContainText('Watch the price')
      await expect(button(card, watch)).toHaveCount(0)
      expect(sends(server)).toHaveLength(1)
    },
  )
}

test('paid Shop Pay decisions require an exact second action and reject stale shipping, repetition and duplicate clicks', async ({
  hq: { server, app, page, resize },
}, info) => {
  const opened = await recordLinks(app)
  const order = quote()
  const rows = server.threads.get('jasper-main')!
  rows.push(tool('order_card', order))
  await jasper(page)
  await resize(520, 500)
  const card = page.locator('.result-card.order').first()
  const pay = card.getByRole('button', { name: /^Shop Pay EUR/ })
  await pay.press('Enter')
  await expect(card.locator('form')).toContainText('Ship to · Ivy Moss · Willow Court')
  await expect(card.locator('form')).toContainText('Cover · Ochre')
  await expect(card.locator('form')).toContainText('Pay with · Shop Pay')
  await expect(button(card, 'Back')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(pay).toBeFocused()
  expect(sends(server)).toHaveLength(0)
  await pay.press('Enter')
  order.ship_to.address = 'Juniper Lane'
  await pay.press('Enter')
  await expect(card.getByRole('alert')).toContainText('changed')
  expect(sends(server)).toHaveLength(0)
  await page.reload()
  await pay.press('Space')
  await expect(card.locator('form')).toContainText('Juniper Lane')
  await inspect(page, card, info, 'paid-review-520')
  await pay.evaluate((el: HTMLButtonElement) => {
    el.click()
    el.click()
  })
  await expect(card.locator('.result-receipt')).toContainText('Approve EUR')
  expect(sends(server)).toHaveLength(1)
  expect(submitted(server)[0]).toContain('Use Shop Pay only.')
  expect(submitted(server)[0]).not.toMatch(/Juniper Lane|1234/)
  expect(await opened()).toEqual([])
  await returned(server)
  rows.push(tool('order_card', order, 904))
  await page.reload()
  await expect(card.locator('.result-receipt')).toContainText('Approve EUR')
  await expect(pay).toHaveCount(0)
  await expect(
    page
      .locator('.result-card.order')
      .last()
      .getByRole('button', { name: /^Shop Pay EUR/ }),
  ).toBeEnabled()
  expect(sends(server)).toHaveLength(1)
})

test('duplicate product and travel identifiers remain inspectable without a submit path', async ({
  hq: { page, server },
}) => {
  server.threads
    .get('jasper-main')!
    .push(
      tool('show_products', { products: [product, { ...product, price: 29 }] }),
      tool('show_hotels', { hotels: [hotel(1), { ...hotel(1), room: 'Queen' }] }, 902),
      tool('show_flights', { flights: [flight(1), { ...flight(1), fare_tier: 'Flex' }] }, 903),
    )
  await page.getByTitle('Jasper', { exact: true }).click()
  await expect(page.getByText(/Some offers share the same identifier/)).toHaveCount(3)
  for (const kind of ['shopping', 'hotel', 'flight']) {
    const start = { shopping: 0, hotel: 2, flight: 4 }[kind]!
    for (const i of [0, 1]) {
      const card = await openOffer(page, start + i)
      await expect(card).toHaveClass(new RegExp(kind))
      await expect(button(card, kind === 'shopping' ? 'Buy' : 'Book')).toBeDisabled()
      await expect(card.getByRole('button', { name: /^Open / })).toBeEnabled()
    }
  }
  expect(sends(server)).toHaveLength(0)
})

test('a synced cancellation cannot release the wrong product or reopen a payment from this window', async ({
  hq: { page, server, app },
}) => {
  const opened = await recordLinks(app)
  const rows = server.threads.get('jasper-main')!
  const id = 'o-4a928c2e'
  const store = 'Example Outfitters'
  const title = 'Trail Runner 2'
  const item = { store, title, url: 'https://shop.example.test/trail', price: 110.39 }
  const order = {
    store,
    total: 140.39,
    currency: 'USD',
    approve_url: 'https://app.link.com/activity/approve/fictional',
    items: [
      { title, qty: 1 },
      { title: 'Wool Socks', qty: 2 },
    ],
  }
  const remote = {
    role: 'user',
    row_id: 903,
    timestamp: Date.now() / 1000,
    text: "[Hermes HQ order o-aabbccdd: cancel]\nDon't place this order. Nothing should be charged.",
  }
  rows.push(tool('show_products', { products: [item] }), tool('order_card', order, 902), remote)
  await page.getByTitle('Jasper', { exact: true }).click()
  const productCard = page.locator('.result-card.shopping')
  const orderCard = page.locator('.result-card.order')
  await expect(productCard.locator('.result-receipt')).toHaveText('Order awaiting approval')
  await expect(button(productCard, 'Buy')).toHaveCount(0)
  await expect(button(orderCard, 'Cancel order')).toBeEnabled()
  remote.text = remote.text.replace('o-aabbccdd', id)
  await page.reload()
  await expect(orderCard.locator('.result-receipt')).toHaveText('Cancel the order')
  await expect(button(productCard, 'Buy')).toBeEnabled()
  rows.push(tool('order_card', order, 904), {
    ...remote,
    row_id: 905,
    text:
      '[Hermes HQ order ' +
      id +
      ': pay]\nApprove this order in Link: Example Outfitters, total $140.39. I will review it there. Do not pay separately.',
  })
  await page.reload()
  const current = orderCard.last()
  await expect(current.locator('.result-receipt')).toContainText('Sent to Link for approval')
  await current.getByRole('button', { name: /Continue at app.link.com/ }).press('Enter')
  await expect(current.getByRole('alert')).toContainText('verify the original approval')
  await expect(button(productCard, 'Buy')).toHaveCount(0)
  expect(await opened()).toEqual([])
  expect(sends(server)).toHaveLength(0)
})
