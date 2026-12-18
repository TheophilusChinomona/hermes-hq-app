import { join } from 'node:path'
import { test, expect, jasper, Fixture } from './support/fixture'
import { base, installStudio } from './support/studio'
import { writeHQ, nativeID } from './support/native-history'

test('HQ migration matches a single account, preserves unsent work, stages a copied attachment, and undoes the local import', async ({
  hq: { page, app, dir },
}) => {
  test.setTimeout(190000)
  const studio = new Fixture()
  const folder = join(dir, 'Application Support')
  await writeHQ(folder)
  await writeHQ(folder, nativeID + '-other', 'Different sign-in')
  try {
    await installStudio(app, studio)
    await app.evaluate(({ dialog }, folder) => {
      ;(globalThis as typeof globalThis & { studioAttempts: number }).studioAttempts = 1
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] })
    }, folder)
    await jasper(page)
    await page.evaluate((address) => window.hq.call('gatewayAdd', { address, name: 'Studio' }), base)
    await expect.poll(() => app.windows().length).toBe(2)
    const remote = app.windows().find((w) => w !== page)!
    await jasper(remote)
    const composer = remote.locator('#composer')
    await composer.fill('Keep my existing draft')
    const before = studio.calls.filter((c) => c.method === 'prompt.submit').length
    const host = await app.browserWindow(remote)
    try {
      await host.evaluate((w) => w.setSize(520, 500))
    } finally {
      await host.dispose()
    }
    await remote.waitForFunction(() => innerWidth === 520 && innerHeight === 500)
    await remote.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
    const dialog = remote.getByRole('dialog', { name: 'Import from HQ' })
    const click = (name: string) => dialog.getByRole('button', { name, exact: true }).click()
    const open = async () => {
      await remote.getByRole('button', { name: 'Search', exact: true }).click()
      const search = remote.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
      await search.fill('Import from HQ')
      await search.press('Enter')
      const link = remote.getByRole('button', { name: 'Import from HQ', exact: true })
      await expect(link).toBeFocused()
      await link.press('Enter')
      await expect(dialog).toBeVisible()
      await expect(dialog.getByRole('progressbar')).toHaveCount(0)
      await expect(dialog.locator('.progress')).toHaveCount(0)
    }
    const prompts = () =>
      remote.evaluate(
        () =>
          JSON.parse(localStorage.getItem('hq.settings') || '{}').snippets?.map(
            (v: { title: string }) => v.title,
          ) ?? [],
      )
    await open()
    await click('Choose HQ folder')
    await expect(dialog).toContainText('2 drafts')
    await expect(dialog).toContainText('1 parked message')
    await expect(dialog).not.toContainText('Different sign-in')
    await dialog.getByRole('switch', { name: 'Saved prompts and word corrections' }).click()
    await dialog.screenshot({ path: 'test-results/import-review-dark.png', scale: 'css' })
    await click('Import a copy')
    await expect(dialog).toContainText('Imported a local copy')
    expect(await prompts()).toContain('Summarize')
    await click('Choose HQ folder')
    await expect(dialog).toContainText('already imported')
    await remote.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
    await dialog.getByRole('button', { name: /Review team.*Group/ }).click()
    await expect(dialog).toContainText('Reviewed by Jasper')
    await click('Back to list')
    await dialog.getByRole('button', { name: /Studio notes.*Chat/ }).click()
    await expect(dialog).toContainText('The draft is ready.')
    await expect(dialog).not.toContainText('private')
    await dialog.screenshot({ path: 'test-results/import-chat-light.png', scale: 'css' })
    await click('Back to list')
    const item = dialog
      .getByRole('button', { name: /Studio notes.*Draft/ })
      .filter({ hasText: '1 file' })
      .first()
    await item.click()
    await expect(dialog).toContainText('A saved idea')
    await click('Restore draft')
    await expect(composer).toHaveValue('Keep my existing draft')
    await composer.fill('')
    await open()
    await item.click()
    await click('Restore draft')
    await expect(composer).toHaveValue('A saved idea')
    await expect(remote.getByText('todo.txt', { exact: true }).first()).toBeVisible()
    await open()
    await click('Undo last import')
    await click('Undo import')
    await expect(dialog).toContainText('Removed the imported copy')
    expect(await prompts()).not.toContain('Summarize')
    await remote.keyboard.press('Escape')
    await remote.keyboard.press('Escape')
    await expect(composer).toHaveValue('A saved idea')
    expect(studio.calls.filter((c) => c.method === 'prompt.submit')).toHaveLength(before)
    await expect(page.locator('#composer')).toHaveValue('')
  } finally {
    for (const socket of studio.gateway.clients) socket.terminate()
    studio.gateway.close()
  }
})
