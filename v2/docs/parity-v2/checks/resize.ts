// Run only via replay.py --resize with the fictional Electron profile.
import { test, expect, jasper } from './support/fixture'

test('measure a side-chat header throughout a resize', async ({ hq: { page, server, resize } }) => {
  test.setTimeout(360000)
  await jasper(page)
  const id = 'jasper-planning'
  const name = 'Review plans for the new design studio and art department'
  server.threads.set(id, [{ role: 'assistant', text: 'A long project', row_id: 902 }])
  server.titles.set(id, name)
  await page.getByRole('tab', { name: 'Sessions' }).click()
  await page
    .getByRole('tabpanel')
    .getByRole('button', { name: /Review plans/ })
    .click()
  const title = page.locator('.chat-title')
  await expect(title.locator('.chat-name')).toHaveText(name)
  await expect(title.locator('.chat-owner')).toHaveText('Jasper')
  server.send('jasper', id, 'session.info', { model: 'longcustommodel'.repeat(8), provider: 'local' })
  await expect(title.locator('.chat-model')).toContainText('Longcustommodel')

  // Read all three items in the same frame. Sequential boundingBox calls can mix layouts.
  const sample = (wait: boolean) =>
    page.evaluate(async (wait) => {
      if (wait)
        await new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())))
      const element = (selector: string) => {
        const found = document.querySelector<HTMLElement>(selector)
        if (!found) throw new Error('Missing ' + selector)
        return found
      }
      const button = element('.chat-title')
      const bounds = button.getBoundingClientRect()
      const back = element('.chat-header .head-left').getBoundingClientRect()
      const actions = element('.chat-header .head-right').getBoundingClientRect()
      const left = bounds.left - back.right
      const right = actions.left - bounds.right
      const overflow = button.scrollWidth - button.clientWidth
      return { width: innerWidth, left, right, overflow, fits: left > 0 && right > 0 && overflow <= 0 }
    }, wait)
  const widths = [
    520, 1280, 520, 521, 580, 640, 768, 800, 900, 965, 980, 1024, 1100, 1152, 1280, 1440, 520, 820, 520, 1440,
    520, 588, 520, 1024, 520, 840, 520, 1440, 520, 600, 520, 1440,
  ]
  const rows = []
  for (const colorScheme of ['light', 'dark'] as const) {
    for (const reducedMotion of ['reduce', 'no-preference'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion })
      for (const width of widths) {
        await resize(width, 500)
        const start = await sample(false)
        const second = await sample(true)
        const end = await sample(true)
        rows.push({ width, colorScheme, reducedMotion, start, second, end })
      }
    }
  }
  const initial = rows.filter((r) => !r.start.fits)
  const late = rows.filter((r) => !r.second.fits || !r.end.fits)
  console.log(
    'Resizes',
    rows.length,
    'initial failures',
    initial.length,
    'failures after two or four frames',
    late.length,
  )
  console.log('Smallest right gap in CSS pixels', Math.min(...rows.map((r) => r.start.right)))
  if (initial.length) console.log('First example', JSON.stringify(initial[0]))
  expect(late).toEqual([])
  if (process.env.HQ_REQUIRE_PARITY === '1') expect(initial).toEqual([])
})
