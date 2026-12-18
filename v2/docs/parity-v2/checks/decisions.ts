// replay.py copies this test beside the fictional Electron gateway fixture.
// No provider, real recipient, store or booking service participates.
import { join } from 'node:path'
import { test, expect, type Fixture } from './support/fixture'
import { services } from './support/services'
import { pluginName } from '../src/shared/checkins'

type Sample = Record<string, unknown>
test.use({ withAgent: true })
const shop = { store: 'Studio Supply', title: 'Sample kit', price: 41, url: 'https://shop.example.test/kit' }
const order = {
  store: shop.store,
  items: [{ title: shop.title, qty: 1, price: 41 }],
  total: 41,
  currency: 'USD',
}
const flight = {
  airline: 'Test Air',
  origin: 'SEA',
  destination: 'ORD',
  flight_number: 'TA 412',
  price: 225,
  url: 'https://air.example.test/412',
}
const stay = { name: 'Demo Hotel', price_per_night: 60, total: 120, url: 'https://stay.example.test/bay' }
const deck = {
  card_id: 'pt-demo',
  title: 'Review the list',
  pitch: 'Look at tomorrow’s list.',
  action_prompt: 'Check the local list.',
}
const alert = {
  app: 'Mail',
  where: 'Studio',
  from: 'June',
  body: 'Review the sample.',
  reply_to: { app: 'Mail', to: 'Studio', thread_id: 'studio-3' },
}
const draft = { app: 'Mail', to: 'June', from: 'Studio', subject: 'Design', body: 'The sample is ready.' }
const ask = { question: 'Choose a time?', choices: ['Morning', 'Afternoon'] }
const flights = { flights: [flight], trip: 'January 14' }
const hotels = { hotels: [stay], check_in: 'January 15', check_out: 'January 17', guests: 'Two guests' }
type Review = {
  title: string
  kind: string
  name: string
  args: Sample
  choice: string
  confirm: string
  visible: string[]
  wire: string[]
  edit?: string
}
const cases: Review[] = [
  {
    title: 'reply to a specific thread',
    kind: 'alert',
    name: 'notify_message',
    args: alert,
    choice: 'Reply',
    confirm: 'Send reply',
    edit: 'I checked it.',
    visible: [alert.body, 'Studio'],
    wire: [
      'I checked it.',
      'Replying to Studio on Mail, thread studio-3',
      'send this reply exactly as written',
    ],
  },
  ...[
    ['respond', 'Respond', 'Responding to'],
    ['follow_up', 'Follow up', 'Following up on'],
    ['action', 'Check again', 'Acting on'],
  ].map(([action, label, lead]) => ({
    title: 'review an alert with ' + label,
    kind: 'alert',
    name: 'notify_message',
    args: { ...alert, action, action_label: label },
    choice: label,
    confirm: label,
    edit: 'Check the details.',
    visible: [alert.body],
    wire: [lead + ' Studio on Mail', 'Do not send a message without my approval.'],
  })),
  {
    title: 'investigate without sending a reply',
    kind: 'alert',
    name: 'notify_message',
    args: { ...alert, action: 'investigate' },
    choice: 'Investigate',
    confirm: 'Investigate',
    edit: 'Check the details.',
    visible: [alert.body],
    wire: ['Investigating Studio on Mail', 'Do not send a message without my approval.'],
  },
  {
    title: 'review the edited draft',
    kind: 'draft',
    name: 'draft_message',
    args: draft,
    choice: 'Edit draft',
    confirm: 'Send',
    edit: 'Fresh sample.',
    visible: ['To June', 'From Studio', draft.body],
    wire: ['I edited it.', 'to June (Mail) from Studio', 'Subject: Design', 'Fresh sample.'],
  },
  {
    title: 'decline a draft',
    kind: 'draft',
    name: 'draft_message',
    args: draft,
    choice: 'Don’t send',
    confirm: 'Skip draft',
    visible: ['To June', draft.body],
    wire: ["Don't send this draft."],
  },
  {
    title: 'select an ordinary answer',
    kind: 'ask',
    name: 'ask_to_act',
    args: ask,
    choice: 'Morning',
    confirm: 'Confirm choice',
    visible: [ask.question, 'Afternoon'],
    wire: ['Morning.', ask.question],
  },
  {
    title: 'write a different answer',
    kind: 'ask',
    name: 'ask_to_act',
    args: ask,
    choice: 'Something else…',
    confirm: 'Send answer',
    edit: 'Tomorrow at noon.',
    visible: [ask.question, 'Afternoon'],
    wire: ['Tomorrow at noon.', ask.question],
  },
  {
    title: 'edit a prepared reply',
    kind: 'ask',
    name: 'ask_to_act',
    args: {
      ...ask,
      app: 'Mail',
      reply_to: { app: 'Mail', to: 'June' },
      replies: ['Around ten.', 'Around two.'],
    },
    choice: 'Afternoon',
    confirm: 'Send reply',
    edit: 'After three.',
    visible: [ask.question, 'Morning'],
    wire: ['Afternoon.', 'Send this to June (Mail)', 'After three.'],
  },
  {
    title: 'start a suggestion once',
    kind: 'proactive',
    name: 'proactive_task_deck',
    args: { tasks: [deck] },
    choice: 'Start',
    confirm: 'Start task',
    visible: [deck.pitch],
    wire: [deck.title, deck.action_prompt],
  },
  {
    title: 'prepare checkout without paying',
    kind: 'shopping',
    name: 'show_products',
    args: { products: [shop] },
    choice: 'Buy',
    confirm: 'Prepare checkout',
    visible: [shop.store, shop.title, '$41.00'],
    wire: ['Sample kit from Studio Supply at $41.00', shop.url, 'wait for approval before payment.'],
  },
  {
    title: 'watch a price',
    kind: 'shopping',
    name: 'show_products',
    args: { products: [shop] },
    choice: 'Watch price',
    confirm: 'Request alert',
    visible: [shop.title, '$41.00'],
    wire: ['drops below $41.00', shop.url, 'Do not purchase.'],
  },
  {
    title: 'watch unavailable stock',
    kind: 'shopping',
    name: 'show_products',
    args: { products: [{ ...shop, stock: 'Sold out' }] },
    choice: 'Notify when available',
    confirm: 'Request alert',
    visible: [shop.title, 'Sold out'],
    wire: ['is back in stock', shop.url, 'Do not purchase.'],
  },
  {
    title: 'approve the displayed total in the fixture',
    kind: 'order',
    name: 'order_card',
    args: order,
    choice: 'Approve $41.00',
    confirm: 'Approve $41.00',
    visible: [shop.store, shop.title, '$41.00'],
    wire: ['Studio Supply, total $41.00', 'If the total on the page is different now, stop'],
  },
  {
    title: 'cancel an order',
    kind: 'order',
    name: 'order_card',
    args: order,
    choice: 'Cancel order',
    confirm: 'Cancel order',
    visible: [shop.store, shop.title],
    wire: ["Don't place this order. Nothing should be charged."],
  },
  {
    title: 'ask for separate approval',
    kind: 'order',
    name: 'order_card',
    args: { ...order, approve_url: 'https://app.link.com/activity/approve/demo_1' },
    choice: 'Approve in Link',
    confirm: 'Request approval',
    visible: [shop.store, '$41.00'],
    wire: ['Approve this order in Link: Studio Supply, total $41.00', 'Do not pay separately.'],
  },
  {
    title: 'use PayPal approval without placing a second order',
    kind: 'order',
    name: 'order_card',
    args: { ...order, approve_url: 'https://www.paypal.com/checkoutnow?token=fictional' },
    choice: 'Approve in PayPal',
    confirm: 'Request approval',
    visible: [shop.store, '$41.00'],
    wire: ['Approve this order in PayPal: Studio Supply, total $41.00', 'Do not pay separately.'],
  },
  {
    title: 'request a flight',
    kind: 'flight',
    name: 'show_flights',
    args: flights,
    choice: 'Book',
    confirm: 'Request booking',
    visible: [flight.airline, 'SEA → ORD', '$225.00'],
    wire: ['Test Air', 'SEA → ORD', 'January 14', flight.url, 'Stop before payment'],
  },
  {
    title: 'watch a fare',
    kind: 'flight',
    name: 'show_flights',
    args: flights,
    choice: 'Watch fare',
    confirm: 'Request alert',
    visible: [flight.airline, 'SEA → ORD'],
    wire: ['Watch the price of', 'January 14', flight.url, 'Do not book.'],
  },
  {
    title: 'request a hotel',
    kind: 'hotel',
    name: 'show_hotels',
    args: hotels,
    choice: 'Book',
    confirm: 'Request booking',
    visible: [stay.name, '$60.00 per night', '$120.00'],
    wire: [
      'Demo Hotel for $120.00',
      'January 15',
      'January 17',
      'Two guests',
      stay.url,
      'Stop before payment',
    ],
  },
  {
    title: 'watch a nightly rate',
    kind: 'hotel',
    name: 'show_hotels',
    args: hotels,
    choice: 'Watch rate',
    confirm: 'Request alert',
    visible: [stay.name, 'January 15'],
    wire: ['Watch the price of', 'Two guests', stay.url, 'Do not book.'],
  },
]
function tool(name: string, args: Sample, row_id = 755) {
  return {
    role: 'tool',
    name,
    args,
    row_id,
    timestamp: Date.now() / 1000 - 3,
    tool_call_id: 'review-' + row_id,
    text: JSON.stringify({ ok: true, ...(name === 'proactive_task_deck' ? { tasks: [deck] } : {}) }),
  }
}
const sends = (server: Fixture) => server.calls.filter((c) => c.method === 'prompt.submit')
for (const [index, r] of cases.entries()) {
  test(r.title, async ({ hq: { page, server, resize, app } }) => {
    // Record external launch requests in memory. The browser never opens.
    const launches = await app.evaluateHandle(({ shell }) => {
      const urls: string[] = []
      shell.openExternal = async (url: string) => {
        urls.push(url)
      }
      return urls
    })
    const opened = () => launches.jsonValue()
    const states: Record<string, string> = {}
    const prefix = '/api/plugins/' + pluginName
    const calls = services(server, (q) => {
      if (q.profile !== 'jasper') return 403
      if (q.path === prefix + '/status') return { version: '0.8.0-beta.3' }
      if (q.path === prefix + '/cards') return { ok: true }
      if (q.path === prefix + '/tasks/states') return { states }
      if (q.path === prefix + '/tasks/pt-demo/start') {
        states['pt-demo'] = 'started'
        return { ok: true }
      }
      if (q.path === prefix + '/overview') return { deck_tasks: [{ ...deck, status: 'pending' }] }
      return 404
    })
    server.threads.get('jasper-main')!.push(tool(r.name, r.args))
    await page.emulateMedia({ colorScheme: index % 2 ? 'light' : 'dark', reducedMotion: 'reduce' })
    await page.getByTitle('Jasper', { exact: true }).click()
    await resize(520, 530)
    const prompt = page.getByRole('textbox', { name: 'Prompt', exact: true })
    await prompt.fill('This unrelated draft must stay put')
    const card = page.locator('.result-card.' + r.kind)
    await expect(card).toHaveCount(1)
    for (const detail of r.visible) await expect(card).toContainText(detail)
    await expect(card.getByRole('button', { name: /^Continue at / })).toHaveCount(0)
    const first = card.getByRole('button', { name: r.choice, exact: true })
    await expect(first).toBeEnabled()
    await first.press('Enter')
    const form = card.locator('form')
    await expect(form).toBeVisible()
    await form.getByRole('button', { name: 'Back', exact: true }).press('Escape')
    await expect(first).toBeFocused()
    expect(sends(server)).toHaveLength(0)
    await first.press('Space')
    if (r.edit) await form.getByRole('textbox').fill(r.edit)
    if (r.kind === 'alert') {
      for (const s of ['Mail', 'Studio', 'studio-3']) await expect(form).toContainText(s)
    }
    if (r.confirm === 'Send reply' && r.kind === 'ask') {
      for (const s of ['Mail', 'June']) await expect(form).toContainText(s)
    }
    if (r.kind === 'order' && r.choice !== 'Cancel order') await expect(form).toContainText('$41.00')
    await expect(form).toBeVisible()
    expect(await card.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
    if (process.env.HQ_PARITY_CAPTURE) {
      await card.screenshot({
        path: join(process.env.HQ_PARITY_CAPTURE, 'decision-' + r.kind + '-' + index + '.png'),
        scale: 'css',
      })
    }
    expect(sends(server)).toHaveLength(0)
    await form.getByRole('button', { name: r.confirm, exact: true }).press('Enter')
    await expect(card.locator('.result-receipt')).toBeVisible()
    expect(sends(server)).toHaveLength(1)
    const [sent] = sends(server)
    expect(sent.profile).toBe('jasper')
    expect(sent.params.session_id).toBe('jasper-main')
    expect(sent.params.input_id).toMatch(/^card-[0-9a-f]{32}$/)
    expect(sent.params.text).not.toContain('This unrelated draft')
    for (const part of r.wire) expect(sent.params.text).toContain(part)
    await expect(prompt).toHaveValue('This unrelated draft must stay put')
    await page.reload()
    await expect(card.locator('.result-receipt')).toBeVisible()
    await expect(card.locator('.result-choice')).toHaveCount(0)
    await expect(first).toHaveCount(0)
    expect(sends(server)).toHaveLength(1)
    expect(await opened()).toEqual([])
    if (typeof r.args.approve_url === 'string') {
      expect(sent.params.text).not.toContain('https://')
      expect(sent.params.text).not.toContain('Place this order now')
      await card.getByRole('button', { name: /^Continue at / }).press('Enter')
      await expect.poll(opened).toEqual([r.args.approve_url])
      expect(sends(server)).toHaveLength(1)
    }
    await launches.dispose()
    if (r.kind === 'proactive') expect(calls.filter((q) => q.path.endsWith('/start'))).toHaveLength(1)
  })
}

test('malformed products, fractional cents and read-only alerts cannot issue decisions', async ({
  hq: { page, server },
}) => {
  server.threads
    .get('jasper-main')!
    .push(
      tool('show_products', { products: [{ ...shop, url: 'file:///unavailable' }] }, 751),
      tool('order_card', { ...order, total: 41.005 }, 752),
      tool('notify_message', { ...alert, can_reply: false }, 753),
    )
  await page.getByTitle('Jasper', { exact: true }).click()
  await expect(page.locator('.result-card.alert')).toContainText(alert.body)
  await expect(page.locator('.result-card.order')).toContainText('Request a new total')
  await expect(page.locator('.result-card.shopping')).toHaveCount(0)
  await expect(page.locator('.result-choice')).toHaveCount(0)
  const group = page.locator('.chat .tool-group').last()
  await group.locator(':scope > summary').press('Enter')
  const detail = group.locator('details').first()
  await detail.locator('summary').press('Enter')
  await expect(detail.getByRole('region', { name: 'Input' })).toContainText(shop.title)
  await expect(detail.getByRole('region', { name: 'Output' })).toContainText('ok')
  await expect(detail.getByRole('link')).toHaveCount(0)
  expect(sends(server)).toHaveLength(0)
})

test('expire an order and disable both decisions', async ({ hq: { page, server } }) => {
  server.threads.get('jasper-main')!.push(tool('order_card', { ...order, expires_at: 1700000000 }))
  await page.getByTitle('Jasper', { exact: true }).click()
  const card = page.locator('.result-card.order')
  await expect(card.locator('.result-receipt')).toContainText('Expired')
  await expect(card.getByRole('button', { name: 'Approve $41.00' })).toBeDisabled()
  await expect(card.getByRole('button', { name: 'Cancel order' })).toBeDisabled()
  expect(sends(server)).toHaveLength(0)
})

test('a changed order is rejected at confirmation', async ({ hq: { page, server } }) => {
  const rows = server.threads.get('jasper-main')!
  rows.push(tool('order_card', order))
  await page.getByTitle('Jasper', { exact: true }).click()
  const card = page.locator('.result-card.order')
  const choice = card.getByRole('button', { name: 'Approve $41.00', exact: true })
  await expect(choice).toBeEnabled()
  await choice.click()
  rows[rows.length - 1] = tool('order_card', { ...order, total: 54 })
  await card.locator('form').getByRole('button', { name: 'Approve $41.00', exact: true }).click()
  await expect(card.getByRole('alert')).toContainText('changed')
  expect(sends(server)).toHaveLength(0)
})
