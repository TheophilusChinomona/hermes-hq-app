import { git } from './support/platform'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, jasper, test, type Fixture } from './support/fixture'

test.use({ withAgent: true })
const reply = (server: Fixture, text: string) => {
  const message = server.threads.get('jasper-main')!.at(-1)!
  message.text = message.content = text
}
const picture =
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC'

test('a link and a path have their own menu, and a picture can be copied', async ({
  hq: { app, page, server, dir },
}) => {
  type Seen = typeof globalThis & { opened: string[]; shared: { texts?: string[]; filePaths?: string[] }[] }
  await app.evaluate(({ shell, ShareMenu }) => {
    const seen = globalThis as Seen
    seen.opened = []
    seen.shared = []
    shell.openExternal = async (url) => void seen.opened.push(url)
    const popup = ShareMenu?.prototype
    if (popup)
      popup.popup = function () {
        seen.shared.push({})
      }
  })
  const notes = join(dir, 'Site notes.txt')
  const photo = join(dir, '.hermes/profiles/jasper', 'oak.png')
  await writeFile(notes, 'Fictional notes')
  await writeFile(photo, Buffer.from(picture, 'base64'))
  reply(
    server,
    `Read [the guide](https://example.com/guide) and [notes](${encodeURI(notes)}).\n\nMEDIA: ${photo}`,
  )
  await jasper(page)
  const bubble = page.locator('.chat .assistant .bubble').last()
  const item = (name: string) => page.getByRole('menuitem', { name })
  const clipboard = () => app.evaluate(({ clipboard }) => clipboard.readText())

  await bubble.getByRole('link', { name: 'the guide' }).click({ button: 'right' })
  await expect(item('Open Link')).toContainText('https://example.com/guide')
  await expect(item('Open in HQ Browser')).toBeVisible()
  await expect(item('Reply')).toHaveCount(0)
  await item('Copy Link').click()
  await expect.poll(clipboard).toBe('https://example.com/guide')
  await bubble.getByRole('link', { name: 'the guide' }).click({ button: 'right' })
  await item('Open in Your Browser').click()
  await expect
    .poll(() => app.evaluate(() => (globalThis as Seen).opened))
    .toEqual(['https://example.com/guide'])

  // The keyboard reaches the same menu.
  await bubble.getByRole('link', { name: 'notes' }).press('Shift+F10')
  await item('Copy Path').click()
  await expect.poll(clipboard).toBe(notes)
  if (process.platform === 'darwin') {
    await bubble.getByRole('link', { name: 'notes' }).click({ button: 'right' })
    await item('Share…').click()
    await expect.poll(() => app.evaluate(() => (globalThis as Seen).shared.length)).toBe(1)
  }
  await bubble.getByRole('link', { name: 'notes' }).click({ button: 'right' })
  await item('Pin to Tiles').click()
  const board = () => server.profiles.find((p) => p.name === 'default')!.ui_meta['hermes-hq-sync.pins']?.data
  await expect.poll(() => board()?.pins[0]?.value).toBe(notes)
  await bubble.getByRole('link', { name: 'notes' }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Open' }).click()
  await expect(page.locator('.file-dialog')).toContainText('Fictional notes')
  await page.keyboard.press('Escape')

  // Anywhere else in the bubble keeps the message menu.
  await bubble
    .getByText('Read', { exact: false })
    .first()
    .click({ button: 'right', position: { x: 4, y: 6 } })
  await expect(page.getByRole('menuitem', { name: 'Reply', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')

  const size = () =>
    app.evaluate(async ({ clipboard, nativeImage }) => {
      const item = (await clipboard.read()).find((entry) => entry.types.includes('image/png'))
      if (!item) return
      const bytes = await ((await item.getType('image/png')) as Blob).arrayBuffer()
      return nativeImage.createFromBuffer(Buffer.from(bytes)).getSize()
    })
  await app.evaluate(({ clipboard }) => clipboard.clear())
  await bubble.locator('.photo-tile img').click({ button: 'right' })
  await item('Copy Image').click()
  await expect.poll(size).toEqual({ width: 2, height: 2 })
  await app.evaluate(({ clipboard }) => clipboard.clear())
  await bubble.locator('.photo-tile').click()
  const viewer = page.locator('.file-dialog')
  await viewer.getByRole('button', { name: 'Copy image' }).click()
  await expect.poll(size).toEqual({ width: 2, height: 2 })
  await app.evaluate(({ clipboard }) => clipboard.clear())
  await viewer.locator('.photo-stage').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Copy image' }).click()
  await expect.poll(size).toEqual({ width: 2, height: 2 })
  expect(server.calls.some((c) => c.method === 'prompt.submit')).toBe(false)
})

test('Artifacts and Changes open inside this window from More, a pin and Search', async ({
  hq: { app, page, dir },
}) => {
  const project = join(dir, 'Workshop')
  await mkdir(project, { recursive: true })
  await writeFile(join(project, 'plan.md'), 'Fictional plan\n')
  execFileSync(git, ['init', '-q'], { cwd: project })
  const picker = (canceled: boolean) =>
    app.evaluate(
      ({ dialog }, [folder, canceled]) => {
        dialog.showOpenDialog = async () => ({
          filePaths: canceled ? [] : [folder as string],
          canceled: !!canceled,
        })
      },
      [project, canceled] as const,
    )
  await picker(true)
  await jasper(page)
  const more = page.locator('#workspace-more')
  const files = page.locator('.workspace-files')
  const open = () => page.locator('.more-places').click()
  await open()
  await more.getByRole('button', { name: 'Pin Changes', exact: true }).click()
  await more.getByRole('button', { name: 'Artifacts', exact: true }).click()
  await expect(files.getByRole('button', { name: 'Browse folder' })).toBeVisible()
  expect(app.windows()).toHaveLength(1)

  // A cancelled picker leaves a page that explains itself.
  const pin = page.locator('.place-bar').getByRole('button', { name: 'Changes' })
  await pin.click()
  await expect(files).toContainText('Choose a project folder')
  await expect(pin).toHaveAttribute('aria-current', 'page')
  await picker(false)
  await files.getByRole('button', { name: 'Choose folder' }).click()
  await expect(files.getByLabel('Folder view')).toHaveValue('changes')
  await expect(files.getByRole('button', { name: /plan.md.*Untracked/ })).toBeVisible()
  await page.locator('.place-bar').getByRole('button', { name: 'Files' }).click()
  await expect(files.getByRole('button', { name: 'Browse folder' })).toBeVisible()
  await expect(pin).not.toHaveAttribute('aria-current', 'page')

  await page.getByRole('button', { name: 'Search', exact: true }).click()
  const search = page.getByRole('dialog', { name: 'Search', exact: true })
  await search.getByRole('combobox').fill('Git changes in')
  await search.getByRole('option', { name: /^Changes/ }).click()
  await expect(files.getByRole('button', { name: /plan.md/ })).toBeVisible()
  await expect(page.locator('.workspace-rail')).not.toContainText('HQ Workspace · Changes')
})
