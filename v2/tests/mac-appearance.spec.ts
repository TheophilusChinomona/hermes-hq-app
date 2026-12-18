import { _electron as electron } from 'playwright'
import { join } from 'node:path'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { expect, test, jasper } from './support/fixture'
import { macFixture } from './support/mac-fixture'

test.skip(process.platform !== 'darwin', 'Mac Dock')
test('the Dock uses only built-in artwork, follows macOS, stays separate from the Bot and restores on launch', async ({
  hq: { app, page, dir, resize, server },
}, info) => {
  test.slow()
  page.setDefaultTimeout(9000)
  await jasper(page)
  await resize(520, 500)
  const face = page.locator('.chat-title .face')
  const before = await face.getAttribute('data-theme')
  await app.evaluate(({ app, nativeTheme }) => {
    const pictures: number[] = []
    Object.assign(globalThis, { pictures })
    app.dock!.setIcon = (icon) => {
      if (typeof icon === 'string' || icon.getSize().width !== 1024) throw Error('Wrong icon')
      pictures.push(icon.toPNG().length)
    }
    nativeTheme.themeSource = 'light'
  })
  const applied = () => app.evaluate(() => (globalThis as any).pictures as number[])
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await page.getByRole('button', { name: 'Settings', exact: true }).press('Enter')
  const panel = page.getByRole('dialog', { name: 'Settings', exact: true })
  await panel.getByRole('button', { name: 'Settings navigation' }).press('Enter')
  await panel.getByRole('button', { name: 'Appearance', exact: true }).press('Enter')
  const icons = panel.getByRole('group', { name: 'Dock icons' })
  await expect(icons.getByRole('button')).toHaveCount(20)
  expect(await icons.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
  await expect
    .poll(() =>
      icons
        .locator('img')
        .evaluateAll((images) =>
          images.every((i) => i instanceof HTMLImageElement && i.naturalWidth === 128),
        ),
    )
    .toBe(true)
  const ring = panel.getByRole('switch', { name: 'Working Ring' })
  await ring.press('Space')
  await panel.getByLabel('Thinking Bar', { exact: true }).selectOption('afterburner')
  const look = panel.getByLabel('Dock icon appearance')
  const halo = icons.getByRole('button', { name: 'Halo', exact: true })
  await halo.press('Enter')
  await expect(halo).toHaveAttribute('aria-pressed', 'true')
  const light = (await applied()).at(-1)
  await halo.scrollIntoViewIfNeeded()
  await page.screenshot({ path: info.outputPath('icons-light.png') })
  await app.evaluate(({ nativeTheme }) => {
    nativeTheme.themeSource = 'dark'
  })
  await expect.poll(async () => (await applied()).at(-1)).not.toBe(light)
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await look.selectOption('light')
  await expect.poll(async () => (await applied()).at(-1)).toBe(light)
  const final = icons.getByRole('button', { name: 'Silhouette' })
  await final.click()
  await expect(final).toHaveAttribute('aria-pressed', 'true')
  await final.scrollIntoViewIfNeeded()
  await page.screenshot({ path: info.outputPath('icons-dark.png') })
  const file = 'dock-icon.json'
  expect(JSON.parse(await readFile(join(dir, file), 'utf8'))).toEqual({ icon: 'Silhouette', look: 'light' })
  await page.keyboard.press('Escape')
  await expect.poll(() => face.getAttribute('data-theme')).toBe(before)
  await expect(page.locator('html')).toHaveAttribute('data-working-ring', 'on')
  server.send('jasper', 'jasper-main', 'message.start', {}, 'active')
  await expect(face).toHaveCSS('outline-style', 'solid')
  await expect(face).toHaveCSS('animation-name', 'none')
  const target = join(dir, 'reopen')
  await mkdir(target)
  await copyFile(join(dir, file), join(target, file))
  const fixture = await macFixture(target)
  const boot = join(fixture, 'electron', 'boot.cjs')
  await writeFile(
    boot,
    "const {app}=require('electron');app.dock.setIcon=icon=>{globalThis.applied=icon.toPNG().length};require('./main.cjs')",
  )
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    HQ_BOT_TEST_HOME: target,
    HQ_BOT_HERMES: join(dir, 'hermes'),
    HQ_BOT_NAME: 'Alex Morgan',
    HERMES_HOME: join(dir, '.hermes'),
    HERMES_HQ_PUSH_DATA_DIR: join(dir, '.hermes', 'plugin-data', 'hermes-hq-push'),
    HERMES_KANBAN_HOME: join(dir, '.hermes'),
  }
  delete env.ELECTRON_RUN_AS_NODE
  const next = await electron.launch({
    args: ['--use-mock-keychain', boot],
    env: env as Record<string, string>,
    timeout: 18000,
  })
  try {
    await next.firstWindow()
    expect(await next.evaluate(() => (globalThis as any).applied)).toBe((await applied()).at(-1))
  } finally {
    await next.close()
  }
})
