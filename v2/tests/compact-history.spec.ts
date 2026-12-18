import { expect, test, type Fixture } from './support/fixture'
import { services } from './support/services'

// session.transcript omits model notices and collapses an invocation and
// result into one timed, row-id-less step. Only the REST page has bodies.
function installHistory(server: Fixture) {
  const sid = 'jasper-main'
  const quote = {
    store: 'Pine Paper',
    items: [{ title: 'Sketchbook', qty: 2, price: 13 }],
    total: 26,
    currency: 'USD',
  }
  const time = Math.floor(Date.now() / 1000) - 60
  const line = (id: number, role: string, text: string) => ({ role, text, row_id: id, timestamp: time + id })
  const start = line(1, 'user', 'Review the supplies.')
  const finish = line(12, 'assistant', 'Ready to review.')
  const step = (id: number, name: string, args = {}) => ({
    role: 'tool',
    name,
    args,
    timestamp: time + id,
    tool_call_id: 'step-' + id,
  })
  const todo = step(4, 'todo', { task: 'Check inventory' })
  const added = step(6, 'tasks_add')
  const proposed = step(8, 'tasks_offer')
  const order = step(10, 'order_card', quote)
  const success = step(11, 'todo_list')
  server.threads.set(sid, [start, todo, added, proposed, order, success, finish])
  const result = (row: ReturnType<typeof step>, body: object) => ({
    id: row.timestamp - time,
    role: 'tool',
    tool_name: row.name,
    tool_call_id: row.tool_call_id,
    timestamp: row.timestamp,
    content: JSON.stringify(body),
  })
  const call = (row: ReturnType<typeof step>) => ({
    id: row.timestamp - time - 1,
    role: 'assistant',
    timestamp: row.timestamp - 1,
    content: '',
    tool_calls: [
      {
        id: row.tool_call_id,
        type: 'function',
        function: {
          name: row.name,
          arguments: JSON.stringify(row.args),
        },
      },
    ],
  })
  const receipt = result(order, { ok: true })
  const messages = [
    { ...start, id: 1 },
    {
      id: 2,
      role: 'user',
      timestamp: time + 2,
      display_kind: 'model_switch',
      content:
        '[System: The active model for this chat has changed to paper via provider studio. From this point PRIVATE_INSTRUCTIONS]',
    },
    call(todo),
    result(todo, { ok: false, error: 'PRIVATE_ERROR' }),
    call(added),
    result(added, { id: 'paper', rev: 3, title: 'Pick up samples', private: 'PRIVATE_NOTE' }),
    call(proposed),
    result(proposed, {
      offer: {
        id: 'list',
        list: 'Packing list',
        state: 'new',
        why: 'For the studio',
        bot: 'jasper',
        session_id: sid,
        tasks: [{ title: 'Pack two pencils', private: 'PRIVATE_TASK' }],
        move: [],
        added: [],
      },
    }),
    call(order),
    receipt,
    result(success, { ok: true }),
    { ...finish, id: 12 },
  ]
  const control = { available: true, receipt, archivedOffer: false }
  const calls = services(server, (q) => {
    if (q.path !== '/api/sessions/' + sid + '/messages' || !control.available) return 404
    return {
      profile: 'jasper',
      session_id: sid,
      messages: messages.map((m) => ({
        ...m,
        session_id: sid,
        archived: control.archivedOffer && m.id === 8,
      })),
      pagination: { order: 'latest', limit: 270, offset: 0, returned: messages.length, has_more: false },
    }
  })
  return { control, calls }
}

test('a compact chat recovers only current stored results and rechecks the order on confirmation', async ({
  hq: { page, server, resize },
}) => {
  const { control, calls } = installHistory(server)
  await page.getByTitle('Jasper', { exact: true }).click()
  const chat = page.locator('.chat .transcript')
  await expect(chat).toContainText('Ready to review.')
  await expect(chat.getByText('Model changed to paper · studio', { exact: true })).toHaveCount(1)
  await expect(chat).not.toContainText('PRIVATE_')
  const group = chat.locator('.tool-group').filter({ hasText: 'todo · Failed' })
  await group.locator(':scope > summary').press('Enter')
  await group.locator('details summary').press('Enter')
  await expect(group.getByRole('region', { name: 'Input' })).toContainText('Check inventory')
  await expect(chat.locator('.tool-group details summary')).toHaveCount(1)
  await expect(chat.getByRole('article', { name: 'Added to Tasks' })).toContainText('Pick up samples')
  const offer = chat.getByRole('article', { name: 'Proposed list' })
  await expect(offer).toContainText('Packing list')
  await expect(offer).toContainText('Pack two pencils')
  const accept = offer.getByRole('button', { name: 'Accept proposal' })
  await expect(accept).toBeEnabled()
  expect(calls.filter((c) => c.path.endsWith('/messages')).map((c) => c.profile)).toEqual(['jasper'])
  const card = chat.getByRole('article', { name: 'Order review' })
  await expect(card.locator('.result-price')).toHaveText('$26.00')
  await expect(card.getByRole('button', { name: 'Cancel order' })).toBeEnabled()
  const approve = card.getByRole('button', { name: 'Approve $26.00' })
  await expect(approve).toBeEnabled()
  await resize(520, 500)
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await page.locator('#composer').fill('Keep my draft')
  await approve.press('Enter')
  await expect(card.locator('form')).toContainText('2 x Sketchbook')
  control.receipt.content = JSON.stringify({ ok: true, status: 'paid' })
  await approve.press('Enter')
  await expect(card.getByRole('alert')).toContainText('changed')
  await expect(page.locator('#composer')).toHaveValue('Keep my draft')
  control.archivedOffer = true
  await page.reload()
  await expect(accept).toBeDisabled()
  await expect(offer.getByRole('button', { name: 'Decline' })).toBeDisabled()
  await expect(card).toContainText('Check the existing order')
  await expect(approve).toHaveCount(0)
  expect(server.calls.filter((c) => c.method === 'prompt.submit')).toEqual([])
})

test('a display-only host keeps the amount but cannot approve or cancel an unverified quote', async ({
  hq: { page, server, resize },
}, info) => {
  const { control } = installHistory(server)
  control.available = false
  await page.getByTitle('Jasper', { exact: true }).click()
  const chat = page.locator('.chat .transcript')
  await expect(chat).toContainText('Ready to review.')
  await expect(chat).not.toContainText(/Model changed|Added to Tasks|Proposed list|todo · Failed/)
  const card = chat.getByRole('article', { name: 'Order review' })
  await expect(card.locator('.result-price')).toHaveText('$26.00')
  await expect(card).toContainText('Order status unavailable')
  await expect(card.getByRole('button', { name: 'Approve $26.00' })).toBeDisabled()
  await expect(card.getByRole('button', { name: 'Cancel order' })).toBeDisabled()
  for (const colorScheme of ['light', 'dark'] as const) {
    await resize(colorScheme === 'light' ? 1440 : 520, colorScheme === 'light' ? 900 : 500)
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
    await card.screenshot({ path: info.outputPath('unverified-' + colorScheme + '.png') })
  }
  expect(server.calls.filter((c) => c.method === 'prompt.submit')).toEqual([])
})
