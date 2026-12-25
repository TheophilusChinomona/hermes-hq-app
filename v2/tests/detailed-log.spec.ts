import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, jasper, test } from './support/fixture'

test('Detailed Logging follows a send without a word of what was said', async ({ hq: { page, app } }) => {
  await jasper(page)
  const words = 'Bring the marmalade recipe to otto'
  await page.locator('#composer').fill(words)
  await page.locator('#composer').press('Enter')
  await expect(page.locator('.chat')).toContainText(words)
  const root = await app.evaluate(({ app }) => app.getPath('userData'))
  const log = () => readFile(join(root, 'logs/app.log'), 'utf8')
  // Detailed lines are written together a few seconds later.
  await expect.poll(log, { timeout: 15000 }).toMatch(/\[call\] send ok in \d+ ms/)
  const text = await log()
  expect(text).toMatch(/\[stream\] [\w.:-]+ #[0-9a-f]{6}/)
  expect(text).toMatch(/\[rpc\] [\w.]+ (ok|failed) in \d+ ms/)
  expect(text).not.toContain('marmalade')
  expect(text).not.toContain('jasper-main')
})
