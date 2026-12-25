import { expect, jasper, test } from './support/fixture'

test('Offline counts down to the next try and reconnects by itself', async ({
  hq: { page, server },
}, info) => {
  await jasper(page)
  await expect
    .poll(() => page.evaluate(async () => (await window.hq.call('recentChats', undefined))?.selected))
    .toBe('jasper::')
  server.offline = true
  await page.reload()
  await expect(page.getByRole('button', { name: 'Offline · Reconnect' })).toBeEnabled()
  const next = page.locator('.offline-next')
  await expect(next).toContainText(/Trying Again in \d+ s/)
  // Read aloud without a number that would be wrong by then.
  await expect(next.locator('[aria-hidden]')).toHaveText(/^Trying Again in \d+ s$/)
  await expect(next.locator('.sr-only')).toHaveText('Trying again automatically')
  const left = async () => Number(/\d+/.exec(await next.innerText().catch(() => ''))?.[0])
  const first = await left()
  await page.screenshot({ path: info.outputPath('countdown.png'), scale: 'css' })
  await expect.poll(left).toBeLessThan(first)
  server.offline = false
  await expect(page.locator('.offline-bar')).toHaveCount(0, { timeout: 30000 })
  await expect(next).toHaveCount(0)
})
