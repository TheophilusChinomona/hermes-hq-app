import type { Page } from '@playwright/test'
import { expect, Fixture, jasper, test } from './support/fixture'
import { answer } from './support/answer'
import { gateway, openStudio } from './support/open-claw'
import { base, installStudio } from './support/studio'

async function find(page: Page, words: string) {
  await page.getByRole('button', { name: 'Search', exact: true }).first().click()
  const field = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
  await field.fill(words)
  return field
}
const options = (page: Page) => page.getByRole('option')

test('Return pressed early waits for the chats, opens the one with that name, and marks why each matched', async ({
  hq: { page, server },
}, info) => {
  await jasper(page)
  server.threads.set('jasper-proofs', [{ role: 'assistant', text: 'Ready', row_id: 1 }])
  server.titles.set('jasper-proofs', 'Harbor proofs')
  const answer = server.answer.bind(server)
  let release = () => {}
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  server.answer = ((profile: string, method: string, params: any) =>
    method === 'session.list' && params.query
      ? held.then(() => answer(profile, method, params))
      : answer(profile, method, params)) as typeof server.answer
  const field = await find(page, 'harbor proofs')
  await field.press('Enter')
  // Nothing opens on a guess while the chats are still loading.
  await expect(page.getByRole('status').filter({ hasText: 'Opens the first result' })).toBeAttached()
  await page.waitForTimeout(500)
  await expect(field).toBeVisible()
  release()
  await expect(field).toHaveCount(0)
  await expect(page.locator('.chat-title')).toContainText('Harbor proofs')
  await find(page, 'harbor proofs')
  await expect(options(page).filter({ hasText: 'Harbor proofs' }).first().locator('mark')).toHaveText([
    'Harbor',
    'proofs',
  ])
  await page.screenshot({ path: info.outputPath('marks.png'), scale: 'css' })
  // An exact place is certain already, so it never waits.
  await field.fill('jobs')
  await field.press('Enter')
  await expect(page.getByRole('main', { name: 'Jobs' })).toBeVisible()
})

test('New Kanban Task opens the form on the board', async ({ hq: { app, page } }) => {
  await jasper(page)
  await answer(app, page, 'agentBoard', {
    board: 'default',
    boards: [{ slug: 'default', name: 'Studio' }],
    tasks: [],
    writable: true,
    instance: 'one',
    assignees: [],
    lanes: [],
  })
  const field = await find(page, 'new kanban task')
  await expect(options(page).first()).toContainText('New Kanban Task')
  await field.press('Enter')
  const board = page.getByRole('main', { name: 'Kanban' })
  await expect(board.getByRole('textbox', { name: 'Task title' })).toBeFocused()
  await board.getByRole('textbox', { name: 'Task title' }).fill('Order samples')
  // Asking again never replaces what was typed.
  await (await find(page, 'new kanban task')).press('Enter')
  await expect(board.getByRole('textbox', { name: 'Task title' })).toHaveValue('Order samples')
})

test('New Agent opens OpenClaw’s create form, only with management access', async ({ hq }) => {
  test.skip(process.platform !== 'darwin')
  const studio = await gateway(false)
  try {
    studio.methods['agents.create'] = ({ name }) => ({ agentId: name })
    const page = await openStudio(hq, studio, true)
    const field = await find(page, 'new bot')
    await expect(options(page).first()).toContainText('New Agent')
    await field.press('Enter')
    await expect(page.getByLabel('Agent name')).toBeFocused()
    await page.keyboard.press('Escape')
    expect(studio.calls.some((c) => c.method === 'agents.create')).toBe(false)
  } finally {
    studio.close()
  }
})

test('Bots of another open gateway are found and open in their own window', async ({
  hq: { app, page },
}, info) => {
  test.skip(process.platform !== 'darwin')
  const studio = new Fixture()
  studio.profiles.push({
    ...structuredClone(studio.profiles[2]),
    name: 'wren',
    ui_meta: { 'hermes-bots': { title: 'Wren' } },
  })
  try {
    await installStudio(app, studio)
    await app.evaluate(() => {
      ;(globalThis as typeof globalThis & { studioAttempts: number }).studioAttempts = 1
    })
    await jasper(page)
    await page.evaluate((address) => window.hq.call('gatewayAdd', { address, name: 'Studio' }), base)
    await expect.poll(() => app.windows().length).toBe(2)
    const remote = app.windows().find((w) => w !== page)!
    await expect(remote.locator('.bot-button[data-profile="wren"]')).toBeAttached()
    await page.bringToFront()
    await expect
      .poll(async () =>
        (await page.evaluate(() => window.hq.call('gatewayDirectory', { refresh: false }))).some((s) =>
          s.bots.some((b) => b.profile === 'wren'),
        ),
      )
      .toBe(true)
    await find(page, 'wren')
    const hit = options(page).filter({ hasText: 'Studio · @wren' })
    await expect(hit).toHaveCount(1)
    await page.screenshot({ path: info.outputPath('elsewhere.png'), scale: 'css' })
    await hit.click()
    await expect(remote.locator('.chat-title')).toContainText('Wren')
    await expect(page.locator('.chat-title')).toContainText('Jasper')
  } finally {
    for (const socket of studio.gateway.clients) socket.terminate()
    studio.gateway.close()
  }
})
