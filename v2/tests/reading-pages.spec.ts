import { writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, jasper, test } from './support/fixture'

test.use({ withAgent: true })
const picture =
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC'

test('a page handed over again folds the earlier card, and its title shows once it has been opened', async ({
  hq: { page, dir, server },
}, info) => {
  const path = join(dir, '.hermes/profiles/jasper', 'costs.html')
  await writeFile(path, '<title>Oak &amp; pine costs</title><h1>Costs</h1><p>Fictional</p>')
  const replies = server.threads
    .get('jasper-main')!
    .filter((row) => row.role === 'assistant')
    .slice(-2)
  for (const row of replies) row.text = row.content = 'A draft.\n\nMEDIA: ' + path
  await jasper(page)
  const cards = page.locator('.chat .generated-page')
  await expect(cards).toHaveCount(2)
  await expect(cards.first()).toContainText('Updated below')
  await expect(cards.last()).toContainText('Interactive page')
  await expect(page.getByRole('button', { name: 'Run in chat' })).toHaveCount(1)
  // Naming a page never reads it.
  await expect(cards.last().locator('strong')).toHaveText('costs.html')
  await page.getByRole('button', { name: 'Preview page in chat' }).click()
  await expect(page.locator('.inline-attachment-content iframe')).toBeVisible()
  await expect(cards.last().locator('strong')).toHaveText('Oak & pine costs')
  await expect(cards.last().locator('small')).toHaveText('Interactive page · costs.html')
  await expect(cards.first().locator('strong')).toHaveText('Oak & pine costs')
  await page.screenshot({ path: info.outputPath('pages.png') })
  await cards.first().getByRole('button').click()
  await expect(page.getByRole('dialog', { name: 'costs.html' })).toBeVisible()
})

test('code opens in colour, and a file that is gone moves to Unavailable until it is back', async ({
  hq: { page, dir, server },
}, info) => {
  const at = (name: string) => join(dir, '.hermes/profiles/jasper', name)
  await writeFile(at('main.go'), 'package main\n\nfunc main() { println("<oak>") }\n')
  await writeFile(at('oak.png'), Buffer.from(picture, 'base64'))
  await writeFile(at('notes.txt'), 'Fictional')
  const message = server.threads.get('jasper-main')!.at(-1)!
  message.text = message.content = ['main.go', 'oak.png', 'notes.txt', 'lost.png']
    .map((name) => 'MEDIA: ' + at(name))
    .join('\n')
  await jasper(page)
  await page.locator('.place-bar').getByRole('button', { name: 'Files' }).click()
  const files = page.locator('.workspace-files')
  const dialog = page.locator('.file-dialog')
  await files.getByRole('button', { name: /main\.go/ }).click()
  await expect(dialog.locator('.code-file .hljs-keyword').first()).toHaveText('package')
  await expect(dialog.locator('.code-file')).toContainText('println("<oak>")')
  await page.screenshot({ path: info.outputPath('code.png') })
  await page.keyboard.press('Escape')

  // A missing picture is found while its row draws. Another file is found when it won't open.
  const fold = files.getByRole('button', { name: /^Unavailable/ })
  await expect(fold).toHaveText('Unavailable (1)')
  await rm(at('notes.txt'))
  await files.getByRole('button', { name: /notes\.txt/ }).click()
  await expect(dialog.getByRole('alert')).toBeVisible()
  await expect(fold).toHaveText('Unavailable (2)')
  await page.keyboard.press('Escape')
  await expect(files.getByRole('button', { name: /notes\.txt/ })).toHaveCount(0)
  await fold.click()
  const lost = files.getByRole('button', { name: /notes\.txt/ })
  await expect(lost).toContainText('Preview unavailable')
  await page.screenshot({ path: info.outputPath('unavailable.png') })
  await lost.click({ button: 'right' })
  await expect(page.getByRole('menuitem')).toHaveText(['Open', 'Show in Chat', 'Copy Path', 'Remove'])
  await page.keyboard.press('Escape')
  await writeFile(at('notes.txt'), 'Back again')
  await lost.click()
  await expect(dialog).toContainText('Back again')
  await page.keyboard.press('Escape')
  await expect(fold).toHaveText('Unavailable (1)')
})

test('Bot Info shows what the Bot has made', async ({ hq: { page, dir, server, resize } }, info) => {
  await resize(1280, 860)
  const at = (name: string) => join(dir, '.hermes/profiles/jasper', name)
  await writeFile(at('costs.html'), '<title>Costs</title><h1 style="color:green">Costs</h1><p>Fictional</p>')
  await writeFile(at('oak.png'), Buffer.from(picture, 'base64'))
  await writeFile(at('notes.txt'), 'Fictional notes')
  const message = server.threads.get('jasper-main')!.at(-1)!
  message.text = message.content = ['costs.html', 'oak.png', 'notes.txt']
    .map((name) => 'MEDIA: ' + at(name))
    .join('\n')
  await jasper(page)
  const about = page.getByRole('main', { name: 'Bot Info' })
  const open = async () => {
    await page.locator('.bot-button[data-profile="jasper"]').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Bot Info', exact: true }).click()
    await about.getByRole('tab', { name: 'Artifacts' }).click()
  }
  await open()
  await about.getByRole('button', { name: 'All Artifacts 3' }).click()
  const files = page.locator('.workspace-files')
  await files
    .getByRole('button', { name: /oak\.png/ })
    .last()
    .click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Pin as Tile' }).click()
  await expect(page.locator('.toast')).toContainText('Pinned as a Tile')
  await page.getByRole('button', { name: 'Chat', exact: true }).click()
  await open()
  await expect(about.getByRole('button', { name: 'Page, costs.html' })).toBeVisible()
  await expect(
    about.locator('.section', { hasText: 'On Tiles' }).getByRole('button', { name: 'Image, Oak' }),
  ).toBeVisible()
  await expect(about.getByRole('button', { name: 'Image, oak.png' })).toHaveCount(0)
  await expect(about.getByRole('button', { name: /All Artifacts/ })).toContainText('3')
  await page.screenshot({ path: info.outputPath('bot-info.png') })
  await about.getByRole('button', { name: /notes\.txt/ }).click()
  await expect(page.locator('.file-dialog')).toContainText('Fictional notes')
})
