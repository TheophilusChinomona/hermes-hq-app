import { test, expect, jasper } from './support/fixture'

test('reply threads have an independent draft, history, model context, and title', async ({
  hq: { page, server, resize },
}) => {
  await jasper(page)
  const capture = async (name: string) => {
    // Use device metrics only for the two documentation images. Returning
    // to native size keeps the drawer check below a real window resize.
    const session = await page.context().newCDPSession(page)
    try {
      await session.send('Emulation.setDeviceMetricsOverride', {
        width: 1480,
        height: 1080,
        deviceScaleFactor: 1,
        mobile: false,
      })
      await page.waitForFunction(() => innerWidth === 1480 && innerHeight === 1080)
      await page.mouse.move(5, 500)
      await page.evaluate(() => document.fonts.ready.then(() => true))
      await page.screenshot({ path: 'test-results/' + name + '.png', scale: 'css' })
    } finally {
      await session.send('Emulation.clearDeviceMetricsOverride')
      await session.detach()
    }
  }
  await capture('desktop')
  const main = page.locator('.chat')
  const parent = main.locator('#composer')
  await parent.fill('Finish this later')
  const launch = async () => {
    await main.locator('.assistant .bubble').last().click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Reply in a thread' }).click()
  }
  await launch()
  const reply = page.getByRole('textbox', { name: 'Reply in thread' })
  const question = 'Which lighting should we use?'
  const response =
    'Try daylight by the north window first. Then use the warm desk lamp to check how the brass will look in the evening.'
  await reply.fill(question)
  await page.keyboard.press('Escape')
  await expect(parent).toHaveValue('Finish this later')
  expect(server.calls.filter((c) => c.method === 'session.mutate')).toHaveLength(0)
  await launch()
  await expect(reply).toHaveValue(question)
  await reply.press('Enter')
  const pane = page.getByRole('complementary', { name: 'Reply thread' })
  await expect(pane.locator('.assistant .bubble')).toHaveText(response)
  const mutation = server.calls.find((c) => c.method === 'session.mutate')
  expect(mutation?.params).toMatchObject({
    operation: 'branch',
    expected_generation: 1,
    expected_revision: 1,
    session_id: 'jasper-main',
    payload: { through_message_id: 13 },
  })
  expect(server.calls.find((c) => c.method === 'prompt.submit')?.params.session_id).toContain('jasper-fork-')
  await expect(main).not.toContainText(question)
  await expect(parent).toHaveValue('Finish this later')
  await capture('thread')
  await reply.fill('hold the thread')
  await reply.press('Enter')
  await expect(pane.getByRole('button', { name: 'Stop reply' })).toBeVisible()
  await parent.press('Enter')
  await expect(main.locator('.assistant .bubble').last()).toHaveText('Received Finish this later')
  await pane.getByRole('button', { name: 'Stop reply' }).click()
  await expect(pane).toContainText('Stopped')
  expect(server.calls.find((x) => x.method === 'session.interrupt')?.params.session_id).toContain(
    'jasper-fork-',
  )
  await page.reload()
  await main.getByRole('button', { name: 'Open reply thread', exact: true }).click()
  await expect(pane.locator('.assistant .bubble').first()).toHaveText(response)
  await resize(540, 650)
  await expect(reply).toBeVisible()
  await pane.getByRole('button', { name: 'Open as chat' }).click()
  await expect(page.locator('.reply-pane')).toHaveCount(0)
  await main.getByRole('button', { name: 'Chat actions' }).click()
  await page.getByRole('menuitem', { name: 'Rename chat' }).click()
  await page.getByRole('textbox', { name: 'Chat title' }).fill('Studio follow-ups')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(main.locator('.chat-title .chat-name')).toHaveText('Studio follow-ups')
  expect(
    server.calls.filter((c) => c.method === 'session.mutate' && c.params.operation === 'branch'),
  ).toHaveLength(1)
})
