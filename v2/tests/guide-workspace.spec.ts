import { AxeBuilder } from '@axe-core/playwright'
import type { Page, TestInfo } from '@playwright/test'
import { expect, jasper, test } from './support/fixture'
import { gateway, openStudio } from './support/open-claw'
import topics from '../src/shared/hq2Guide.json' with { type: 'json' }

test.use({ withAgent: true, visualReferences: true })

const guide = (page: Page) => page.getByRole('dialog', { name: 'HQ 2 guide' })
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
async function fromMore(page: Page) {
  await page.locator('.place-bar').getByRole('button', { name: 'More', exact: true }).click()
  await page
    .getByRole('group', { name: 'More destinations' })
    .getByRole('button', { name: 'HQ 2 guide' })
    .click()
  await expect(guide(page)).toBeVisible()
}
async function checkLayout(page: Page, info: TestInfo, name: string) {
  const panel = guide(page)
  await expect(panel).toBeInViewport({ ratio: 1 })
  await expect(panel.locator('.primary')).toBeInViewport({ ratio: 1 })
  expect(await panel.locator('.dialog-body').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  await panel.screenshot({ path: info.outputPath('guide-' + name + '.png'), animations: 'disabled' })
  const { violations } = await new AxeBuilder({ page })
    .include('.hq2-guide')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .setLegacyMode()
    .analyze()
  expect(
    violations
      .filter((v) => v.impact === 'critical' || v.impact === 'serious')
      .map((v) => [v.id, v.nodes[0].target, v.nodes[0].failureSummary]),
  ).toEqual([])
}

test('a reader can leave, resume via More, finish and return to the same draft', async ({
  hq: { page, resize, server },
}, info) => {
  await jasper(page)
  const draft = page.locator('#composer')
  await draft.fill('Keep the blue samples')
  const pins = page.locator('.place-bar [data-place]')
  const order = () => pins.evaluateAll((items) => items.map((el) => el.getAttribute('data-place')))
  const before = await order()
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  // HQ 1 was never on Windows, so the guide is only under More there.
  if (process.platform === 'win32') {
    await expect(button(page, 'Moving from HQ 1?')).toHaveCount(0)
    await fromMore(page)
  } else await button(page, 'Moving from HQ 1?').press('Enter')
  const panel = guide(page)
  const title = panel.locator('.dialog-body h2')
  await expect(title).toBeFocused()
  await expect(panel.locator('.row').last()).toBeInViewport({ ratio: 1 })
  await checkLayout(page, info, 'contents')
  await button(page, 'Start guide').click()
  await expect(title).toHaveText(topics[0].title)
  await checkLayout(page, info, 'start')
  await button(page, 'Next').click()
  await button(page, 'Back').click()
  await button(page, 'Topics').click()
  await button(page, 'Bring over local Mac drafts').click()
  await expect(title).toHaveText(topics[3].title)
  await page.keyboard.press('Escape')
  await expect(panel).toBeHidden()
  await expect(button(page, 'Moving from HQ 1?')).toHaveCount(0)
  await expect(page.locator('.more-places')).toBeFocused()
  await button(page, 'Settings').click()
  await button(page, 'Appearance').click()
  await page.getByLabel('Interface text', { exact: true }).selectOption('largest')
  await page.keyboard.press('Escape')
  await resize(520, 500)
  await page.emulateMedia({ colorScheme: 'dark', contrast: 'more', reducedMotion: 'reduce' })
  await fromMore(page)
  await button(page, 'Resume guide').click()
  await expect(title).toHaveText(topics[3].title)
  await checkLayout(page, info, 'compact')
  await panel.locator('.dialog-body').evaluate((el) => (el.scrollTop = el.scrollHeight))
  for (const topic of topics.slice(4)) {
    await button(page, 'Next').click()
    await expect(title).toHaveText(topic.title)
    await expect(title).toBeFocused()
    await expect(title).toBeInViewport()
  }
  await button(page, 'Finish').click()
  await expect(panel).toBeHidden()
  await expect(draft).toHaveValue('Keep the blue samples')
  await expect(page.locator('.chat-title')).toContainText('Jasper')
  await resize(1440, 900)
  expect(await order()).toEqual(before)
  await button(page, 'Search').click()
  const search = page.getByRole('combobox')
  await search.fill('walkthrough')
  await search.press('Enter')
  await expect(button(page, 'Start guide')).toBeVisible()
  await button(page, 'Close dialog').click()
  await expect(draft).toHaveValue('Keep the blue samples')
  expect(server.calls.filter((call) => call.method === 'prompt.submit')).toEqual([])
})

test('dismissal sticks and the optional guide inside What’s new returns one level at a time', async ({
  hq,
}) => {
  if (process.platform !== 'win32') await button(hq.page, 'Dismiss guide invitation').click()
  await expect(button(hq.page, 'Moving from HQ 1?')).toHaveCount(0)
  const { page, resize, relaunch } = await hq.relaunch()
  await expect(button(page, 'Moving from HQ 1?')).toHaveCount(0)
  await resize(520, 500)
  await button(page, 'Settings').click()
  await button(page, 'Settings navigation').click()
  await button(page, 'About HQ Bot').click()
  await button(page, 'What’s new').click()
  await button(page, 'HQ 2 guide').click()
  await button(page, 'Find an old conversation').click()
  await expect(guide(page).getByText('Check the last reply')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'What’s new' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'Settings', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  const again = await relaunch()
  await fromMore(again.page)
  await button(again.page, 'Resume guide').click()
  await expect(guide(again.page).locator('.dialog-body h2')).toHaveText('Find an old conversation')
})

test.describe('before sign-in', () => {
  test.use({ gatewayOffline: true })
  test('the offline guide needs no gateway and returns to Welcome', async ({ hq: { page, resize } }) => {
    await resize(520, 500)
    const link = button(page, 'HQ 2 guide')
    await link.click()
    await button(page, 'Reconnect to your Bots').click()
    await expect(guide(page).getByText('Hermes at an address')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(guide(page)).toBeHidden()
    await expect(link).toBeFocused()
    await expect(page.locator('.welcome[data-state="offline"]')).toBeVisible()
  })
})

test('a read-only OpenClaw window shares only the local guide position with Hermes', async ({ hq }) => {
  const studio = await gateway(false, true)
  try {
    const remote = await openStudio(hq, studio)
    // Windows never had HQ 1, so nothing invites there.
    if (process.platform !== 'win32') await expect(button(hq.page, 'Moving from HQ 1?')).toBeVisible()
    await fromMore(remote)
    await button(remote, 'Reconnect to your Bots').click()
    await expect(guide(remote).getByRole('heading', { name: 'OpenClaw' })).toBeVisible()
    await remote.keyboard.press('Escape')
    await expect(remote.locator('.chat-title')).toContainText('Nova')
    await expect(button(hq.page, 'Moving from HQ 1?')).toHaveCount(0)
    await hq.page.bringToFront()
    await fromMore(hq.page)
    await button(hq.page, 'Resume guide').click()
    await expect(guide(hq.page).locator('.dialog-body h2')).toHaveText('Reconnect to your Bots')
    await hq.page.keyboard.press('Escape')
    await expect(hq.page.locator('.chat-title')).toContainText('Jasper')
    expect(studio.calls.filter(({ method }) => method === 'chat.send')).toEqual([])
  } finally {
    studio.close()
  }
})
