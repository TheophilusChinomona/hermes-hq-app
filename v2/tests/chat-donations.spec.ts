import { test, expect, jasper } from './support/fixture'

test.skip(process.platform !== 'darwin', 'Requires Mac')
test.use({ withMacServices: true })

test('a chat that alerts is learned by macOS, and its suggestion opens that chat', async ({
  hq: { app, page, server },
}) => {
  await jasper(page)
  server.threads.set('jasper-proof', [])
  server.titles.set('jasper-proof', 'Paper proof')
  await page.evaluate(() =>
    window.hq.call('notify', {
      profile: 'jasper',
      sid: 'jasper-proof',
      chat: 'jasper-proof',
      place: 'Paper proof',
      title: 'Jasper',
      detail: 'The linen arrived',
      category: 'replies',
      eventId: 'one',
    }),
  )
  const donated = () =>
    app.evaluate(() =>
      (globalThis as unknown as { macAttempts: Record<string, string>[] }).macAttempts.filter(
        (entry) => entry.action === 'donate',
      ),
    )
  await expect.poll(async () => (await donated()).length).toBe(1)
  const [chat] = await donated()
  expect(chat).toMatchObject({ sender: 'Jasper', handle: 'jasper', chat: 'Paper proof' })
  expect(JSON.stringify(chat)).not.toContain('linen')
  const choose = (id: string) =>
    app.evaluate(
      (_, value) =>
        (globalThis as unknown as { chooseSuggestion: (id: string) => void }).chooseSuggestion(value),
      id,
    )
  await choose('someone-else')
  await expect(page.locator('.chat-title')).toContainText('Jasper')
  await choose(chat.conversation)
  await expect(page.getByText('Paper proof').first()).toBeVisible()
  await expect
    .poll(() => server.calls.some((call) => JSON.stringify(call.params).includes('jasper-proof')))
    .toBe(true)
  expect(server.calls.filter((call) => call.method === 'prompt.submit')).toHaveLength(0)
})
