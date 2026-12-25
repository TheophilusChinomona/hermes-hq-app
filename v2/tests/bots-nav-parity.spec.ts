import type { ElectronApplication } from '@playwright/test'
import { expect, jasper, test } from './support/fixture'
import { services } from './support/services'
import { escapeViewer } from './support/viewer'
import { taskAction } from './support/tasks'
import { watchBase } from '../src/shared/watch'

test.use({ withAgent: true })
const item = (app: ElectronApplication, label: string, click = false) =>
  app.evaluate(
    ({ Menu }, { label, click }) => {
      const chat = Menu.getApplicationMenu()!.items.find((x) => x.label === 'Chat')!
      const entry = chat.submenu!.items.find((x) => x.label === label)
      if (click) {
        if (!entry?.enabled) throw Error('Expected Chat command ' + label)
        entry.click()
      }
      return entry && { enabled: entry.enabled, key: entry.accelerator, checked: entry.checked }
    },
    { label, click },
  )

test('a Bot row shows when it last spoke, what it waits for, and which site it browses', async ({
  hq: { page, server },
}) => {
  services(server, ({ path }) =>
    path === watchBase + '/health' ? { installed: true, protocol: 3, features: { control: true } } : 404,
  )
  server.gateway.on('connection', (ws, req) => {
    if (!req.url?.startsWith(watchBase + '/activity')) return
    ws.send(
      JSON.stringify({
        schema: 'dispatch-browser.list.v3',
        browsers: [
          {
            profile: 'atlas',
            id: 'b'.repeat(24),
            session_id: 'atlas-main',
            url: 'https://studio.example.com/private/page',
            active: true,
          },
        ],
      }),
    )
  })
  await jasper(page)
  const row = (id: string) => page.locator(`.bot-button[data-profile="${id}"]`)
  await expect(row('atlas')).toContainText('Browsing studio.example.com', { timeout: 20000 })
  await expect(row('atlas')).not.toContainText('private/page')
  await expect(row('jasper').locator('time.bot-time')).toBeVisible()
  server.send('jasper', 'jasper-main', 'clarify.request', {
    prompt_id: 'q',
    question: 'Which cover?',
    choices: ['Blue', 'Green'],
  })
  await expect(row('jasper').locator('small')).toHaveClass(/attention/)
})

test('a separate window follows the browser feed too, and keeps it while the main window lets go', async ({
  hq: { app, page, server },
}) => {
  test.skip(process.platform === 'linux', 'Separate windows in the Mac and Windows apps')
  const feeds = new Set<unknown>()
  services(server, ({ path }) =>
    path === watchBase + '/health' ? { installed: true, protocol: 3, features: { control: true } } : 404,
  )
  server.gateway.on('connection', (ws, req) => {
    if (!req.url?.startsWith(watchBase + '/activity')) return
    feeds.add(ws)
    ws.on('close', () => feeds.delete(ws))
    ws.send(
      JSON.stringify({
        schema: 'dispatch-browser.list.v3',
        browsers: [
          {
            profile: 'atlas',
            id: 'b'.repeat(24),
            session_id: 'atlas-main',
            ask: 'Enter the code',
            active: true,
          },
        ],
      }),
    )
  })
  await jasper(page)
  await expect.poll(() => feeds.size, { timeout: 20000 }).toBe(1)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const opened = app.waitForEvent('window')
  await page.getByRole('button', { name: 'Open Settings in a separate window', exact: true }).press('Enter')
  const child = await opened
  await expect(child.locator('html')).toHaveAttribute('data-utility', 'settings')
  const heard = await child.evaluate(
    () =>
      new Promise((done) => {
        window.hq.listen((event) => {
          if (event.kind === 'browserActivity') done(event.rows[0]?.ask)
        })
        void window.hq.call('browserActivity', { on: true })
      }),
  )
  expect(heard).toBe('Enter the code')
  await page.evaluate(() => window.hq.call('browserActivity', { on: false }))
  await page.waitForTimeout(300)
  expect(feeds.size).toBe(1)
  await escapeViewer(child)
  await expect.poll(() => feeds.size).toBe(0)
})

test.describe('a task in a separate Tasks window', () => {
  test.use({ withTasks: 'sample' })
  test('says its Bot needs you in its browser, from the gateway’s own feed', async ({
    hq: { app, page, server },
  }) => {
    test.skip(process.platform === 'linux', 'Separate windows in the Mac and Windows apps')
    let push: ((sid: string) => void) | undefined
    services(server, ({ path }) =>
      path === watchBase + '/health' ? { installed: true, protocol: 3, features: { control: true } } : 404,
    )
    server.gateway.on('connection', (ws, req) => {
      if (!req.url?.startsWith(watchBase + '/activity')) return
      push = (session_id) =>
        ws.send(
          JSON.stringify({
            schema: 'dispatch-browser.list.v3',
            browsers: [
              {
                profile: 'jasper',
                id: 'c'.repeat(24),
                session_id,
                ask: 'Enter the code from your phone',
                control: 'bot',
                active: true,
              },
            ],
          }),
        )
    })
    await jasper(page)
    await page
      .getByRole('navigation', { name: 'Workspace' })
      .getByRole('button', { name: 'More', exact: true })
      .click()
    await page
      .getByRole('group', { name: 'More destinations' })
      .getByRole('button', { name: 'Tasks', exact: true })
      .click()
    const opened = app.waitForEvent('window')
    await taskAction(page, 'Open Tasks in a separate window')
    const child = await opened
    const tasks = child.getByRole('main', { name: 'Tasks', exact: true })
    await tasks.getByRole('button', { name: /Open Choose the finish for the prototype/ }).click()
    // The task has no chat yet. Its Bot can't be asking about it.
    await expect(tasks.locator('.task-chat')).toBeVisible()
    await expect(tasks.locator('.task-browser-ask')).toHaveCount(0)
    const sid = await child.evaluate(async () => {
      const task = (await window.hq.call('tasks', { profile: 'default' })).tasks.find((t) => t.id === '2')!
      const linked = await window.hq.call('taskChat', {
        profile: 'default',
        id: task.id,
        rev: task.rev,
        bot: 'jasper',
      })
      return linked.chat!.session_id
    })
    await child.evaluate(() => window.dispatchEvent(new Event('hq.tasks.changed')))
    await expect.poll(() => !!push, { timeout: 20000 }).toBe(true)
    push!('another-chat')
    await expect(tasks.getByRole('button', { name: 'Continue task chat' })).toBeVisible()
    await expect(tasks.locator('.task-browser-ask')).toHaveCount(0)
    push!(sid)
    await expect(tasks.locator('.task-browser-ask')).toContainText('Jasper needs you in its browser')
    await expect(tasks.locator('.task-browser-ask')).toContainText('Enter the code from your phone')
  })
})

test('Delete Section asks first, keeps its Bots, and Undo brings it back', async ({ hq: { page } }) => {
  await jasper(page)
  const sections = page.locator('.side-scroll .group-title > button:first-child')
  const work = sections.filter({ hasText: 'Work' })
  const bots = page.locator('.side-scroll .bot-button')
  const before = await bots.count()
  const ask = async () => {
    await page.getByRole('button', { name: 'Work section actions', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Delete Section', exact: true }).click()
    return page.getByRole('dialog', { name: 'Delete “Work”?', exact: true })
  }
  await (await ask()).getByRole('button', { name: 'Cancel' }).click()
  await expect(work).toBeVisible()
  await (await ask()).getByRole('button', { name: 'Delete Section' }).click()
  await expect(work).toHaveCount(0)
  await expect(bots).toHaveCount(before)
  await page.locator('.session-undo').getByRole('button', { name: 'Undo' }).click()
  await expect(work).toBeVisible()
  await expect(bots).toHaveCount(before)
})

test('a palette search with more chats than it shows carries on in Sessions', async ({
  hq: { page, server },
}) => {
  for (let i = 0; i < 14; i++) {
    const sid = 'jasper-palette-' + i
    server.threads.set(sid, [{ role: 'assistant', text: 'Swatch ' + i, row_id: 1 }])
    server.titles.set(sid, 'Palette notes ' + i)
  }
  await jasper(page)
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByRole('combobox').fill('palette notes')
  await page.getByRole('option', { name: /^Show All 1/ }).click()
  const sessions = page.getByRole('main', { name: 'Sessions' })
  await expect(sessions.getByRole('searchbox', { name: 'Search all chats' })).toHaveValue('palette notes')
  await expect(sessions.getByText('Palette notes 13', { exact: true })).toBeVisible()
})

test('the Chat menu acts on the chat on screen and dims what it cannot do', async ({
  hq: { app, page, server },
}) => {
  test.skip(process.platform !== 'darwin', 'Mac menu')
  server.threads.set('jasper-cover', [{ role: 'assistant', text: 'Blue or green?', row_id: 1 }])
  server.titles.set('jasper-cover', 'Cover ideas')
  await jasper(page)
  await page.locator('#composer').fill('Keep this draft')
  await expect
    .poll(() => item(app, 'Choose Model…'))
    .toMatchObject({ enabled: true, key: 'Control+Command+M' })
  expect(await item(app, 'Record Voice Memo')).toMatchObject({ key: 'CmdOrCtrl+Shift+R' })
  expect(await item(app, 'Mute Talk')).toMatchObject({ enabled: false, key: 'CmdOrCtrl+Shift+M' })
  expect(await item(app, 'End Talk')).toMatchObject({ enabled: false })
  await page.locator('.chat-tabs').getByRole('button', { name: 'Cover ideas' }).click()
  await expect.poll(() => item(app, 'Pin')).toMatchObject({ enabled: true, key: 'CmdOrCtrl+Shift+P' })
  await item(app, 'Pin', true)
  await expect.poll(async () => (await item(app, 'Unpin'))?.enabled).toBe(true)
  await item(app, 'Rename…', true)
  await expect(page.getByRole('dialog').last()).toBeVisible()
  await page.keyboard.press('Escape')
  await item(app, 'Model Prices', true)
  await expect(page.getByRole('dialog').last()).toBeVisible()
  await page.keyboard.press('Escape')
  await page.locator('.bot-button[data-profile="jasper"]').click()
  await expect(page.locator('#composer')).toHaveValue('Keep this draft')
  expect(server.calls.filter((c) => c.method === 'prompt.submit')).toHaveLength(0)
})
