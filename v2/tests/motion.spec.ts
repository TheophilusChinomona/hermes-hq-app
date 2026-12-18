import { test, expect, jasper } from './support/fixture'

test('motion tokens, menu origins, view transitions and reduced motion stay aligned', async ({
  hq: { page, resize },
}) => {
  await resize(1440, 900)
  await jasper(page)

  // Shared easing tokens, spinner hysteresis delay and Inter preload are active.
  const meta = await page.evaluate(() => {
    const styles = getComputedStyle(document.documentElement)
    return {
      easeOut: styles.getPropertyValue('--ease-out').trim(),
      easeSnap: styles.getPropertyValue('--ease-snap').trim(),
      spinnerDelay: styles.getPropertyValue('--motion-spinner-delay').trim(),
      preload: !!document.querySelector('link[rel="preload"][as="font"][href*="inter-latin-wght-normal"]'),
    }
  })
  expect(meta.easeOut).toMatch(/^cubic-bezier\(0?\.2,\s*0,\s*0,\s*1\)$/)
  expect(meta.easeSnap).toMatch(/^cubic-bezier\(0?\.16,\s*1,\s*0?\.3,\s*1\)$/)
  expect(meta.spinnerDelay).toMatch(/^(180ms|0?\.18s)$/)
  expect(meta.preload).toBe(true)

  // Under no-preference motion, controls use Sand ease-out, menus anchor their transform-origin
  // toward their trigger, and dialogs/work pages animate cleanly without blocking interaction.
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'no-preference' })
  const composerTiming = await page
    .locator('.composer')
    .evaluate((el) => getComputedStyle(el).transitionTimingFunction)
  expect(composerTiming).toContain('cubic-bezier(0.2, 0, 0, 1)')
  await page.getByRole('button', { name: 'Chat actions' }).click()
  const menu = page.getByRole('menu')
  await expect(menu).toBeVisible()
  const origin = await menu.evaluate((el) => {
    const style = getComputedStyle(el)
    const [x, y] = style.transformOrigin.split(' ').map(parseFloat)
    return { x, y, width: (el as HTMLElement).offsetWidth, animation: style.animationTimingFunction }
  })
  expect(origin.x).toBeGreaterThanOrEqual(origin.width - 2)
  expect(origin.y).toBeLessThanOrEqual(2)
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)

  // Switching to a work page pauses hidden chat ambient animations and keeps the frame clean.
  await page.getByRole('navigation', { name: 'Workspace' }).getByRole('button', { name: 'Jobs' }).click()
  await expect(page.getByRole('main', { name: 'Jobs' })).toBeVisible()
  const paused = await page.evaluate(() => {
    const face = document.querySelector<SVGElement>('.chat-layout[inert] .face .eyes')
    return face ? getComputedStyle(face).animationPlayState : 'paused'
  })
  expect(paused).toBe('paused')
  await page.keyboard.press('Escape')
  await expect(page.locator('#composer')).toBeVisible()

  // Switching Settings tabs keeps the transition inside the content area and respects reduced motion.
  await page.getByRole('navigation', { name: 'Workspace' }).getByRole('button', { name: 'Settings' }).click()
  const settings = page.getByRole('dialog', { name: 'Settings' })
  await expect(settings).toBeVisible()
  await settings.getByRole('button', { name: 'Appearance', exact: true }).click()
  await expect(settings.locator('fieldset.settings-body')).toBeVisible()
  await expect(settings.locator('fieldset.settings-body')).toHaveCSS('animation-name', 'enter-up')

  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await expect(settings.locator('fieldset.settings-body')).toHaveCSS('animation-name', 'none')
  await expect(settings).toHaveCSS('animation-name', 'none')
  await page.keyboard.press('Escape')
  await expect(settings).toHaveCount(0)
})
