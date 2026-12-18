import type { Page } from '@playwright/test'
import { expect, Fixture, jasper, test } from './support/fixture'
import { base, installStudio } from './support/studio'

test.skip(process.platform !== 'darwin', 'Combined tabs belong to the Mac title bar')
test.use({ withWorkspace: true })

const bar = (page: Page) => page.getByRole('tablist', { name: 'Open chats' })
const tabs = (page: Page) => bar(page).getByRole('tab')
const tab = (page: Page, name: string) => bar(page).getByRole('tab', { name, exact: true })
const snapshot = (page: Page) => page.evaluate(() => window.hq.call('gatewayTabs', {}))

async function openGateways(page: Page) {
  await page.locator('.place-bar').getByRole('button', { name: 'More' }).click()
  await page
    .getByRole('group', { name: 'More destinations' })
    .getByRole('button', { name: 'Gateways', exact: true })
    .click()
  await expect(page.getByRole('dialog', { name: 'Gateways' })).toBeVisible()
  return page.getByRole('switch', { name: 'All Gateways Together' })
}

test('a second gateway enables the page switcher without moving the title', async ({ hq: { app, page } }) => {
  const studio = new Fixture()
  try {
    await installStudio(app, studio)
    await app.evaluate(() => {
      ;(globalThis as typeof globalThis & { studioAttempts: number }).studioAttempts = 1
    })
    await jasper(page)
    const heading = page.locator('.side-top .page-heading')
    const title = heading.getByRole('heading', { name: 'Bots' })
    const name = heading.getByText('This Mac', { exact: true })
    await expect(name).toBeVisible()
    await expect(heading.locator('button, svg')).toHaveCount(0)
    const before = await title.boundingBox()
    const subtitle = await name.boundingBox()
    await page.evaluate((address) => window.hq.call('gatewayAdd', { address, name: 'Studio' }), base)
    await expect.poll(() => app.windows().length).toBe(2)
    const remote = app.windows().find((w) => w !== page)!
    await jasper(remote)
    await expect(remote.getByRole('button', { name: 'Gateways, Studio', exact: true })).toBeVisible()
    await expect(heading.locator('button svg')).toBeVisible()
    expect(await title.boundingBox()).toEqual(before)
    expect(await name.boundingBox()).toEqual(subtitle)
    await page.bringToFront()
    await page.locator('.place-bar').getByRole('button', { name: 'More' }).press('Enter')
    await page.getByRole('group', { name: 'More destinations' }).getByRole('button', { name: 'Tasks', exact: true }).press('Enter')
    const switcher = page.locator('.work-header').getByRole('button', { name: 'Gateways, This Mac' })
    await switcher.press('Enter')
    await expect(page.getByRole('dialog', { name: 'Gateways', exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(switcher).toBeFocused()
    const { id } = await snapshot(remote)
    await remote.close()
    await expect.poll(() => app.windows().length).toBe(1)
    await page.evaluate((id) => window.hq.call('gatewayRemove', { id }), id)
    await expect(switcher).toHaveCount(0)
    await expect(page.locator('.work-header .page-heading > span')).toHaveText('This Mac')
  } finally {
    for (const socket of studio.gateway.clients) socket.terminate()
    studio.gateway.close()
  }
})

test('All Gateways Together shares Mac tabs and navigation while each gateway keeps its own drafts', async ({
  hq: { app, page, server, resize },
}, info) => {
  test.setTimeout(130000)
  const studio = new Fixture()
  const localName = 'Jasper · Local Hermes'
  const remoteName = 'Jasper · Studio'
  const sid = 'jasper-studio-proof'
  studio.threads.set(sid, [{ role: 'assistant', text: 'Check the proof.', row_id: 1 }])
  studio.titles.set(sid, 'Studio proofs')
  try {
    await installStudio(app, studio)
    await app.evaluate(() => {
      ;(globalThis as typeof globalThis & { studioAttempts: number }).studioAttempts = 1
    })
    await resize(1360, 840)
    await jasper(page)
    await page.locator('#composer').fill('For Local Hermes only')
    const localOrder = await tabs(page).allTextContents()
    await expect(await openGateways(page)).toHaveCount(0)
    await page.keyboard.press('Escape')
    await page.evaluate((address) => window.hq.call('gatewayAdd', { address, name: 'Studio' }), base)
    await expect.poll(() => app.windows().length).toBe(2)
    const remote = app.windows().find((w) => w !== page)!
    await jasper(remote)
    await remote.locator('#composer').fill('For Studio only')
    const remoteOrder = await tabs(remote).allTextContents()
    const { id } = await snapshot(remote)
    expect(id).toBeTruthy()
    const owner = await app.browserWindow(remote)
    await owner.evaluate((win) => win.setSize(520, 500))
    const together = await openGateways(remote)
    await expect(together).toBeEnabled()
    await expect(together).not.toBeChecked()
    await together.press('Space')
    await expect(together).toBeChecked()
    for (const colorScheme of ['light', 'dark'] as const) {
      await remote.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await expect(together).toBeInViewport()
      expect(
        await remote
          .locator('.gateways-dialog .dialog-body')
          .evaluate((el) => el.scrollWidth <= el.clientWidth),
      ).toBe(true)
      await remote.screenshot({
        path: info.outputPath('combined-tabs-' + colorScheme + '.png'),
        scale: 'css',
      })
    }
    await remote.keyboard.press('Escape')
    await expect(remote.getByRole('dialog', { name: 'Gateways' })).toBeHidden()
    await owner.evaluate((win) => win.setSize(1360, 840))
    await owner.dispose()

    // The same profile identifier is present on both gateways.
    for (const window of [page, remote]) {
      await expect(tab(window, localName)).toBeVisible()
      await expect(tab(window, remoteName)).toBeVisible()
    }
    const order = await tabs(remote).allTextContents()
    await tab(remote, localName).press('Shift+F10')
    await remote.getByRole('menuitem', { name: 'Pin tab', exact: true }).press('Enter')
    for (const window of [page, remote]) {
      await expect(tab(window, localName)).toHaveAccessibleDescription(/Pinned/)
      await expect(tabs(window)).toHaveText(order)
    }

    await remote.locator('.place-bar').getByRole('button', { name: 'Jobs', exact: true }).click()
    await expect(remote.getByRole('main', { name: 'Jobs' })).toBeVisible()
    await expect.poll(async () => (await snapshot(remote)).history.at(-1)?.page).toBe('jobs')
    await tab(remote, localName).click()
    await expect.poll(async () => (await snapshot(page)).history.at(-1)?.gateway).toBe('')
    await expect(page.locator('#composer')).toHaveValue('For Local Hermes only')
    await page.getByRole('button', { name: 'Go back', exact: true }).click()
    await expect.poll(async () => (await snapshot(remote)).focusedId).toBe(id)
    await expect(remote.getByRole('main', { name: 'Jobs' })).toBeVisible()
    await remote.getByRole('button', { name: 'Go forward', exact: true }).click()
    await expect.poll(async () => (await snapshot(page)).focusedId).toBe('')
    await expect(page.locator('#composer')).toHaveValue('For Local Hermes only')
    await tab(page, remoteName).click()
    await expect(remote.locator('#composer')).toHaveValue('For Studio only')
    expect(JSON.stringify(await snapshot(remote))).not.toMatch(/For Studio only|For Local Hermes only/)

    const active = await openGateways(remote)
    await expect(active).toBeChecked()
    await active.press('Space')
    await expect(active).not.toBeChecked()
    await remote.keyboard.press('Escape')
    await expect(tabs(page)).toHaveText(localOrder)
    await expect(tabs(remote)).toHaveText(remoteOrder)
    await expect(tab(page, 'Jasper')).not.toHaveAccessibleDescription(/Pinned/)
    await expect(page.locator('#composer')).toHaveValue('For Local Hermes only')
    await expect(remote.locator('#composer')).toHaveValue('For Studio only')

    const again = await openGateways(remote)
    await again.press('Space')
    await expect(again).toBeChecked()
    await remote.keyboard.press('Escape')
    await expect(tabs(page)).toHaveText(order)
    await expect(tab(page, localName)).toHaveAccessibleDescription(/Pinned/)
    await page.evaluate((id) => window.hq.call('gatewayRename', { id, name: 'Printing' }), id)
    await expect(tab(page, 'Jasper · Printing')).toBeVisible()

    // A session tab must reopen its owning gateway and exact conversation,
    // even when that gateway last had its main Bot chat selected.
    await remote.locator('.chat-tabs').getByRole('button', { name: 'Studio proofs' }).click()
    await expect(tab(page, 'Studio proofs')).toBeVisible()
    await remote.locator('#composer').fill('For the proof only')
    // A local draft can move across a shared session without being sent to Studio.
    await page.getByRole('button', { name: 'Start chat in a tab' }).click()
    await page.locator('#composer').fill('A private new draft')
    const draft = tab(page, 'New chat')
    await draft.press('Shift+F10')
    await page.getByRole('menuitem', { name: 'Move tab left' }).press('Enter')
    await expect(tabs(page).last()).toHaveAccessibleName('Studio proofs')
    await expect(draft).toBeFocused()
    await expect(tab(remote, 'New chat')).toHaveCount(0)
    await tab(page, localName).click()
    await draft.press('Delete')
    await expect(draft).toHaveCount(0)
    await tab(remote, 'Jasper · Printing').click()
    await expect(remote.locator('#composer')).toHaveValue('For Studio only')
    await remote.close()
    await expect.poll(() => app.windows().length).toBe(1)
    await tab(page, 'Studio proofs').click()
    await expect.poll(() => app.windows().length).toBe(2)
    const reopened = app.windows().find((w) => w !== page)!
    await expect(tab(reopened, 'Studio proofs')).toHaveAttribute('aria-selected', 'true', { timeout: 15000 })
    await expect(reopened.locator('#composer')).toHaveValue('For the proof only')
    await expect(page.locator('#composer')).toHaveValue('For Local Hermes only')
    // A command that needs another window to navigate must wait for that
    // window's unsaved editor. Cancelling leaves both strips untouched.
    await page.locator('.place-bar').getByRole('button', { name: 'More', exact: true }).click()
    await page
      .getByRole('group', { name: 'More destinations' })
      .getByRole('button', { name: 'Projects', exact: true })
      .click()
    await page.locator('.work-page').getByRole('button', { name: 'New project' }).click()
    await page.getByLabel('Project name').fill('Studio notes')
    const closeOthers = async () => {
      await tab(reopened, localName).press('Shift+F10')
      await reopened.getByRole('menuitem', { name: 'Close other tabs' }).press('Enter')
    }
    await closeOthers()
    await page.getByRole('button', { name: 'Keep editing' }).click()
    await expect(page.getByLabel('Project name')).toHaveValue('Studio notes')
    await expect(tab(reopened, 'Studio proofs')).toHaveAttribute('aria-selected', 'true')
    await closeOthers()
    await page.getByRole('button', { name: 'Discard changes' }).click()
    await expect(tabs(reopened)).toHaveText(['Jasper'])
    await expect(reopened.getByText('Select a Bot', { exact: true })).toBeVisible()
    await expect(page.locator('#composer')).toHaveValue('For Local Hermes only')
    // Closing a tab in the other window must not force a local dialog to close.
    await page.getByRole('button', { name: 'Search', exact: true }).click()
    const search = page.getByRole('dialog', { name: 'Search' })
    await expect(search).toBeVisible()
    await tab(reopened, 'Jasper').press('Delete')
    await expect(tabs(page)).toHaveCount(0)
    await expect(search).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByText('Select a Bot', { exact: true })).toBeVisible()
    await page.locator('.sidebar').getByTitle('Jasper', { exact: true }).click()
    await expect(page.locator('#composer')).toHaveValue('For Local Hermes only')
    await reopened.close()
    await expect.poll(() => app.windows().length).toBe(1)
    await page.evaluate((id) => window.hq.call('gatewayRemove', { id }), id)
    await expect(tabs(page)).toHaveText(localOrder)
    expect((await snapshot(page)).enabled).toBe(false)
    await expect(await openGateways(page)).toHaveCount(0)
    expect([...studio.calls, ...server.calls].some((c) => c.method === 'prompt.submit')).toBe(false)
  } finally {
    for (const socket of studio.gateway.clients) socket.terminate()
    studio.gateway.close()
  }
})
