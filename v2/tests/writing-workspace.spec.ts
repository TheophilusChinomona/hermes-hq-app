import { expect, jasper, test } from './support/fixture'
import type { Page } from '@playwright/test'

async function search(page: Page, q: string) {
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  const box = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
  await box.fill(q)
  await box.press('Enter')
}
for (const theme of ['light', 'dark'] as const)
  test(
    'Saved prompts insert into a draft and never send in ' + theme,
    async ({ hq: { page, resize, server } }, info) => {
      await jasper(page)
      if (theme === 'light') await resize(520, 500)
      else await resize(1440, 900)
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' })
      const draft = page.locator('#composer')
      await draft.fill('Summarize this thread.')
      await page.getByRole('button', { name: 'Composer actions' }).click()
      await page.getByText('Prompt library', { exact: true }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByRole('button', { name: 'Use current draft' }).click()
      await expect(dialog.getByLabel('Prompt or slash command')).toHaveValue('Summarize this thread.')
      await dialog.getByLabel('Name', { exact: true }).fill('Summary')
      await page.keyboard.press('Escape')
      await dialog.getByRole('button', { name: 'Keep editing' }).click()
      await dialog.getByRole('button', { name: 'Save prompt' }).click()
      await dialog.getByRole('button', { name: 'Favorite Summary' }).click()
      await expect(dialog.getByRole('button', { name: 'Favorite Summary' })).toHaveAttribute(
        'aria-pressed',
        'true',
      )
      await page.screenshot({ path: info.outputPath('library-' + theme + '.png') })
      await page.keyboard.press('Escape')
      await draft.fill('In two sentences.')
      await search(page, 'Prompt library')
      await dialog.getByRole('searchbox').fill('summary')
      await dialog.getByRole('button', { name: 'Insert Summary' }).press('Enter')
      await expect(draft).toHaveValue('In two sentences.\n\nSummarize this thread.')
      await expect(draft).toBeFocused()
      expect(server.calls.filter((c) => c.method === 'prompt.submit')).toHaveLength(0)
      await search(page, 'Unconfirmed messages')
      await expect(dialog).toContainText('No messages awaiting review.')
      await page.keyboard.press('Escape')
      await expect(draft).toHaveValue('In two sentences.\n\nSummarize this thread.')
    },
  )
test.describe('Native destinations', () => {
  test.use({ withWorkspace: true })
  test('More, direct search and pinned actions retain the conversation', async ({
    hq: { page, resize },
  }, info) => {
    await jasper(page)
    await resize(520, 500)
    const draft = page.locator('#composer')
    await draft.fill('Keep this draft')
    const bar = page.locator('.place-bar')
    const more = bar.getByRole('button', { name: 'More' })
    await more.click()
    const menu = page.getByRole('group', { name: 'More destinations' })
    await menu.getByRole('button', { name: 'Pin Artifacts', exact: true }).click()
    await expect(menu.getByRole('button', { name: 'Unpin Artifacts' })).toBeVisible()
    await page.screenshot({ path: info.outputPath('native-menu.png') })
    await page.keyboard.press('Escape')
    await bar.getByRole('button', { name: 'Artifacts' }).click()
    await expect(draft).toHaveValue('Keep this draft')
    await search(page, 'remote SSH')
    await expect(page.getByRole('dialog',{name:'Connect with SSH'})).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(draft).toHaveValue('Keep this draft')
    await more.click()
    await menu.getByRole('button', { name: 'Reset pins' }).click()
    await expect(bar.getByRole('button', { name: 'Artifacts' })).toHaveCount(0)
  })
})
test.describe('Unconfirmed messages', () => {
  test.use({ withAgent: true })
  test('A failed send never replaces newer work or loses selected files when edited', async ({
    hq: { page, app, server, dir },
  }) => {
    const { writeFile } = await import('node:fs/promises')
    const file = dir + '/test.txt'
    await writeFile(file, 'Test copy')
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({ filePaths: [file], canceled: false })
    }, file)
    await jasper(page)
    const draft = page.locator('#composer')
    await page.getByRole('button', { name: 'Composer actions' }).click()
    await page.getByRole('menuitem', { name: 'Add files' }).click()
    await expect(page.locator('.attachment-tray')).toContainText('test.txt')
    server.failNext = true
    await draft.fill('Summarize the attached file.')
    await draft.press('Enter')
    const edit = page.locator('.delivery').getByText('Edit', { exact: true })
    await expect(edit).toBeVisible()
    await draft.fill('Keep this draft')
    await edit.click()
    await expect(draft).toHaveValue('Keep this draft')
    await search(page, 'Unconfirmed messages')
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText('Reattach test.txt')
    await dialog.getByText('Dismiss', { exact: true }).click()
    await dialog.getByText('Remove copy', { exact: true }).click()
    await expect(dialog).toContainText('No messages awaiting review')
    await page.keyboard.press('Escape')
    await draft.fill('')
    await edit.click()
    await expect(draft).toHaveValue('Summarize the attached file.')
    await expect(page.locator('.attachment-tray')).toContainText('test.txt')
    expect(server.calls.filter((c) => c.method === 'prompt.submit')).toHaveLength(1)
  })
  test('Recovery after a reload opens the original conversation without a second submit', async ({
    hq: { page, server, dir },
  }) => {
    const { readFile } = await import('node:fs/promises')
    await jasper(page)
    const draft = page.locator('#composer')
    server.failNext = true
    await draft.fill('Review this interrupted turn')
    await draft.press('Enter')
    await expect(page.locator('.delivery')).toContainText('try again')
    expect((await readFile(dir + '/unconfirmed.bin')).includes('Review this interrupted turn')).toBe(false)
    await page.reload()
    await expect(page.locator('.chat-title')).toContainText('Jasper')
    await page.getByTitle('Atlas', { exact: true }).click()
    await draft.fill('Atlas draft')
    await search(page, 'Unconfirmed messages')
    await page.getByRole('dialog').getByText('Review in chat').click()
    await expect(page.locator('.chat-title')).toContainText('Jasper')
    await expect(draft).toHaveValue('Review this interrupted turn')
    await page.getByTitle('Atlas', { exact: true }).click()
    await expect(draft).toHaveValue('Atlas draft')
    expect(server.calls.filter((c) => c.method === 'prompt.submit')).toHaveLength(1)
  })
})
