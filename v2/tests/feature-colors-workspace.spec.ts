import { expect, jasper, test } from './support/fixture'
import { swatches } from '../src/shared/types'

test.use({ withTasks: 'sample' })

test('Tasks keeps More colors in the sidebar and compact menu and honors custom lists', async ({
  hq: { page, resize },
}) => {
  await resize(1440, 900)
  await jasper(page)
  await page.locator('.place-bar').getByRole('button', { name: 'More', exact: true }).press('Enter')
  const more = page.getByRole('group', { name: 'More destinations' })
  const tasks = more.getByRole('button', { name: 'Tasks', exact: true })
  await expect(tasks).toBeVisible()

  await tasks.press('Enter')
  await expect(page.locator('.tasks-views')).toBeVisible()
  for (const theme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce', contrast: 'no-preference' })
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    const inks = new Map<string, string>()
    for (const compact of [false, true]) {
      await resize(compact ? 520 : 1440, compact ? 500 : 900)
      if (compact) await page.getByRole('button', { name: /^Task views, / }).press('Enter')
      const views = compact ? page.getByRole('menu') : page.locator('.tasks-views')
      // A menu row reads its count after its name, as the lists already did.
      const row = (name: string) =>
        views.getByRole(compact ? 'menuitem' : 'button', {
          name: new RegExp('^' + name + (compact ? '(\\s*\\d+)?$' : '$')),
        })
      for (const [name, tone] of Object.entries({
        Today: 'orange',
        Upcoming: 'indigo',
        Inbox: 'pink',
        Logbook: 'green',
        Goals: 'teal',
        All: 'blue',
      })) {
        const icon = row(name).locator('svg[data-hq-tone]')
        await expect(icon).toHaveAttribute('data-hq-tone', tone)
        const ink = await icon.evaluate((svg) => getComputedStyle(svg).color)
        if (compact) expect(ink).toBe(inks.get(name))
        else inks.set(name, ink)
      }
      expect(new Set(inks.values()).size).toBe(6)
      const custom = views
        .getByRole(compact ? 'menuitem' : 'button', { name: /^Design/ })
        .locator('svg')
        .first()
      await expect(custom).toHaveCSS(
        'color',
        await page.evaluate((value) => {
          const style = document.createElement('span').style
          style.color = value
          return style.color
        }, swatches.Purple),
      )
      await page.mouse.move(1, 1)
      await page.screenshot({
        path: 'test-results/tasks-' + (compact ? 'views' : '1440') + '-' + theme + '.png',
        scale: 'css',
      })
      if (compact) await page.keyboard.press('Escape')
    }
    await resize(1440, 900)
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce', contrast: 'more' })
    await expect(page.locator('html')).toHaveAttribute('data-contrast', 'high')
    const upcoming = page.locator('.tasks-views').getByRole('button', { name: 'Upcoming' })
    const glyph = upcoming.locator('svg')
    const highContrast = await glyph.evaluate((svg) => getComputedStyle(svg).color)
    expect(highContrast).not.toBe(inks.get('Upcoming'))
    await upcoming.press('Enter')
    await expect(upcoming).toHaveAttribute('aria-pressed', 'true')
    await expect(glyph).toHaveCSS('color', highContrast)
    await page.locator('.tasks-views').getByRole('button', { name: 'Today' }).press('Enter')
  }
})
