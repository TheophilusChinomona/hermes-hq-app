import { expect, Fixture, jasper, test } from './support/fixture'
import { base, installStudio } from './support/studio'

test.skip(process.platform === 'linux', 'All Gateways Together belongs to the Mac and Windows apps')

test('the Bots list pins, hides, sorts, filters and finds Bots of every gateway', async ({
  hq: { app, page, resize },
}) => {
  test.setTimeout(130000)
  const studio = new Fixture()
  const meta = (name: string, patch: object) => {
    const row = studio.profiles.find((p) => p.name === name)!
    row.ui_meta = { ...row.ui_meta, 'hermes-bots': { ...row.ui_meta?.['hermes-bots'], ...patch } }
  }
  meta('atlas', { pinned: true, hidden: false })
  meta('jasper', { pinned: false, hidden: false })
  studio.profiles.push({
    ...structuredClone(studio.profiles.find((p) => p.name === 'atlas')!),
    name: 'juno',
    ui_meta: { 'hermes-bots': { title: 'Juno', hidden: true } },
  })
  studio.rooms.push({
    room_id: 'covers',
    name: 'Cover team',
    revision: 1,
    latest_seq: 0,
    updated_at: Date.now() / 1000,
    members: [
      { profile: 'default', member_id: 'a', handle: 'hermes', display_name: 'HQ' },
      { profile: 'jasper', member_id: 'b', handle: 'jasper', display_name: 'Jasper' },
    ],
  })
  studio.roomLogs.set('covers', [])
  studio.roomDrivers.set('covers', {
    routing_modes: ['everyone'],
    working: false,
    blocked: false,
    pending_actions: [],
  })
  studio.threads.set('jasper-proof', [{ role: 'assistant', text: 'Private proof words', row_id: 1 }])
  studio.titles.set('jasper-proof', 'Studio proofs')
  try {
    await installStudio(app, studio)
    await app.evaluate(() => {
      Object.assign(globalThis, { studioAttempts: 1 })
      const previous = globalThis.fetch
      globalThis.fetch = async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input)
        if (url.pathname !== '/api/profiles/sessions/sidebar') return previous(input, init)
        return Response.json({
          recents: {
            total: 1,
            sessions: [
              {
                id: 'jasper-proof',
                profile: 'jasper',
                title: 'Studio proofs',
                source: 'webui',
                started_at: 1,
                last_active_at: 2,
              },
            ],
          },
        })
      }
    })
    await resize(1360, 840)
    await jasper(page)
    await page.evaluate((address) => window.hq.call('gatewayAdd', { address, name: 'Studio' }), base)
    await expect.poll(() => app.windows().length).toBe(2)
    const remote = app.windows().find((w) => w !== page)!
    await jasper(remote)
    await page.evaluate(() => window.hq.call('gatewayTabs', { enabled: true }))
    await page.bringToFront()
    const list = page.locator('.side-scroll')
    const group = list.getByRole('region', { name: 'Studio Bots' })
    const tile = list.locator('.pin-grid').getByRole('button', { name: /^Atlas, Studio/ })
    await expect(tile).toBeVisible()
    await expect(group.getByRole('button', { name: /^Atlas/ })).toHaveCount(0)
    await expect(group.getByRole('button', { name: /^Cover team/ })).toContainText('Group chat')
    // Both gateways have a Jasper, so this one says where it is.
    const jasperRow = group.getByRole('button', { name: /^Jasper, Studio/ })
    await expect(jasperRow.locator('.bot-name')).toHaveText('Jasper · Studio')
    await expect(jasperRow.locator('time')).toBeVisible()
    await list.getByRole('button', { name: /^Hidden Bots/ }).click()
    await expect(list.getByRole('button', { name: /^Juno, Studio/ })).toBeVisible()
    await expect(list).not.toContainText('Private proof words')

    const option = async (menu: string, value: string) => {
      await page.getByRole('button', { name: 'Filter and sort Bots', exact: true }).click()
      await page.getByRole('menuitem', { name: menu, exact: true }).press('ArrowRight')
      await page.getByRole('menuitemradio', { name: value, exact: true }).press('Enter')
    }
    await option('Show', 'Group chats')
    await expect(group.locator('.bot-button')).toHaveCount(1)
    await expect(list).toContainText('Filters apply to all gateways.')
    await page.getByRole('button', { name: 'Clear Bot filters' }).click()
    await option('Chats under Bots', 'Pinned + 3 recent')
    const chat = group.locator('.bot-children').getByRole('button', { name: 'Studio proofs' })
    await expect(chat).toBeVisible()
    await page.screenshot({ path: 'test-results/all-gateways-bots.png', scale: 'css' })
    await chat.click()
    await expect(remote.locator('.chat-title')).toContainText('Studio proofs')
    // Only a gateway in the shared list can be asked for its chats.
    await expect(
      page.evaluate(() =>
        window.hq.call('gatewayChildren', {
          id: 'nowhere',
          choices: [{ profile: 'jasper', mode: 'recent:3' }],
        }),
      ),
    ).rejects.toThrow(/All Gateways Together/)
  } finally {
    for (const socket of studio.gateway.clients) socket.terminate()
    studio.gateway.close()
  }
})
