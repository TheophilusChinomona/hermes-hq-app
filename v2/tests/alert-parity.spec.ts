import type { Notification as Alert } from 'electron'
import { expect, jasper, test } from './support/fixture'

declare global {
  var shownAlerts: Alert[]
  var faceUrls: string[]
}
type App = import('@playwright/test').ElectronApplication
const record = (app: App) =>
  app.evaluate(({ Notification, nativeImage }) => {
    globalThis.shownAlerts = []
    globalThis.faceUrls = []
    const read = nativeImage.createFromDataURL
    nativeImage.createFromDataURL = (url) => {
      globalThis.faceUrls.push(url)
      return read(url)
    }
    Notification.isSupported = () => true
    Notification.prototype.show = function () {
      globalThis.shownAlerts.push(this)
    }
    Notification.prototype.close = function () {
      this.emit('close')
    }
  })
const settings = (page: import('@playwright/test').Page, changes: Record<string, unknown>) =>
  page.evaluate((changes) => {
    const saved = JSON.parse(localStorage.getItem('hq.settings') || '{}')
    localStorage.setItem('hq.settings', JSON.stringify({ ...saved, ...changes }))
  }, changes)
const alerts = (app: App) =>
  app.evaluate(() => globalThis.shownAlerts.map((a) => ({ title: a.title, body: a.body, group: a.groupId })))

test('an alert stacks by chat, wears the Bot’s face and says why a turn failed', async ({
  hq: { app, page, server },
}) => {
  await record(app)
  await jasper(page)
  await settings(page, { showBody: true })
  await page.reload()
  await expect(page.locator('.chat-title')).toContainText('Jasper')
  await page.locator('#composer').fill('hold the reply')
  await page.locator('#composer').press('Enter')
  await expect.poll(() => server.active.has('jasper-main')).toBe(true)
  await page.getByRole('button', { name: 'Chat actions' }).click()
  await page.getByRole('menuitem', { name: 'New chat', exact: false }).click()
  // Eleven Bots, each with a drawing of its own.
  await expect
    .poll(() => app.evaluate(() => new Set(globalThis.faceUrls).size), { timeout: 15000 })
    .toBeGreaterThanOrEqual(11)
  const drawn = await app.evaluate(({ nativeImage }) =>
    globalThis.faceUrls.map((url) => nativeImage.createFromDataURL(url).getSize()),
  )
  expect(drawn.every(({ width, height }) => width === 128 && height === 128)).toBe(true)
  server.send('jasper', 'jasper-main', 'approval.request', {
    prompt_id: 'one',
    command: 'ls -la',
    choices: ['once', 'deny'],
  })
  await expect.poll(async () => (await alerts(app)).length).toBe(1)
  server.send(
    'jasper',
    'jasper-main',
    'message.complete',
    { status: 'error', error: 'The tool host stopped responding.' },
    'broken',
  )
  await expect.poll(async () => (await alerts(app)).length).toBe(2)
  const [ask, failed] = await alerts(app)
  expect(failed.body).toBe('Couldn’t finish: the tool host stopped responding')
  expect(ask.group).toMatch(/^hq\.chat\.[a-f0-9]{32}$/)
  expect(failed.group).toBe(ask.group)
})

test('outside chats stay quiet for replies and approvals, and reply banners start on', async ({
  hq: { app, page, server },
}) => {
  await record(app)
  const answer = server.answer.bind(server)
  server.answer = (profile, method, params) => {
    const result = answer(profile, method, params) as { info?: object }
    return method === 'session.resume' && params.session_id === 'jasper-main'
      ? { ...result, info: { ...result.info, source: 'telegram' } }
      : result
  }
  await jasper(page)
  // A save from before the banners started on.
  await page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem('hq.settings') || '{}')
    localStorage.setItem('hq.settings', JSON.stringify({ ...saved, replyPeek: false, outsideAlerts: false }))
    localStorage.removeItem('hq.replyBanners')
  })
  await page.reload()
  await expect(page.locator('.chat-title')).toContainText('Jasper')
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('hq.settings')!).replyPeek)).toBe(true)
  // A turned-off banner stays off, and an outside chat stays quiet for replies and approvals alike.
  await settings(page, { replyPeek: false, disabledAlerts: ['questions'] })
  await page.reload()
  await expect(page.locator('.chat-title')).toContainText('Jasper')
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('hq.settings')!).replyPeek)).toBe(false)
  const ask = (id: string) => {
    server.send('jasper', 'jasper-main', 'approval.request', {
      prompt_id: id,
      command: 'ls ' + id,
      choices: ['once', 'deny'],
    })
    server.send(
      'jasper',
      'jasper-main',
      'message.complete',
      { text: 'Done ' + id, status: 'completed' },
      'run-' + id,
    )
  }
  await page.locator('#composer').fill('hold the reply')
  await page.locator('#composer').press('Enter')
  await expect.poll(() => server.active.has('jasper-main')).toBe(true)
  await page.getByRole('button', { name: 'Chat actions' }).click()
  await page.getByRole('menuitem', { name: 'New chat', exact: false }).click()
  await expect(page.locator('.chat-title .chat-name')).toHaveText('New chat')
  ask('one')
  await page.waitForTimeout(1500)
  expect(await alerts(app)).toEqual([])
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('button', { name: 'Notifications', exact: true }).click()
  await page.getByRole('switch', { name: 'Outside Chats' }).click()
  await page.keyboard.press('Escape')
  ask('two')
  await expect.poll(async () => (await alerts(app)).length).toBe(2)
})

test('an approval counts down and copies its command, and a card copies one part', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  await page.locator('#composer').fill('hold the reply')
  await page.locator('#composer').press('Enter')
  await expect.poll(() => server.active.has('jasper-main')).toBe(true)
  await page.evaluate(() => {
    const seen = ((window as any).seenCopies = []) as string[]
    navigator.clipboard.writeText = async (text) => void seen.push(text)
  })
  const copied = () => page.evaluate(() => (window as any).seenCopies.at(-1))
  server.send('jasper', 'jasper-main', 'approval.request', {
    prompt_id: 'one',
    command: 'ls -la',
    choices: ['once', 'deny'],
    timeout_s: 75,
  })
  const request = page.locator('.prompt').filter({ hasText: 'ls -la' })
  await expect(request.getByRole('timer')).toHaveText(/Expires within 1:\d\d/)
  await request.locator('h3').click({ button: 'right' })
  await page.screenshot({ path: 'test-results/approval-copy.png' })
  await page.getByRole('menuitem', { name: 'Copy Command' }).click()
  await expect.poll(copied).toBe('ls -la')
  server.send('jasper', 'jasper-main', 'approval.settled', { prompt_id: 'one' })
  server.send('jasper', 'jasper-main', 'tool.start', {
    tool_id: 'd1',
    name: 'draft_message',
    args: { app: 'Email', to: 'ivy@example.com', subject: 'Friday', body: 'See you at ten.' },
  })
  server.send('jasper', 'jasper-main', 'tool.complete', {
    tool_id: 'd1',
    name: 'draft_message',
    args: { app: 'Email', to: 'ivy@example.com', subject: 'Friday', body: 'See you at ten.' },
    result: { ok: true },
  })
  const card = page.locator('.result-card.draft')
  await expect(card).toBeVisible()
  await card.locator('h3').click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Copy Text' })).toBeVisible()
  await page.getByRole('menuitem', { name: 'Copy Subject' }).click()
  await expect.poll(copied).toBe('Friday')
})

test('a Bot using its browser says so with Watch, in the window and outside it, unless Bot Info turns that off', async ({
  hq: { app, page, server },
}) => {
  await record(app)
  await jasper(page)
  await page.locator('#composer').fill('hold the reply')
  await page.locator('#composer').press('Enter')
  await expect.poll(() => server.active.has('jasper-main')).toBe(true)
  await page.getByTitle('Atlas', { exact: true }).click()
  await expect(page.locator('.chat-title')).toContainText('Atlas')
  const browse = (id: string) =>
    server.send(
      'jasper',
      'jasper-main',
      'tool.start',
      { name: 'browser_navigate', tool_id: id, args: {} },
      'work',
    )
  await page.evaluate(() => {
    document.hasFocus = () => false
  })
  browse('one')
  browse('two')
  await expect
    .poll(async () => (await alerts(app)).map((a) => a.title + ': ' + a.body))
    .toEqual(['Jasper: Using its browser'])
  expect(await app.evaluate(() => globalThis.shownAlerts[0].actions.map((a) => a.text))).toEqual(['Watch'])

  await page.getByTitle('Jasper', { exact: true }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Bot Info', exact: true }).click()
  await page.getByRole('tab', { name: 'Profile & connections' }).click()
  const alert = page.getByRole('switch', { name: 'Alert When It Uses Its Computer' })
  await expect(alert).toHaveAttribute('aria-checked', 'true')
  await page.getByRole('button', { name: /^Mute Notifications, Off/ }).click()
  await page.getByRole('menuitem', { name: 'One hour' }).click()
  await expect(page.getByRole('button', { name: /^Mute Notifications, Until / })).toBeVisible()
  await page.screenshot({ path: 'test-results/bot-placement.png' })
  await page.getByRole('button', { name: /^Section, Work/ }).click()
  await page.getByRole('menuitemradio', { name: 'Home' }).click()
  await expect(page.getByRole('button', { name: /^Section, Home/ })).toBeVisible()
  await page.getByRole('switch', { name: 'Show in Bots' }).click()
  await expect(page.getByRole('switch', { name: 'Show in Bots' })).toHaveAttribute('aria-checked', 'false')
  await page.getByRole('switch', { name: 'Show in Bots' }).click()
  await alert.click()
  await expect(alert).toHaveAttribute('aria-checked', 'false')
  const meta = () => (server.profiles.find((p) => p.name === 'jasper')!.ui_meta as any)['hermes-bots']
  await expect.poll(() => meta().screenAutoOpen).toBe(false)
  await alert.click()
  await expect.poll(() => meta().screenAutoOpen).toBe(true)
})
test('the banner for a Bot’s browser opens its viewer', async ({ hq: { page, server } }) => {
  await jasper(page)
  await page.locator('#composer').fill('hold the reply')
  await page.locator('#composer').press('Enter')
  await expect.poll(() => server.active.has('jasper-main')).toBe(true)
  await page.getByTitle('Atlas', { exact: true }).click()
  await expect(page.locator('.chat-title')).toContainText('Atlas')
  await page.evaluate(() => {
    document.hasFocus = () => true
  })
  server.send(
    'jasper',
    'jasper-main',
    'tool.start',
    { name: 'browser_navigate', tool_id: 'one', args: {} },
    'work',
  )
  const banner = page.getByRole('complementary', { name: 'Computer activity' })
  await expect(banner).toContainText('Jasper is using its browser')
  await page.screenshot({ path: 'test-results/presence-banner.png' })
  await banner.getByRole('button', { name: 'Dismiss' }).click()
  await expect(banner).toHaveCount(0)
})

test('the menu bar follows a reply while HQ is behind another app and opens its chat', async ({
  hq: { app, page, server },
}) => {
  test.skip(process.platform !== 'darwin', 'Menu bar')
  await app.evaluate(({ Tray }) => {
    const seen = ((globalThis as any).bar = {
      titles: [] as string[],
      menu: undefined as any,
      tray: undefined as any,
      destroyed: 0,
    })
    const { setTitle, destroy } = Tray.prototype
    Tray.prototype.setTitle = function (text: string) {
      seen.tray = this
      seen.titles.push(text)
      return setTitle.call(this, text)
    }
    Tray.prototype.destroy = function () {
      seen.destroyed++
      return destroy.call(this)
    }
    Tray.prototype.popUpContextMenu = function (menu: any) {
      seen.menu = menu
    }
  })
  await jasper(page)
  await page.evaluate(() => {
    document.hasFocus = () => false
  })
  await page.locator('#composer').fill('hold the reply')
  await page.locator('#composer').press('Enter')
  await expect.poll(() => server.active.has('jasper-main')).toBe(true)
  await expect.poll(() => app.evaluate(() => (globalThis as any).bar.titles.at(-1))).toMatch(/^0:\d\d$/)
  server.send(
    'jasper',
    'jasper-main',
    'tool.start',
    { name: 'read_file', tool_id: 'r', args: { path: '/Users/me/notes.txt' } },
    'work',
  )
  const lines = () =>
    app.evaluate(() => {
      const { bar } = globalThis as any
      bar.tray.emit('click')
      return bar.menu.items.map((item: any) => item.label)
    })
  await expect.poll(async () => (await lines())[0]).toMatch(/^Jasper · Reading .*notes\.txt.* · 0:\d\d$/)
  await page.getByTitle('Atlas', { exact: true }).click()
  await expect(page.locator('.chat-title')).toContainText('Atlas')
  await app.evaluate(() => (globalThis as any).bar.menu.items[0].click())
  await expect(page.locator('.chat-title')).toContainText('Jasper')
  await page.evaluate(() => {
    document.hasFocus = () => false
  })
  server.send('jasper', 'jasper-main', 'message.complete', { text: 'Done.', status: 'completed' })
  await expect.poll(async () => (await lines())[0]).toMatch(/^Jasper · Done · /)
  // Back in HQ, the finished line has nothing left to say.
  await page.evaluate(() => {
    document.hasFocus = () => true
    window.dispatchEvent(new Event('focus'))
  })
  await expect.poll(() => app.evaluate(() => (globalThis as any).bar.destroyed)).toBe(1)

  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('button', { name: 'Notifications', exact: true }).click()
  const progress = page.getByRole('switch', { name: 'Show Progress in Menu Bar' })
  await expect(progress).toHaveAttribute('aria-checked', 'true')
  await progress.scrollIntoViewIfNeeded()
  await page.screenshot({ path: 'test-results/menu-bar-settings.png' })
  await progress.click()
  await expect(page.getByRole('switch', { name: 'Group Into One Item' })).toHaveCount(0)
})
test('the Jobs icon turns while a job runs, and an old HQ add-on counts on Settings', async ({
  hq: { page, server },
}) => {
  const answer = server.answer.bind(server)
  server.answer = (profile, method, params) =>
    method === 'plugins.manage' && params.action === 'list'
      ? {
          ok: true,
          plugins: [
            {
              name: 'hermes-hq-push',
              key: 'hermes-hq-push',
              version: '0.9.10',
              source: 'user',
              status: 'enabled',
            },
          ],
        }
      : answer(profile, method, params)
  server.jobs.set('atlas', [
    {
      job_id: 'press',
      name: 'Press check',
      state: 'scheduled',
      enabled: true,
      schedule: '0 6 * * 1',
      last_status: 'ok',
      latest_run_status: 'running',
      latest_run_claimed_at: new Date().toISOString(),
      next_run_at: '2036-01-07T12:00:00Z',
    },
  ])
  await jasper(page)
  await page.evaluate(() =>
    Object.keys(localStorage)
      .filter((key) => key.startsWith('hq.pluginUpdateNotices'))
      .forEach((key) => localStorage.removeItem(key)),
  )
  await page.reload()
  const jobs = page.locator('.place-bar [data-place="jobs"]')
  await expect(jobs).toHaveAccessibleDescription('Jobs running: 1')
  await expect(jobs.locator('svg[data-running]')).toBeVisible()
  await jobs.screenshot({ path: 'test-results/jobs-running.png' })
  server.jobs.set('atlas', [])
  server.send('atlas', '', 'cron.changed', {})
  await expect(jobs.locator('svg[data-running]')).toHaveCount(0)
  const settings = page.getByRole('button', { name: 'Settings', exact: true })
  await expect(settings).toHaveAttribute('data-updates', '1', { timeout: 15000 })
  await expect(settings).toHaveAccessibleDescription('Add-on update available')
})
