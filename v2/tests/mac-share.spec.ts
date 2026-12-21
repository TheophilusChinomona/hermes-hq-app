import { test, expect, jasper } from './support/fixture'
import { shareFile } from './support/share'
import { AxeBuilder } from '@axe-core/playwright'

test.skip(process.platform !== 'darwin', 'Requires Mac document handoff')
test('Mac shares preserve existing drafts, review the destination and stage only the chosen files', async ({
  hq: { page, app, dir, resize, server },
}, info) => {
  page.setDefaultTimeout(6500)
  await jasper(page)
  const prompt = page.getByRole('textbox', { name: 'Prompt', exact: true })
  await prompt.fill('Do not overwrite.')
  await resize(520, 500)
  const review = page.getByRole('dialog', { name: 'Share with a Bot' })
  const open = async () => {
    await app.evaluate(
      ({ app }, path) => app.emit('open-file', { preventDefault() {} } as Electron.Event, path),
      await shareFile(dir),
    )
    await expect(review).toBeVisible()
  }
  await open()
  const choose = review.getByRole('combobox', { name: 'Share with' })
  const accept = review.getByRole('button', { name: 'Open draft' })
  await expect(accept).toBeDisabled()
  await choose.selectOption('jasper')
  await expect(review).toContainText('unsent draft')
  await expect(accept).toBeDisabled()
  await choose.press('Escape')
  await expect(review).toHaveCount(0)
  await expect(prompt).toHaveValue('Do not overwrite.')
  await open()
  await choose.selectOption('jasper')
  await review.getByLabel('Destination', { exact: true }).selectOption('new')
  await expect(accept).toBeEnabled()
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
    await page.screenshot({ path: info.outputPath(colorScheme + '.png'), scale: 'css' })
    await expect(accept).toBeInViewport({ ratio: 1 })
    expect(await review.locator('.dialog-body').evaluate((el) => el.scrollWidth - el.clientWidth)).toEqual(0)
  }
  const a11y = await new AxeBuilder({ page }).include('.incoming-share').setLegacyMode().analyze()
  expect(a11y.violations.filter((v) => ['serious', 'critical'].includes(v.impact || ''))).toEqual([])
  await review.getByRole('textbox', { name: 'Message', exact: true }).fill('Review these proofs.')
  await review.getByRole('button', { name: 'Remove Notes.txt' }).press('Enter')
  await accept.press('Enter')
  await expect(review).toHaveCount(0)
  await expect(prompt).toHaveValue('Review these proofs.')
  await expect(page.getByRole('button', { name: 'Remove Proof.txt' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Remove Notes.txt' })).toHaveCount(0)
  await resize(1200, 830)
  await jasper(page)
  await expect(prompt).toHaveValue('Do not overwrite.')
  expect(server.calls.filter((c) => c.method === 'prompt.submit' || c.method === 'file.attach')).toHaveLength(
    0,
  )
})

test('reviewing a recent share preserves the active draft and requires an explicit Send', async ({
  hq: { page, app, dir, server },
}) => {
  await jasper(page)
  const prompt = page.locator('#composer')
  await prompt.fill('Keep the main draft.')
  server.threads.set('jasper-proof', [])
  server.titles.set('jasper-proof', 'Paper proof')
  await app.evaluate(
    ({ app }, path) => app.emit('open-file', { preventDefault() {} } as Electron.Event, path),
    await shareFile(dir, 'Only this message', []),
  )
  const review = page.getByRole('dialog', { name: 'Share with a Bot' })
  await review.getByLabel('Share with', { exact: true }).selectOption('jasper')
  await review.getByLabel('Destination', { exact: true }).selectOption('recent:jasper-proof')
  const sends = () => server.calls.filter(call => call.method === 'prompt.submit')
  expect(sends()).toHaveLength(0)
  await review.getByRole('button', { name: 'Send', exact: true }).press('Enter')
  await expect(review).toBeHidden()
  expect(sends()).toHaveLength(1)
  expect(sends()[0]).toMatchObject({ profile: 'jasper', params: { session_id: 'jasper-proof', text: 'Only this message' } })
  await expect(prompt).toHaveValue('Keep the main draft.')
})

test('connect links prefill one review without replacing current input or submitting', async ({
  hq: { page, app },
}) => {
  await jasper(page)
  const prompt = page.locator('#composer')
  await prompt.fill('Keep this draft.')
  const open = (url: string) => app.evaluate(({ app }, value) =>
    app.emit('open-url', { preventDefault() {} } as Electron.Event, 'hermes://connect?url=' + encodeURIComponent(value)), url)
  const address = page.getByLabel('Gateway address')
  await open('https://studio.example.test')
  await expect(address).toHaveValue('https://studio.example.test')
  await address.fill('https://edited.example.test')
  await open('https://other.example.test')
  await expect(address).toHaveValue('https://edited.example.test')
  await page.keyboard.press('Escape')
  await expect(address).toBeHidden()
  await expect(prompt).toHaveValue('Keep this draft.')
})
