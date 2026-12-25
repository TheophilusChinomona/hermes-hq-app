import { expect, Fixture, jasper, test } from './support/fixture'
import { base, installStudio } from './support/studio'

test.use({ withWorkspace: true })

test('check a closed gateway until quit, restore the owning draft and stop on account removal', async ({
  hq: { app, page, server },
}, info) => {
  test.setTimeout(150000)
  const studio = new Fixture()
  try {
    await installStudio(app, studio)
    await app.evaluate(() => {
      ;(globalThis as typeof globalThis & { studioAttempts: number }).studioAttempts = 1
    })
    await jasper(page)
    await page.locator('#composer').fill('This Mac only')
    await page.evaluate((address) => window.hq.call('gatewayAdd', { address, name: 'Studio' }), base)
    await expect.poll(() => app.windows().length).toBe(2)
    const remote = app.windows().find((w) => w !== page)!
    await jasper(remote)
    await remote.locator('#composer').fill('Keep in Studio')
    const id = await remote.evaluate(async () => (await window.hq.call('gatewayList', undefined)).active)
    const owner = await app.browserWindow(remote)
    await owner.evaluate((win) => win.setSize(520, 500))
    await remote.locator('.place-bar').getByRole('button', { name: 'More' }).click()
    await remote
      .getByRole('group', { name: 'More destinations' })
      .getByRole('button', { name: 'Gateways', exact: true })
      .click()
    const setting = remote.getByRole('switch', { name: 'Check in the background' })
    await expect(setting).toBeEnabled()
    await expect(setting).not.toBeChecked()
    await setting.press('Space')
    await expect(setting).toBeChecked()
    for (const colorScheme of ['light', 'dark'] as const) {
      await remote.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await expect(setting).toBeInViewport()
      expect(
        await remote
          .locator('.gateways-dialog .dialog-body')
          .evaluate((el) => el.scrollWidth <= el.clientWidth),
      ).toBe(true)
      await remote.screenshot({
        path: info.outputPath('gateway-check-' + colorScheme + '.png'),
        scale: 'css',
      })
    }
    await remote.keyboard.press('Escape')
    await expect(remote.getByRole('dialog', { name: 'Gateways' })).toBeHidden()
    await expect.poll(() => page.evaluate(() => window.hq.call('gatewayBackground', {}))).toBe(false)
    await remote.close()
    const cached = () =>
      page.evaluate(
        async (id) =>
          (await window.hq.call('gatewayDirectory', { refresh: false })).find((group) => group.id === id),
        id,
      )
    await expect.poll(async () => (await cached())?.state).toBe('online')
    expect((await cached())?.background).toBe(true)
    const remoteCalls = studio.calls.length
    studio.profiles.find((b) => b.name === 'jasper')!.canonical_session = {
      id: 'jasper-main',
      last_active: Date.now() + 60000,
      preview: 'Private Studio message',
    }
    await app.evaluate(({ powerMonitor }) => {
      powerMonitor.emit('resume')
    })
    await expect.poll(async () => (await cached())?.bots.find((b) => b.profile === 'jasper')?.unread).toBe(1)
    expect(JSON.stringify(await cached())).not.toMatch(
      /Private Studio|jasper-main|through|markers|Keep in Studio/,
    )
    // The check reads status and the finished turn. It never opens a chat.
    const reads = studio.calls.slice(remoteCalls).map((c) => c.method)
    expect(reads).toContain('profiles.list')
    const connecting = ['client.capabilities', 'runtime.describe']
    const allowed = [...connecting, 'profiles.list', 'session.active_list', 'session.transcript']
    expect(reads.filter((m) => !allowed.includes(m))).toEqual([])
    await page.evaluate((id) => window.hq.call('gatewayUse', { id, profile: 'jasper' }), id)
    await expect.poll(() => app.windows().length).toBe(2)
    const reopened = app.windows().find((w) => w !== page)!
    await expect(reopened.locator('#composer')).toHaveValue('Keep in Studio', { timeout: 15000 })
    await expect(page.locator('#composer')).toHaveValue('This Mac only')
    expect((await cached())?.background).toBeUndefined()
    expect(await reopened.evaluate(() => window.hq.call('gatewayBackground', {}))).toBe(true)
    await reopened.close()
    await expect.poll(async () => (await cached())?.state).toBe('online')
    await page.evaluate((id) => window.hq.call('gatewayRemove', { id }), id)
    expect(await cached()).toBeUndefined()
    await expect.poll(() => studio.gateway.clients.size).toBe(0)
    expect([...studio.calls, ...server.calls].some((c) => c.method === 'prompt.submit')).toBe(false)
  } finally {
    for (const socket of studio.gateway.clients) socket.terminate()
    studio.gateway.close()
  }
})

test('a closed gateway still posts a reply alert, and its click opens that window', async ({
  hq: { app, page },
}) => {
  test.setTimeout(150000)
  const studio = new Fixture()
  type Posted = typeof globalThis & { posted: Electron.Notification[]; studioAttempts: number }
  try {
    await installStudio(app, studio)
    await app.evaluate(({ Notification }) => {
      const state = globalThis as Posted
      state.studioAttempts = 1
      state.posted = []
      Notification.isSupported = () => true
      Notification.prototype.show = function () {
        state.posted.push(this)
      }
    })
    await jasper(page)
    await page.evaluate((address) => window.hq.call('gatewayAdd', { address, name: 'Studio' }), base)
    await expect.poll(() => app.windows().length).toBe(2)
    const remote = app.windows().find((w) => w !== page)!
    await jasper(remote)
    await remote.evaluate(() => window.hq.call('gatewayBackground', { enabled: true }))
    const before = studio.calls.length
    await remote.close()
    await expect.poll(() => studio.calls.slice(before).some((c) => c.method === 'profiles.list')).toBe(true)
    await page.waitForTimeout(1000)
    studio.profiles.find((b) => b.name === 'jasper')!.canonical_session = {
      id: 'jasper-main',
      last_active: Date.now() + 60000,
      preview: 'Private Studio message',
    }
    await app.evaluate(({ powerMonitor }) => {
      powerMonitor.emit('resume')
    })
    const posted = () => app.evaluate(() => (globalThis as Posted).posted.map((a) => [a.title, a.body]))
    // Previews are off, so the alert does not carry the message.
    await expect.poll(posted, { timeout: 40000 }).toEqual([['Jasper', 'New reply']])
    await app.evaluate(() => (globalThis as Posted).posted[0].emit('click', {} as Electron.Event))
    await expect.poll(() => app.windows().length).toBe(2)
    const reopened = app.windows().find((w) => w !== page)!
    await expect(reopened.locator('.chat-title')).toContainText('Jasper', { timeout: 20000 })
  } finally {
    for (const socket of studio.gateway.clients) socket.terminate()
    studio.gateway.close()
  }
})
