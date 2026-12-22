import { test, expect, jasper } from './support/fixture'

for (const compact of [false, true]) {
  test(`thread cards distinguish idle previews and stale busy claims at ${compact ? '520x500' : '1440x900'}`, async ({ hq: { page, server, resize } }) => {
    await page.clock.install()
    await jasper(page)
    await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: compact ? 'dark' : 'light' })
    const main = page.locator('.chat')
    const composer = main.locator('#composer')
    await composer.fill('Keep this draft.')
    await main.locator('.assistant .bubble').last().click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Reply in a thread' }).click()
    const reply = page.getByRole('textbox', { name: 'Reply in thread' })
    await reply.fill('hold the thread')
    await reply.press('Enter')
    const pane = page.getByRole('complementary', { name: 'Reply thread' })
    await expect(pane.getByRole('button', { name: 'Stop reply' })).toBeVisible()
    await pane.getByRole('button', { name: 'Close thread', exact: true }).click()
    const marker = main.getByRole('button', { name: 'Open reply thread', exact: true })
    await expect(marker).toContainText('Working…')
    const key = [...server.threads.keys()].find(id => id.includes('fork'))!
    expect(key).toBeTruthy()
    await page.clock.fastForward(30 * 60 * 1000 + 1000)
    await expect(marker).toContainText('Activity out of date')
    await expect(composer).toHaveValue('Keep this draft.')
    await resize(compact ? 520 : 1440, compact ? 500 : 900)
    await page.screenshot({ path: `test-results/thread-stale-${compact ? 'compact-dark' : 'wide-light'}.png`, animations: 'disabled' })
    // A cold history read can legitimately return no preview for a saved idle session.
    server.liveSessions.delete(key)
    server.active.delete(key)
    server.threads.set(key, [])
    await page.reload()
    await expect(marker).toBeVisible()
    await expect(marker).not.toContainText('Working…')
    await expect(marker).not.toContainText('thinking')
    await expect(marker).not.toContainText('Activity out of date')
    await page.screenshot({ path: `test-results/thread-idle-${compact ? 'compact-dark' : 'wide-light'}.png`, animations: 'disabled' })
  })
}
