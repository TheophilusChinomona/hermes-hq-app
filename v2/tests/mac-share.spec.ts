import { randomUUID } from 'node:crypto'
import { rename } from 'node:fs/promises'
import { join } from 'node:path'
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
  const search = review.getByRole('searchbox', { name: 'Search chats and Bots' })
  const place = (name: string) => review.getByRole('button', { name })
  const accept = review.getByRole('button', { name: 'Open draft' })
  await expect(accept).toBeDisabled()
  await place('Bot Chat Jasper').click()
  await expect(place('Bot Chat Jasper')).toHaveAttribute('aria-current', 'true')
  await expect(review).toContainText('unsent draft')
  await expect(accept).toBeDisabled()
  // Escape clears a search first, and only then closes the review.
  await search.fill('atl')
  await expect(place('Bot Chat Jasper')).toHaveCount(0)
  await search.press('Escape')
  await expect(search).toHaveValue('')
  await expect(place('Bot Chat Jasper')).toBeVisible()
  await search.press('Escape')
  await expect(review).toHaveCount(0)
  await expect(prompt).toHaveValue('Do not overwrite.')
  await open()
  await search.fill('jasper new')
  await search.press('Enter')
  await expect(place('New Chat Jasper')).toHaveAttribute('aria-current', 'true')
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
  // Every Bot's chats are in one list, so a chat is found by its own title.
  await review.getByRole('searchbox', { name: 'Search chats and Bots' }).fill('paper')
  await review.getByRole('button', { name: 'Paper proof Jasper' }).click()
  await expect(review).toContainText('Send to Jasper')
  const sends = () => server.calls.filter(call => call.method === 'prompt.submit')
  expect(sends()).toHaveLength(0)
  await review.getByRole('button', { name: 'Send', exact: true }).press('Enter')
  await expect(review).toBeHidden()
  expect(sends()).toHaveLength(1)
  expect(sends()[0]).toMatchObject({ profile: 'jasper', params: { session_id: 'jasper-proof', text: 'Only this message' } })
  await expect(prompt).toHaveValue('Keep the main draft.')
})

test('a share lists pinned chats first, and shows its links and files', async ({ hq: { page, app, dir, server } }, info) => {
  await jasper(page)
  for (const [id, title] of [['jasper-proof', 'Paper proof'], ['jasper-linen', 'Linen order']]) {
    server.threads.set(id, [])
    server.titles.set(id, title)
  }
  await page.evaluate(() => localStorage.setItem('hq.session-index.jasper', JSON.stringify({
    'jasper-linen': { title: 'Linen order', count: 1, time: null, pinned: true },
    'jasper-proof': { title: 'Paper proof', count: 1, time: null, archived: true },
  })))
  // A window that has only just opened still finds the chats.
  await page.reload()
  await jasper(page)
  await app.evaluate(({ app }, path) => app.emit('open-file', { preventDefault() {} } as Electron.Event, path), await shareFile(dir))
  const review = page.getByRole('dialog', { name: 'Share with a Bot' })
  const pinned = review.locator('.section').filter({ has: page.getByText('Pinned', { exact: true }) })
  await expect(pinned.getByRole('button', { name: 'Linen order Jasper' })).toBeVisible()
  await expect(review.getByRole('button', { name: 'Paper proof Jasper' })).toHaveCount(0)
  await expect(review.getByText('studio.example.test', { exact: true })).toBeVisible()
  await expect(review.getByText('Proof.txt')).toBeVisible()
  await expect(review.getByText('Sent without location or camera details')).toHaveCount(0)
  await review.getByRole('searchbox').fill('nothing here')
  await expect(review.getByText('No matching chats. Try another title or Bot name.')).toBeVisible()
  await review.getByRole('searchbox').fill('')
  await page.screenshot({ path: info.outputPath('review.png') })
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

test.describe('the share sheet', () => {
  test.use({ withMacServices: true })
  test('the share sheet sends in the background to a Bot Chat, a new chat and a recent chat', async ({ hq: { page, app, dir, server } }) => {
    await jasper(page)
    const prompt = page.locator('#composer')
    await prompt.fill('Keep the main draft.')
    server.threads.set('jasper-proof', [])
    server.titles.set('jasper-proof', 'Paper proof')
    const open = (path: string) => app.evaluate(({ app }, value) => app.emit('open-file', { preventDefault() {} } as Electron.Event, value), path)
    type Attempt = { action: string; ticket?: string; step?: string; choices?: { id: string; label: string }[] }
    const attempts = () => app.evaluate(() => (globalThis as unknown as { macAttempts: Attempt[] }).macAttempts)
    const choices = async () => {
      const count = (await attempts()).filter((entry) => entry.choices).length
      await open(join(dir, 'HQBot-Picker-' + randomUUID() + '.hqshare'))
      await expect.poll(async () => (await attempts()).filter((entry) => entry.choices).length).toBe(count + 1)
      return (await attempts()).filter((entry) => entry.choices).at(-1)!.choices!.filter((row) => row.label.includes('@jasper'))
    }
    const share = async (choice: string, message: string) => {
      const path = await shareFile(dir, '', [{ name: 'Proof.txt', data: 'A4 paper' }],
        { format: 'HQBotShare1', message, files: [{ name: 'Proof.txt', bytes: 8 }], choice })
      const next = path.replace('HQBot-', 'HQBot-Send-')
      await rename(path, next)
      await open(next)
      const ticket = /Send-(.+)\.hqshare$/.exec(next)![1]
      return async () => (await attempts()).filter((entry) => entry.ticket === ticket).map((entry) => entry.step)
    }
    const sends = () => server.calls.filter((call) => call.method === 'prompt.submit')
    const rows = await choices()
    for (const [index, place] of ['Bot Chat', 'New Chat', 'Paper proof'].entries()) {
      const steps = await share(rows.find((row) => row.label.includes(place))!.id, 'Shared to ' + place)
      await expect.poll(steps).toEqual(['sending', 'sent'])
      expect(sends()).toHaveLength(index + 1)
      expect(sends()[index]).toMatchObject({ profile: 'jasper' })
      expect(String(sends()[index].params.text)).toContain('Shared to ' + place)
      await expect(page.locator('dialog[open]')).toHaveCount(0)
      await expect(prompt).toHaveValue('Keep the main draft.')
    }
    expect(sends()[0].params.session_id).toBe('jasper-main')
    expect(sends()[2].params.session_id).toBe('jasper-proof')
    expect(['jasper-main', 'jasper-proof']).not.toContain(sends()[1].params.session_id)
    // The Bot Chat now has a turn of its own. The sheet keeps the share for Try again.
    server.active.set('jasper-main', 'share-turn')
    server.send('jasper', 'jasper-main', 'message.start', {}, 'share-turn')
    await expect(page.getByRole('button', { name: 'Stop reply' })).toBeVisible()
    const busy = await share((await choices()).find((row) => row.label.includes('Bot Chat'))!.id, 'Too soon')
    await expect.poll(busy).toEqual(['busy'])
    const unknown = await share(randomUUID(), 'Forged')
    await expect.poll(unknown).toEqual(['expired'])
    expect(sends()).toHaveLength(3)
  })
})
