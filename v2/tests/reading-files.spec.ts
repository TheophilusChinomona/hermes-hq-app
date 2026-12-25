import { execFileSync } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, jasper, test, type Fixture } from './support/fixture'
import { wordFile } from './support/documents'

test.use({ withAgent: true })
const reply = (server: Fixture, text: string) => {
  const message = server.threads.get('jasper-main')!.at(-1)!
  message.text = message.content = text
}
const picture =
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC'

// A small real PDF: each page has one line, and the first links to the web.
function pdf(lines: string[]) {
  const kids = lines.map((_, i) => 4 + i * 2)
  const objects = [
    '<</Type/Catalog/Pages 2 0 R>>',
    `<</Type/Pages/Count ${lines.length}/Kids[${kids.map((n) => n + ' 0 R').join(' ')}]>>`,
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>',
  ]
  lines.forEach((line, i) => {
    const link = i
      ? ''
      : '/Annots[<</Type/Annot/Subtype/Link/Rect[50 500 250 540]/Border[0 0 0]/A<</S/URI/URI(https://example.com/boards)>>>>]'
    objects.push(
      `<</Type/Page/Parent 2 0 R/MediaBox[0 0 400 600]/Resources<</Font<</F 3 0 R>>>>/Contents ${kids[i] + 1} 0 R${link}>>`,
    )
    const stream = `BT /F 24 Tf 50 510 Td (${line}) Tj ET`
    objects.push(`<</Length ${stream.length}>>stream\n${stream}\nendstream`)
  })
  let out = '%PDF-1.4\n'
  const at = objects.map((body, i) => {
    const place = out.length
    out += `${i + 1} 0 obj${body}endobj\n`
    return place
  })
  const table = out.length
  return (
    out +
    `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((n) => String(n).padStart(10, '0') + ' 00000 n \n').join('')}` +
    `trailer<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${table}\n%%EOF`
  )
}
/** Two by two green pixels, uncompressed. */
function tiff() {
  const tags = [[256, 3, 1, 2], [257, 3, 1, 2], [258, 3, 3, 134], [259, 3, 1, 1], [262, 3, 1, 2], [273, 4, 1, 140], [277, 3, 1, 3], [278, 3, 1, 2], [279, 4, 1, 12]]
  const out = Buffer.alloc(152)
  out.write('II*\0', 0, 'latin1')
  out.writeUInt32LE(8, 4)
  out.writeUInt16LE(tags.length, 8)
  tags.forEach(([tag, type, count, value], i) => {
    out.writeUInt16LE(tag, 10 + i * 12)
    out.writeUInt16LE(type, 12 + i * 12)
    out.writeUInt32LE(count, 14 + i * 12)
    out.writeUInt32LE(value, 18 + i * 12)
  })
  for (let i = 0; i < 3; i++) out.writeUInt16LE(8, 134 + i * 2)
  for (let i = 0; i < 4; i++) out[141 + i * 3] = 160
  return out
}
const mac = process.platform === 'darwin'
type Seen = typeof globalThis & { opened: string[]; looked: [string, string][] }

test('PDFs, documents and other pictures open in the viewer, and page links open', async ({
  hq: { page, app, dir, server },
}, info) => {
  await app.evaluate(({ shell, BrowserWindow }) => {
    const seen = globalThis as Seen
    seen.opened = []
    seen.looked = []
    shell.openExternal = async (url) => void seen.opened.push(url)
    for (const w of BrowserWindow.getAllWindows())
      w.previewFile = (path, name) => void seen.looked.push([path, name ?? ''])
  })
  await page.evaluate(() => window.hq.call('external', { url: 'https://example.com/first' }))
  const home = join(dir, '.hermes/profiles/jasper')
  const at = (name: string) => join(home, name)
  await writeFile(at('Boards.pdf'), pdf(['Walnut boards', 'Oak boards', 'Paint and oil']))
  await writeFile(at('oak.png'), Buffer.from(picture, 'base64'))
  await writeFile(at('Scan.tiff'), tiff())
  await writeFile(
    at('Mark.svg'),
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 20"><script>document.title="ran"</script><rect width="40" height="20" fill="green"/></svg>',
  )
  await writeFile(at('letter.txt'), 'A fictional letter about walnut boards')
  if (mac) execFileSync('/usr/bin/textutil', ['-convert', 'docx', at('letter.txt'), '-output', at('Letter.docx')])
  else await writeFile(at('Letter.docx'), await wordFile('A fictional letter about walnut boards'))
  await writeFile(
    at('Site.html'),
    '<h2>Site</h2><a id="go" href="https://example.com/guide">Guide</a> <a id="jump" href="#end">End</a>' +
      '<a id="bad" href="file:///etc/hosts">Bad</a>' +
      '<p>Oak</p>'.repeat(90) +
      '<p id="end">Last</p>',
  )
  reply(
    server,
    ['Boards.pdf', 'Scan.tiff', 'Mark.svg', 'Letter.docx', 'Site.html']
      .map((n) => 'MEDIA: ' + at(n))
      .join('\n'),
  )
  await jasper(page)
  await page.locator('.place-bar').getByRole('button', { name: 'Files' }).click()
  const files = page.locator('.workspace-files')
  const dialog = page.locator('.file-dialog')
  const open = async (name: string) =>
    files.getByRole('button', { name: new RegExp(name.replace('.', '\\.')) }).click()
  const opened = () => app.evaluate(() => (globalThis as Seen).opened)

  await open('Boards.pdf')
  await expect(dialog.locator('.pdf-page canvas').first()).toBeVisible()
  await expect(dialog.locator('.pdf-page').first()).toContainText('Walnut boards')
  await expect(dialog.locator('.pdf-count')).toContainText('/ 3')
  const ink = await dialog
    .locator('.pdf-page canvas')
    .first()
    .evaluate((el: HTMLCanvasElement) =>
      el
        .getContext('2d')!
        .getImageData(0, 0, el.width, el.height)
        .data.some((v, i) => i % 4 === 0 && v < 100),
    )
  expect(ink).toBe(true)
  await page.screenshot({ path: info.outputPath('pdf.png') })
  await dialog.getByRole('button', { name: 'Next page' }).click()
  await expect(dialog.getByRole('textbox', { name: 'Page' })).toHaveValue('2')
  await page.keyboard.press('ControlOrMeta+f')
  const find = dialog.getByRole('textbox', { name: 'Find in PDF' })
  if (!(await find.evaluate((el) => el === document.activeElement))) await find.click()
  await find.fill('BOARDS')
  await expect(dialog.locator('.pdf-find small')).toHaveText('1 / 2')
  await expect
    .poll(() =>
      page.evaluate(() => [
        CSS.highlights.get('hq-pdf-current')?.size,
        CSS.highlights.get('hq-pdf-results')?.size,
      ]),
    )
    .toEqual([1, 1])
  await find.press('Enter')
  await expect(dialog.locator('.pdf-find small')).toHaveText('2 / 2')
  await page.screenshot({ path: info.outputPath('pdf-find.png') })
  const width = () =>
    dialog
      .locator('.pdf-page')
      .first()
      .evaluate((el) => el.clientWidth)
  const before = await width()
  await dialog.getByRole('button', { name: 'Zoom in' }).click()
  await expect.poll(width).toBeGreaterThan(before)
  await dialog.getByRole('button', { name: 'Fit to window' }).click()
  await dialog.getByRole('textbox', { name: 'Page' }).fill('1')
  await dialog.getByRole('textbox', { name: 'Page' }).press('Enter')
  await dialog.getByRole('button', { name: 'https://example.com/boards' }).click()
  await expect.poll(opened).toContain('https://example.com/boards')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)

  await open('Scan.tiff')
  await expect
    .poll(() => dialog.locator('.photo-paper img').evaluate((el: HTMLImageElement) => el.naturalWidth))
    .toBe(2)
  await expect(dialog.getByRole('button', { name: 'Markup' })).toBeVisible()
  await page.keyboard.press('Escape')
  await open('Mark.svg')
  await expect
    .poll(() => dialog.locator('.photo-paper img').evaluate((el: HTMLImageElement) => el.naturalWidth))
    .toBeGreaterThan(0)
  await dialog.getByRole('button', { name: 'Copy image' }).click()
  await expect(dialog.getByRole('alert')).toHaveCount(0)
  expect(await page.title()).not.toBe('ran')
  await page.screenshot({ path: info.outputPath('svg.png') })
  await page.keyboard.press('Escape')

  await open('Letter.docx')
  await expect(dialog.getByRole('img', { name: 'First page' })).toBeVisible({ timeout: 40_000 })
  await page.screenshot({ path: info.outputPath('document.png') })
  // Quick Look belongs to the Mac.
  if (mac) {
  await dialog.locator('button.secondary', { hasText: 'Open in Quick Look' }).click()
  await expect
    .poll(() =>
      app.evaluate(() => (globalThis as Seen).looked.map(([path, name]) => [path.split('/').at(-1), name])),
    )
    .toEqual([['Letter.docx', 'Letter.docx']])
  }
  await page.keyboard.press('Escape')

  await open('Site.html')
  const frame = dialog.frameLocator('iframe')
  await frame.locator('#jump').click()
  await expect(frame.locator('#end')).toBeInViewport()
  await frame.locator('#bad').click({ force: true })
  await frame.locator('#go').click()
  await expect.poll(opened).toContain('https://example.com/guide')
  expect((await opened()).filter((url) => !url.startsWith('https://example.com/'))).toEqual([])
})

test('a right-click on a file in Files copies, pins, finds its chat and removes it', async ({
  hq: { page, app, dir, server },
}, info) => {
  const path = join(dir, '.hermes/profiles/jasper', 'Oak notes.md')
  await writeFile(path, '# Oak')
  reply(server, 'MEDIA: ' + path)
  await jasper(page)
  await page.locator('.place-bar').getByRole('button', { name: 'Files' }).click()
  const files = page.locator('.workspace-files')
  const row = files.getByRole('button', { name: /Oak notes\.md/ })
  const item = (name: string) => page.getByRole('menuitem', { name, exact: true })
  await row.last().click({ button: 'right' })
  await expect(page.getByRole('menuitem')).toHaveText([
    'Open',
    'Show in Chat',
    ...(mac ? ['Share…'] : []),
    'Save As…',
    'Copy Path',
    'Pin as Tile',
    'Remove',
  ])
  // It opens under the pointer, not beside the row.
  const menu = (await page.getByRole('menu').boundingBox())!,
    line = (await row.last().boundingBox())!
  expect(Math.abs(menu.x - (line.x + line.width / 2))).toBeLessThan(4)
  await page.screenshot({ path: info.outputPath('menu.png') })
  await item('Copy Path').click()
  await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toBe(path)

  await row.last().focus()
  await page.keyboard.press('Shift+F10')
  await item('Pin as Tile').click()
  await expect(page.locator('.toast')).toContainText('Pinned as a Tile')
  await expect(row).toHaveCount(2)
  await row.first().click({ button: 'right' })
  await expect(item('Unpin')).toBeVisible()
  await item('Remove').click()
  const ask = page.getByRole('dialog', { name: 'Remove “Oak notes.md”?' })
  await page.screenshot({ path: info.outputPath('remove.png') })
  await ask.getByRole('button', { name: 'Remove Artifact' }).click()
  await expect(row).toHaveCount(0)
  await files.getByRole('button', { name: 'Hidden files (1)' }).click()
  await row.click({ button: 'right' })
  await item('Restore in Files').click()
  await expect(row).toHaveCount(0)
  await files.getByRole('button', { name: 'Show visible files' }).click()
  await expect(row).toHaveCount(1)
  await row.click({ button: 'right' })
  await expect(item('Pin as Tile')).toBeVisible()
  await item('Show in Chat').click()
  await expect(files).toHaveCount(0)
  await expect(page.locator('.chat .file-chip').filter({ hasText: 'Oak notes.md' })).toBeVisible()
})
