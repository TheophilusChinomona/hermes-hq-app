import type { Page } from '@playwright/test'
import { expect, Fixture, jasper, test } from './support/fixture'
import { base, installStudio } from './support/studio'

test.skip(process.platform !== 'darwin', 'All Gateways Together belongs to the Mac title bar')

const list = (page: Page) => page.locator('.side-scroll')
const directory = (page: Page) =>
  page.evaluate(async () => JSON.stringify(await window.hq.call('gatewayDirectory', { refresh: false })))
const focus = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('focus')))

test('other gateways show and find last messages, groups and chats, with or without a window', async ({
  hq: { app, page, resize },
}, info) => {
  const studio = new Fixture()
  studio.rooms.push({
    room_id: 'garden',
    name: 'Garden plans',
    revision: 1,
    latest_seq: 1,
    created_at: Date.now() / 1000 - 600,
    updated_at: Date.now() / 1000 - 300,
    authority_gateway_id: 'studio-host',
    authority_epoch: 1,
    members: ['cove', 'sage'].map((id) => ({
      member_id: id,
      profile: id,
      display_name: id[0].toUpperCase() + id.slice(1),
      handle: id,
      target: { kind: 'local', profile: id },
    })),
  })
  studio.rooms.push({ ...studio.rooms.at(-1)!, room_id: 'old', name: 'Old plans', latest_seq: 0 })
  studio.roomLogs.set('old', [])
  studio.roomLogs.set('garden', [
    {
      room_id: 'garden',
      event_id: 'garden-1',
      seq: 1,
      kind: 'message.member',
      actor: { kind: 'member', id: 'cove', profile: 'cove' },
      created_at: Date.now() / 1000 - 300,
      payload: { text: 'The lanterns are on the gate' },
    },
  ])
  const shadow = studio.profiles.find((b) => b.name === 'atlas')!
  shadow.ui_meta['hermes-bots'].hidden = true
  for (const bot of studio.profiles)
    bot.canonical_session = {
      id: bot.name + '-main',
      last_active: Date.now() / 1000 - 60,
      preview:
        bot.name === 'milo'
          ? 'The **ladder** is in the shed'
          : bot.name === 'atlas'
            ? 'Quiet ladder count'
            : 'Ready for ' + bot.name,
    }
  try {
    await installStudio(app, studio)
    await app.evaluate((_electron, origin) => {
      const scope = globalThis as typeof globalThis & { studioAttempts: number; sidebarReads: number }
      scope.studioAttempts = 1
      scope.sidebarReads = 0
      const before = globalThis.fetch
      globalThis.fetch = async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input)
        if (url.origin !== origin || url.pathname !== '/api/profiles/sessions/sidebar')
          return before(input, init)
        scope.sidebarReads++
        const row = (id: string, title: string) => ({
          id,
          title,
          profile: 'milo',
          source: 'desktop',
          message_count: 3,
          last_active: Date.now() / 1000,
        })
        return Response.json({
          recents: { sessions: [row('milo-main', 'Bot Chat'), row('milo-shed', 'Shed inventory')], total: 2 },
        })
      }
    }, base)
    await resize(1360, 900)
    await jasper(page)
    await page.evaluate((address) => window.hq.call('gatewayAdd', { address, name: 'Studio' }), base)
    await expect.poll(() => app.windows().length).toBe(2)
    const remote = app.windows().find((w) => w !== page)!
    await jasper(remote)
    const { id } = await remote.evaluate(() => window.hq.call('gatewayTabs', {}))

    await list(remote).getByRole('button', { name: /^Old plans/ }).click({ button: 'right' })
    await remote.getByRole('menuitem', { name: 'Hide from Bots', exact: true }).click()

    // Words leave a window only once its Bots share one list.
    await expect.poll(() => directory(page)).toContain('Milo')
    expect(await directory(page)).not.toMatch(/ladder|lanterns|notes are ready|Friday/)
    await page.evaluate(() => window.hq.call('gatewayTabs', { enabled: true }))
    await page.bringToFront()
    const group = list(page).getByRole('region', { name: 'Studio Bots' })
    const milo = group.getByRole('button', { name: /^Milo, Studio/ })
    const garden = group.getByRole('button', { name: /^Garden plans, Studio/ })
    // A window reads its groups' last messages when it comes forward.
    await focus(remote)
    await expect(garden).toContainText('Cove: The lanterns are on the gate')
    await expect(garden.locator('.group-face svg')).toHaveCount(2)
    await expect(milo.locator('small')).not.toHaveText(/Studio|@milo/)

    // Without its window, the gateway stays in the list on one connection. A message that comes
    // after that is unread, in a chat and in a group.
    await remote.close()
    studio.profiles.find((b) => b.name === 'milo')!.canonical_session.last_active = Date.now() / 1000 + 60
    const later = {
      ...studio.roomLogs.get('garden')![0],
      event_id: 'garden-2',
      seq: 2,
      created_at: Date.now() / 1000 + 60,
    }
    studio.roomLogs.get('garden')!.push(later)
    Object.assign(
      studio.rooms.find((room) => room.room_id === 'garden')!,
      { latest_seq: 2, updated_at: later.created_at },
    )
    await expect.poll(() => app.windows().length).toBe(1)
    await page.bringToFront()
    await focus(page)
    const calls = studio.calls.length
    await expect(milo).toContainText('The ladder is in the shed')
    await expect(milo.locator('.bot-time')).toBeVisible()
    await expect(garden).toContainText('Cove: The lanterns are on the gate')
    await expect(group.getByRole('button', { name: /^Atlas/ })).toHaveCount(0)
    await expect(milo).toHaveAccessibleName(/1 unread/)
    await expect(garden).toHaveAccessibleName(/1 unread/)
    // A group hidden in its own window stays hidden without it.
    await expect(group.getByRole('button', { name: /^Old plans/ })).toHaveCount(0)
    for (let i = 0; i < 4; i++) await focus(page)
    const reads = studio.calls.slice(calls).map((c) => c.method)
    expect(reads.filter((m) => m === 'profiles.list').length).toBeLessThan(3)
    expect(reads.filter((m) => /inbox|transcript|resume|session\.list/.test(m))).toEqual([])
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await milo.scrollIntoViewIfNeeded()
      await page.screenshot({ path: info.outputPath('list-' + colorScheme + '.png'), scale: 'css' })
    }

    // Chats under its Bots.
    await page.getByRole('button', { name: 'Filter and sort Bots' }).click()
    await page.getByRole('menuitem', { name: 'Chats under Bots', exact: true }).press('ArrowRight')
    await page.getByRole('menuitemradio', { name: 'Pinned + 3 recent', exact: true }).press('Enter')
    await expect(list(page).getByRole('button', { name: /Shed inventory/ })).toBeVisible()
    await page.screenshot({ path: info.outputPath('chats-under.png'), scale: 'css' })

    // The words of a message find its Bot, and a hidden Bot only while Hidden Bots is open.
    await page.evaluate(() => {
      localStorage.setItem('hq.showInputOutsideChats', 'true')
      localStorage.setItem('hq.pageQuickAction.bots', 'search')
    })
    await page.reload()
    await jasper(page)
    const field = page.locator('#bot-list').getByRole('searchbox', { name: 'Search Bots' })
    await field.fill('ladder')
    const found = list(page).locator('.bot-button[data-gateway]')
    await expect(found).toHaveCount(1)
    await expect(found).toContainText('Milo')
    await field.fill('')
    await list(page)
      .getByRole('button', { name: /^Hidden Bots/ })
      .click()
    await field.fill('ladder')
    await expect(found).toHaveCount(2)
    await expect(list(page).locator('.bot-button[data-gateway][data-hidden]')).toContainText('Atlas')
    await page.screenshot({ path: info.outputPath('search-hidden.png'), scale: 'css' })
    await field.fill('lanterns')
    await expect(found).toHaveCount(1)
    await expect(found).toContainText('Garden plans')
    await field.fill('')
    // Search, the dialog, finds the same words.
    await page.locator('#bot-list').getByRole('button', { name: 'Search', exact: true }).click()
    const dialog = page.locator('.search-dialog')
    await dialog.locator('input').first().fill('lanterns')
    await expect(dialog.locator('.result').filter({ hasText: 'Garden plans · Studio' })).toContainText(
      'The lanterns are on the gate',
    )
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)

    // Turning the shared list off, or removing the gateway, takes the words away.
    await page.evaluate(() => window.hq.call('gatewayTabs', { enabled: false }))
    await expect(group).toHaveCount(0)
    expect(await directory(page)).not.toMatch(/ladder|lanterns/)
    await page.evaluate(() => window.hq.call('gatewayTabs', { enabled: true }))
    await focus(page)
    await expect(milo).toContainText('The ladder is in the shed')
    await page.evaluate((id) => window.hq.call('gatewayRemove', { id }), id)
    await expect(group).toHaveCount(0)
    expect(await directory(page)).not.toMatch(/ladder|lanterns|Studio/)
  } finally {
    for (const socket of studio.gateway.clients) socket.terminate()
    studio.gateway.close()
  }
})

test('Hermes on this Mac that is not running opens its window, and never offers to reconnect', async ({
  hq: { app, page },
}, info) => {
  const studio = new Fixture()
  try {
    await installStudio(app, studio)
    await app.evaluate(() => {
      ;(globalThis as typeof globalThis & { studioAttempts: number }).studioAttempts = 1
    })
    await jasper(page)
    await page.evaluate((address) => window.hq.call('gatewayAdd', { address, name: 'Studio' }), base)
    await expect.poll(() => app.windows().length).toBe(2)
    const remote = app.windows().find((w) => w !== page)!
    await jasper(remote)
    await remote.evaluate(() => window.hq.call('gatewayTabs', { enabled: true }))
    await app.evaluate(() => {
      process.env.HQ_BOT_HERMES = '/usr/bin/false'
    })
    await page.close()
    await remote.bringToFront()
    await focus(remote)
    const local = list(remote).getByRole('region', { name: 'Local Hermes Bots' })
    const row = local.locator('.side-create')
    await expect(row).toHaveText('Open gateway')
    for (let i = 0; i < 3; i++) await focus(remote)
    await expect(row).toHaveText('Open gateway')
    await remote.screenshot({ path: info.outputPath('local-stopped.png'), scale: 'css' })
    await row.click()
    await expect.poll(() => app.windows().length).toBe(2)
  } finally {
    for (const socket of studio.gateway.clients) socket.terminate()
    studio.gateway.close()
  }
})
