import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, jasper, test } from './support/fixture'

test.use({ withAgent: true })
const picture =
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC'

test('Files shows small pictures of images and pages in the list and the gallery', async ({
  hq: { page, dir, server },
}, info) => {
  const home = join(dir, '.hermes/profiles/jasper')
  await writeFile(join(home, 'Oak sample.png'), Buffer.from(picture, 'base64'))
  await writeFile(join(home, 'Broken.png'), 'This is not a picture')
  await writeFile(
    join(home, 'Board.html'),
    '<style>h1{color:rgb(20,90,60)}</style><h1>Walnut board</h1><p>Six boards</p>',
  )
  await writeFile(join(home, 'Notes.md'), '# Notes')
  const message = server.threads.get('jasper-main')!.at(-1)!
  message.text = message.content = ['Oak sample.png', 'Broken.png', 'Board.html', 'Notes.md']
    .map((name) => 'MEDIA: ' + join(home, name))
    .join('\n')
  await jasper(page)
  await page.locator('.place-bar').getByRole('button', { name: 'Files' }).click()
  const files = page.locator('.workspace-files')
  const row = (name: RegExp) => files.getByRole('button', { name })
  const size = (img: HTMLImageElement) => img.naturalWidth
  await expect
    .poll(() =>
      row(/Oak sample\.png/)
        .locator('.file-thumb img')
        .evaluate(size),
    )
    .toBeGreaterThan(0)
  await expect(
    row(/Board\.html/)
      .frameLocator('.file-thumb iframe')
      .locator('h1'),
  ).toHaveText('Walnut board')
  // A page's text and links never join the row's own name or keyboard order.
  await expect(row(/Board\.html/).locator('iframe')).toHaveAttribute('tabindex', '-1')
  await expect(
    row(/Broken\.png/)
      .locator('svg')
      .first(),
  ).toBeVisible()
  await expect(row(/Broken\.png/).locator('.file-thumb img')).toHaveCount(0)
  await expect(row(/Notes\.md/).locator('.file-thumb')).toHaveCount(0)
  await info.attach('list', { body: await page.screenshot(), contentType: 'image/png' })

  await files.getByRole('button', { name: 'Show media gallery' }).click()
  const shelf = files.getByRole('group', { name: 'Media gallery' })
  await expect
    .poll(() =>
      shelf
        .getByRole('button', { name: /Oak sample/ })
        .locator('.file-thumb img')
        .evaluate(size),
    )
    .toBeGreaterThan(0)
  await expect(
    shelf.getByRole('button', { name: /Board/ }).frameLocator('.file-thumb iframe').locator('h1'),
  ).toHaveText('Walnut board')
  await info.attach('gallery', { body: await page.screenshot(), contentType: 'image/png' })
  await shelf.getByRole('button', { name: /Oak sample/ }).click()
  await expect(page.locator('.file-dialog')).toContainText('Oak sample')
})
