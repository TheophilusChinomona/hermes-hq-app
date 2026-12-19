import { release } from 'node:os'
import { test, expect, accountAction, jasper } from './support/fixture'

// CoreText on macOS 26 (Darwin 25) rasterizes some Inter glyph edges
// differently. Keep the same strict comparison on each renderer.
const mac26 = process.platform === 'darwin' && release().startsWith('25.')
const mac26Variants = new Set([
  'answer-dark', 'message-dark', 'message-light', 'appearance-dark', 'appearance-light', 'hermes-navigation',
])
const reference = (name: string) => name + (mac26 && mac26Variants.has(name) ? '-macos26' : '') + '.png'

// Keep snapshots small and free of clocks, machine names, device lists and local Hermes data.
test.describe('HQ Bot visual references', () => {
  test.skip(process.platform !== 'darwin', 'These references use the macOS Electron renderer')
  test.use({ withAgent: true, visualReferences: true })

  // A default perceptual threshold can miss a squared-off corner on the dark pane.
  const capture = {
    scale: 'css',
    caret: 'hide',
    animations: 'disabled',
    threshold: 0.02,
    maxDiffPixels: 8,
  } as const

  test('conversation and appearance controls in both themes', async ({ hq: { page, resize } }) => {
    await resize(1440, 900)
    await jasper(page)
    const composer = page.locator('.chat .composer')
    const settings = page.getByRole('button', { name: 'Settings', exact: true })
    const appearance = page.locator('.settings-body .section').filter({ hasText: 'Accent color' })
    await page.getByRole('textbox', { name: 'Prompt', exact: true }).fill('A draft for Friday')
    await page.evaluate(() => document.fonts.ready)
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
      await page.mouse.move(4, 220)
      await page.getByRole('textbox', { name: 'Prompt', exact: true }).focus()
      await expect(composer).toHaveScreenshot(`composer-${colorScheme}.png`, capture)
      await expect(page.locator('.chat .assistant .bubble').last()).toHaveScreenshot(
        reference(`answer-${colorScheme}`),
        capture,
      )
      await expect(page.locator('.chat .user .bubble').last()).toHaveScreenshot(
        reference(`message-${colorScheme}`),
        capture,
      )
      await settings.click()
      await page
        .getByRole('dialog', { name: 'Settings' })
        .getByRole('button', { name: 'Appearance', exact: true })
        .click()
      await expect(appearance).toHaveScreenshot(reference(`appearance-${colorScheme}`), capture)
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog')).toHaveCount(0)
    }
  })

  test('Hermes profile, feature groups and selected destination', async ({ hq: { page, resize } }) => {
    await resize(1440, 900)
    await jasper(page)
    await accountAction(page, 'Advanced Bot settings')
    const nav = page.getByRole('navigation', { name: 'Settings' })
    await expect(nav.getByLabel('Hermes profile')).toHaveValue('jasper')
    await expect(nav.getByRole('button', { name: 'Check-ins', exact: true })).toBeInViewport({ ratio: 1 })
    await expect(nav.getByRole('button', { name: 'Tile Model', exact: true })).toBeInViewport({ ratio: 1 })
    const selected = nav.getByRole('button', { name: 'Advanced settings', exact: true })
    await expect(selected).toHaveAttribute('aria-current', 'page')
    await expect(selected).toHaveCSS('height', '32px')
    await expect(selected).toBeInViewport({ ratio: 1 })
    await expect(nav.getByRole('button', { name: 'Models & providers' })).toBeInViewport({ ratio: 1 })
    const system = nav.getByRole('button', { name: 'System & setup', exact: true })
    await page.mouse.move(4, 220)
    await expect(nav).toHaveScreenshot(reference('hermes-navigation'), capture)

    await nav.getByRole('button', { name: 'Usage', exact: true }).press('Tab')
    await expect(system).toBeFocused()
    await expect(system).toBeInViewport({ ratio: 1 })
    await system.press('Enter')
    await expect(system).toHaveAttribute('aria-current', 'page')
    await expect(system).toBeInViewport({ ratio: 1 })

    const toggle = page.getByRole('button', { name: 'Settings navigation' })
    await resize(801, 620)
    await expect(nav).toBeVisible()
    await expect(toggle).toBeHidden()
    await resize(800, 620)
    await expect(nav).toBeHidden()
    await toggle.click()
    await expect(nav.getByLabel('Hermes profile')).toHaveValue('jasper')
    await resize(520, 500)
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
    await nav.getByRole('button', { name: 'Usage', exact: true }).press('Tab')
    await expect(system).toBeFocused()
    await expect(system).toBeInViewport({ ratio: 1 })
    await page.screenshot({ path: 'test-results/settings-last-row.png', scale: 'css' })
    await page.keyboard.press('Escape')
    await expect(toggle).toBeVisible()
    await expect(nav).toBeHidden()
  })
})

test('the selected Bot, conversation and details share the desktop header', async ({
  hq: { page, resize },
}) => {
  await resize(1440, 900)
  await jasper(page)
  await expect(page.locator('.sidebar')).toHaveCSS('width', '280px')
  const list = page.locator('.sidebar')
  await expect(list.getByRole('heading', { name: 'Bots' })).toBeVisible()
  const row = list.locator('.bot-entry:not(.tile) .bot-button').first()
  await expect(row).toHaveCSS('min-height', '62px')
  await expect(row.locator('small')).toHaveCSS('white-space', 'nowrap')
  await expect(list.locator('.tile .bot-portrait').first()).toHaveCSS('width', '60px')
  await expect(page.locator('.inspector')).toHaveCSS('width', '320px')
  for (const selector of ['.side-top', '.chat-header', '.info-header']) {
    await expect(page.locator(selector)).toHaveCSS('height', '60px')
  }
  await expect(page.getByTitle('Jasper', { exact: true })).toHaveAttribute('aria-current', 'page')
  await expect(page.getByRole('tab', { name: 'Activity' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('button', { name: 'Search', exact: true })).toHaveCSS('width', '36px')
  await expect(page.getByRole('button', { name: 'Composer actions' })).toHaveCSS('width', '28px')

  // The dark answer's decorative inset must leave the keyboard focus ring visible.
  const answer = page.locator('.chat .assistant .bubble').last()
  await answer.press('Tab')
  await page.keyboard.press('Shift+Tab')
  await expect(answer).toBeFocused()
  await expect(answer).toHaveCSS('box-shadow', /0px 0px 0px 2px/)
})

test('compact settings preserve keyboard focus, motion preferences and scrolling', async ({
  hq: { page, resize },
}) => {
  await jasper(page)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const settings = page.getByRole('dialog', { name: 'Settings' })
  const nav = settings.getByRole('navigation')
  const general = nav.getByRole('button', { name: 'General' })
  const toggle = settings.getByRole('button', { name: 'Settings navigation' })
  await resize(801, 500)
  await expect(nav).toHaveCSS('width', '236px')
  await expect(general).toHaveCSS('min-height', process.platform === 'darwin' ? '32px' : '28px')
  await expect(general).toHaveAttribute('aria-current', 'page')
  for (const width of [800, 671, 670, 520]) {
    await resize(width, 500)
    await expect(nav).toBeHidden()
    await expect(toggle).toBeVisible()
  }
  await settings.getByRole('button', { name: 'Close dialog' }).focus()
  await page.keyboard.press('Tab')
  await expect(toggle).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(general).toBeFocused()
  await expect(general).toHaveCSS('min-height', '36px')
  await expect(general).toHaveCSS('outline-style', 'solid')
  await expect(general).toHaveCSS('outline-width', '2px')
  await expect(general).toHaveCSS('transition-duration', '0s')
  await expect(settings).toHaveCSS('animation-name', 'none')
  await page.keyboard.press('Escape')
  await expect(toggle).toBeFocused()
  await toggle.press('Enter')
  await page.keyboard.press('Tab')
  const appearance = nav.getByRole('button', { name: 'Appearance' })
  await expect(appearance).toBeFocused()
  await appearance.press('Enter')
  await expect(toggle).toBeFocused()
  const body = settings.locator('.agent-scroll')
  expect(await body.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
  expect(await body.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(0)
  await toggle.click()
  await nav.getByRole('button', { name: 'Typing & shortcuts' }).click()
  await settings.getByRole('button', { name: 'Keyboard shortcuts' }).scrollIntoViewIfNeeded()
  await expect(toggle).toBeInViewport()
  await expect(settings.getByRole('button', { name: 'Close dialog' })).toBeInViewport()
  await page.keyboard.press('Escape')
  await expect(settings).toHaveCount(0)
})
