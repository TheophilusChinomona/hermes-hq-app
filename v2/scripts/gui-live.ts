import { _electron as electron } from 'playwright'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const dir = await mkdtemp(join(tmpdir(), 'hq-live-'))
const env = { ...process.env, HQ_BOT_TEST_HOME: dir }
delete (env as NodeJS.ProcessEnv).ELECTRON_RUN_AS_NODE
const executablePath = process.argv[2] ? join(process.argv[2], 'Contents/MacOS/HQ Bot') : undefined
const app = await electron.launch({
  args: executablePath ? ['--user-data-dir=' + dir] : [process.cwd()],
  executablePath,
  env,
  timeout: 30000,
})
try {
  const page = await app.firstWindow()
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (e) => {
    if (e.type() === 'error') errors.push(e.text().slice(0, 145))
  })
  await page.locator('.sidebar,.welcome[data-state="offline"]').first().waitFor({ timeout: 85000 })
  if (await page.locator('.welcome').count())
    throw new Error((await page.locator('.welcome h1').textContent()) || 'Offline')
  await page.locator('.bubble,.intro,.empty-state h2').first().waitFor({ timeout: 48000 })
  const summary = await page.evaluate(() => ({
    bots: document.querySelectorAll('.bot-entry').length,
    active: document.querySelectorAll('.bot-entry.selected').length,
    messages: document.querySelectorAll('.bubble').length,
    unavailable: !!document.querySelector('.empty-state h2'),
    ready: !!document.querySelector('.compose-bar textarea:not(:disabled)'),
    readOnly: !!document.querySelector('.compose-bar textarea[readonly]'),
    dimensions: [...document.querySelectorAll('.shell,.sidebar,.chat,.inspector,.composer')].map((n) => [
      n.className,
      n.clientWidth,
      n.clientHeight,
    ]),
    overscroll: document.body.scrollWidth - innerWidth,
  }))
  console.log('Live Electron window', summary)
  assert(
    summary.bots > 0 && summary.active === 1 && summary.ready && !summary.unavailable && !summary.readOnly,
  )
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const panel = page.getByRole('dialog', { name: 'Settings', exact: true })
  const navigation = panel.getByRole('navigation', { name: 'Settings', exact: true })
  await navigation.getByRole('button', { name: 'Advanced settings', exact: true }).click()
  await panel.locator('.config-directory').waitFor({ timeout: 56000 })
  const total = Number((await panel.locator('.scope-summary small').textContent())?.split(' ')[0])
  assert(total > 900)
  await panel.getByRole('searchbox', { name: 'Search all Hermes settings' }).fill('reasoning effort')
  await panel.locator('[data-key="agent.reasoning_effort"]').waitFor()
  await navigation.getByRole('button', { name: 'System & setup', exact: true }).click()
  await panel.getByRole('button', { name: 'Hermes Console', exact: true }).click()
  await panel.getByRole('searchbox', { name: 'Search commands' }).fill('version')
  await panel.locator('.console-list button').first().waitFor()
  console.log('Hermes Agent search working across', total, 'settings and the native console catalog.')
  await page.keyboard.press('Escape')
  assert.equal(await panel.getByRole('searchbox', { name: 'Search commands' }).inputValue(), '')
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: /Account menu/ }).click()
  await page.getByRole('menuitem', { name: 'Connect apps', exact: true }).click()
  await page.locator('.app-cell .connect-btn,.app-cell .connected').first().waitFor({ timeout: 28000 })
  console.log('Connector and skill entries:', await page.locator('.app-cell').count())
  await page.keyboard.press('Escape')
  await page.locator('.side-top').getByRole('button', { name: 'New Bot', exact: true }).click()
  await page.locator('.bot-editor').waitFor()
  assert.equal(await page.locator('.shape-grid button').count(), 13)
  await page.keyboard.press('Escape')
  console.log('Renderer errors:', errors)
  assert.equal(errors.length, 0)
  console.log('Read-only desktop smoke test passed.')
} finally {
  await app.close()
  await rm(dir, { force: true, recursive: true, maxRetries: 8 })
}
