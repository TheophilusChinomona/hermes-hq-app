import type { WebSocket } from 'ws'
import { expect, jasper, test } from './support/fixture'
import { services } from './support/services'
import { openViewer } from './support/viewer'
import { watchBase as base } from '../src/shared/watch'

test.use({ withAgent: true })
test('a Bot that needs you in its browser says so in its chat and once in an alert', async ({
  hq: { app, page, server },
}) => {
  await app.evaluate(({ Notification }) => {
    globalThis.savedAlerts = []
    Notification.isSupported = () => true
    Notification.prototype.show = function () {
      globalThis.savedAlerts.push(this)
    }
    Notification.prototype.close = function () {
      this.emit('close')
    }
  })
  services(server, ({ path }) =>
    path === base + '/health' ? { installed: true, protocol: 3, features: { control: true } } : undefined,
  )
  let feed: WebSocket | undefined
  const send = (ask = '', active = true, other: object[] = []) =>
    feed!.send(
      JSON.stringify({
        schema: 'dispatch-browser.list.v3',
        browsers: [
          {
            profile: 'jasper',
            id: 'a'.repeat(24),
            session_id: 'jasper-main',
            url: 'https://studio.test/private-agenda',
            active,
            busy: 0,
            agent_at: 10,
            control: 'bot',
            ask,
          },
          ...other,
        ],
      }),
    )
  server.gateway.on('connection', (socket, req) => {
    if (new URL(req.url!, 'http://localhost').pathname !== base + '/activity') return
    feed = socket
    send()
  })
  await page.reload()
  await jasper(page)
  await expect.poll(() => !!feed).toBe(true)
  await expect(page.getByRole('button', { name: /^Activity: Browsing studio\.test/ })).toBeVisible()
  send('Enter the code')
  await expect(page.getByRole('button', { name: /^Activity: Jasper needs you in its browser/ })).toBeVisible()
  const alerts = () => app.evaluate(() => globalThis.savedAlerts.map((alert) => [alert.title, alert.body]))
  // This chat is in front, so it speaks for itself.
  expect(await alerts()).toEqual([])
  send()
  await expect(page.getByRole('button', { name: /^Activity: Browsing studio\.test/ })).toBeVisible()

  await page.locator('.bot-button[data-profile="milo"]').click()
  await expect(page.locator('.chat-title')).toContainText('Milo')
  // The window in front shows a banner, which leaves with the question.
  await page.evaluate(() => {
    document.hasFocus = () => true
  })
  const banner = page.getByRole('complementary', { name: 'Computer activity' })
  send('Pick a seat')
  await expect(banner).toContainText('Jasper needs you in its browser')
  send()
  await expect(banner).toHaveCount(0)
  expect(await alerts()).toEqual([])
  await page.evaluate(() => {
    document.hasFocus = () => false
  })
  send('Choose a date')
  await expect.poll(alerts).toEqual([['Jasper', 'Needs you in its browser']])
  send('Choose a date')
  await openViewer(app, page, 'watchBrowser', () =>
    app.evaluate(() => globalThis.savedAlerts[0].emit('click')),
  )
  expect(await alerts()).toHaveLength(1)
  await expect(page.locator('.chat-title')).toContainText('Milo')

  // Two Bots that ask together are both heard.
  const other = (profile: string, id: string, agent_at: number) => ({
    profile,
    id: id.repeat(24),
    session_id: profile + '-side',
    url: 'https://studio.test',
    active: true,
    busy: 0,
    agent_at,
    control: 'bot',
    ask: 'Sign in',
  })
  send('', true, [other('tulip', 'c', 11), other('atlas', 'b', 12)])
  await expect.poll(async () => (await alerts()).slice(1).map(([title]) => title)).toEqual(['Tulip', 'Atlas'])
})
