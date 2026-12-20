import { expect, jasper, test } from './support/fixture'

test('a reply opens the exact referenced chat outside Recents and keeps the source draft', async ({
  hq: { server, page, resize },
}) => {
  const id = 'local-' + 'a1b2'.repeat(16)
  const token = '@session:atlas/' + id
  const text = '**Next** ' + token + '. Also [review](@session:atlas/' + id + ') or @session:missing/example.'
  Object.assign(server.threads.get('jasper-main')!.at(-1)!, { text, content: text })
  server.threads.set(id, [{ role: 'assistant', text: 'The second sketch is ready.', row_id: 1 }])
  server.titles.set(id, 'New sketches')
  await jasper(page)
  await page.locator('#composer').fill('Keep the first sketch too')
  const link = page.getByRole('link', { name: 'Open chat · @atlas' })
  await expect(link).toHaveAttribute('title', token)
  await expect(page.getByRole('link', { name: 'review' })).toHaveAttribute('href', '#session/atlas/' + id)
  await page.getByRole('link', { name: 'Open chat · @missing' }).click()
  await expect(page.getByText('This Bot isn’t available on this gateway.')).toBeVisible()
  await link.press('Enter')
  await expect(page.locator('.message').getByText('The second sketch is ready.')).toBeVisible()
  expect(
    server.calls.some(
      (c) => c.profile === 'atlas' && c.method === 'session.resume' && c.params.session_id === id,
    ),
  ).toBe(true)
  await expect(page.locator('#composer')).toHaveValue('')
  await jasper(page)
  await expect(page.locator('#composer')).toHaveValue('Keep the first sketch too')
  await resize(520, 500)
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await link.click()
  await expect(page.locator('.chat-name')).toHaveText('New sketches')
  expect(server.calls.some((c) => ['session.create', 'prompt.submit'].includes(c.method))).toBe(false)
})
