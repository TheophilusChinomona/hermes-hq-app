import { expect, jasper, test } from './support/fixture'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

// Durable attachment grants require a real, scoped profile directory.
test.use({ withAgent: true })

test('Largest attachment controls picking, pasting and sending without discarding the saved draft', async ({
  hq: { app, page, resize, server, dir },
}, info) => {
  await jasper(page)
  await resize(520, 500)
  const draft = page.locator('#composer')
  await draft.fill('Hold for the studio')
  const tray = page.locator('.attachment-tray .file-chip')
  const toast = page.locator('.toast')
  const settings = async () => {
    await page.getByRole('button', { name: 'Search', exact: true }).click()
    const input = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
    await input.fill('attachment limit')
    await input.press('Enter')
    const largest = page.getByLabel('Largest attachment', { exact: true })
    await expect(largest).toBeFocused()
    return largest
  }
  const choose = async (name: string, size: number) => {
    const file = join(dir, name)
    await writeFile(file, Buffer.alloc(size))
    await app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] })
    }, file)
    await page.getByRole('button', { name: 'Composer actions' }).click()
    await page.getByRole('menuitem', { name: 'Add files' }).click()
  }
  const paste = async (size: number) =>
    draft.evaluate((el, size) => {
      const data = new DataTransfer()
      data.items.add(new File([new Uint8Array(size)], 'pasted.txt', { type: 'text/plain' }))
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
    }, size)
  const mb = 1024 * 1024
  await choose('saved.txt', mb + 1)
  await expect(tray).toHaveCount(1)
  await expect
    .poll(() =>
      page.evaluate(async () =>
        (await window.hq.call('draftIndex', undefined)).flatMap((r) => r.labels.map((f) => f.name)),
      ),
    )
    .toEqual(['saved.txt'])
  const largest = await settings()
  await expect(largest).toHaveValue('100')
  // Focus comes from the search result. Type-ahead selects the first 1 MB option on macOS.
  await largest.press('1')
  await expect(largest).toHaveValue('1')
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await expect(largest).toBeInViewport()
    const panel = page.getByRole('dialog', { name: 'Settings', exact: true })
    expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    await page.screenshot({ path: info.outputPath('limit-' + colorScheme + '.png'), scale: 'css' })
  }
  await page.keyboard.press('Escape')
  await page.reload()
  await expect(tray).toHaveCount(1)
  await draft.press('Enter')
  await expect(toast).toContainText('1 MB limit')
  await expect(draft).toHaveValue('Hold for the studio')
  await expect(tray).toContainText('saved.txt')
  await toast.click()
  await page.getByRole('button', { name: 'Remove saved.txt' }).click()
  await choose('too-large.txt', mb + 1)
  await expect(toast).toContainText('1 MB limit')
  await toast.click()
  await paste(mb + 1)
  await expect(toast).toContainText('1 MB limit')
  await expect(tray).toHaveCount(0)
  await toast.click()
  await choose('allowed.txt', mb - 1)
  await expect(tray).toHaveCount(1)
  await paste(mb)
  await expect(tray).toHaveCount(2)
  await expect(draft).toHaveValue('Hold for the studio')
  expect(server.calls.filter((c) => ['prompt.submit', 'file.attach'].includes(c.method))).toHaveLength(0)
})
