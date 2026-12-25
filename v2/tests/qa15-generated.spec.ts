import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, jasper, test, type Session } from './support/fixture'

test.use({ withAgent: true })

async function reply({ server, page }: Session, paths: string[]) {
  const message = server.threads.get('jasper-main')!.at(-1)!
  message.text = message.content = paths.map((path) => 'MEDIA: ' + path).join('\n')
  await jasper(page)
  await page.locator('#composer').fill('Original outline')
  await page.locator('.message :is(.file-chip button, .photo-tile)').first().press('Enter')
  return page.locator('.file-dialog')
}

test('retry a missing note, follow a linked heading and add the linked file to the original draft', async ({
  hq,
}) => {
  const { page, server, dir } = hq
  const index = join(dir, 'Index.md')
  const detail = join(dir, 'Finish list.md')
  const dialog = await reply(hq, [index])
  await expect(dialog.getByRole('alert')).toBeVisible()
  await writeFile(index, '# Index\n\n[Finishes](Finish%20list.md#details-1)')
  await writeFile(detail, '# Options\n\n## Details\n\nAsh\n\n## Details\n\nOak')
  await dialog.getByRole('button', { name: 'Try again' }).press('Enter')
  const link = dialog.getByRole('button', { name: 'Finishes', exact: true })
  const question = dialog.getByLabel('Ask about this file')
  await question.fill('About the index')
  await expect(link).toBeDisabled()
  await expect(question).toHaveValue('About the index')
  await question.clear()
  await expect(link).toBeEnabled()
  // Check the interval between following a link and receiving the new file,
  // even when the local file read finishes before Playwright can poll it.
  await dialog.evaluate((el) => {
    const field = el.querySelector<HTMLInputElement>('.file-question input')!
    const observer = new MutationObserver(() => {
      if (!field.disabled) return
      el.setAttribute('data-question-blocked', 'yes')
      observer.disconnect()
    })
    observer.observe(field, { attributes: true, attributeFilter: ['disabled'] })
  })
  await link.press('Enter')
  await expect(dialog.getByRole('heading', { name: 'Details' }).last()).toBeFocused()
  await expect(dialog).toHaveAttribute('data-question-blocked', 'yes')
  await question.fill('Compare the two finishes')
  await expect(dialog.getByRole('button', { name: 'Back to note' })).toBeDisabled()
  await dialog.getByRole('button', { name: 'Add to draft' }).press('Enter')
  const draft = page.locator('#composer')
  await expect(draft).toHaveValue(/Original outline.*Compare the two finishes.*Finish list\.md/s)
  await expect(draft).not.toHaveValue(/Index\.md/)
  expect(server.calls.some((c) => c.method === 'prompt.submit')).toBe(false)
})

async function swatch(page: Session['page'], width = 240) {
  return page.evaluate((width) => {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = 160
    const paint = canvas.getContext('2d')!
    paint.fillStyle = '#765437'
    paint.fillRect(0, 0, width, 160)
    return canvas.toDataURL().split(',')[1]
  }, width)
}

test('a generated image opens at its actual dimensions and failed work stays out of Files', async ({
  hq,
}, info) => {
  const { page, server, dir } = hq
  const photo = join(dir, 'Sample.png')
  const missing = join(dir, 'Failed.png')
  await writeFile(photo, Buffer.from(await swatch(page), 'base64'))
  server.threads.get('jasper-main')!.push(
    { role: 'user', row_id: 30, text: 'Please show a finish sample' },
    {
      role: 'tool',
      row_id: 31,
      name: 'image_generate',
      tool_call_id: 'bad',
      is_error: true,
      image_path: missing,
      text: JSON.stringify({ error: 'Sample unavailable', path: missing }),
    },
    {
      role: 'tool',
      row_id: 32,
      name: 'image_generate',
      tool_call_id: 'good',
      image_path: photo,
      text: JSON.stringify({ path: photo }),
    },
    { role: 'assistant', row_id: 33, text: 'The walnut sample is ready.\nMEDIA: ' + photo },
  )
  await page.getByTitle('Jasper', { exact: true }).click()
  await expect(page.locator('.message.assistant').last()).toContainText('The walnut sample is ready.')
  await expect(
    page.getByRole('article', { name: 'Generated image' }).filter({ hasText: 'Failed.png' }),
  ).toHaveCount(0)
  await expect(
    page.locator('.tool-group summary').filter({ hasText: 'Image generation failed' }),
  ).toHaveCount(1)
  await expect(page.getByRole('button', { name: /^(Open image|Sample\.png)/ })).toHaveCount(1)
  await expect(page.locator('.inline-attachment-content img')).toHaveCount(0)
  await page.getByRole('button', { name: 'Preview image in chat' }).press('Enter')
  const inline = page.locator('.inline-attachment-content img')
  await expect
    .poll(() => inline.evaluate((el: HTMLImageElement) => [el.naturalWidth, el.naturalHeight]))
    .toEqual([240, 160])
  await page.screenshot({ path: info.outputPath('image-result.png'), scale: 'css' })
  await page.getByRole('button', { name: 'Close image preview' }).press('Enter')
  await expect(inline).toHaveCount(0)
  await page
    .getByRole('button', { name: /^(Open image|Sample\.png)/ })
    .first()
    .press('Enter')
  const image = page.locator('.file-dialog .photo-paper img')
  await expect
    .poll(() => image.evaluate((el: HTMLImageElement) => [el.naturalWidth, el.naturalHeight]))
    .toEqual([240, 160])
  await page.keyboard.press('Escape')
  await page.locator('.place-bar').getByRole('button', { name: 'Files', exact: true }).click()
  const files = page.locator('.workspace-files')
  await expect(files.getByRole('button', { name: /Sample\.png/ })).toHaveCount(1)
  await expect(files).not.toContainText('Failed.png')
  expect(server.calls.some((c) => c.method === 'prompt.submit')).toBe(false)
})

test('viewing page source keeps a comment tied to its selected element and version', async ({ hq }) => {
  const { app, page, server, dir, resize } = hq
  const path = join(dir, 'Checklist.html')
  await writeFile(path, '<h2>Samples</h2><p id="finish">Walnut</p><script>document.body.remove()</script>')
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false })
  })
  const dialog = await reply(hq, [path])
  const button = (name: string) => dialog.getByRole('button', { name, exact: true })
  const version = dialog.getByLabel('Page version')
  await button('Versions').press('Enter')
  await dialog.getByRole('button', { name: /Save version/ }).click()
  await expect(version.locator('option')).toHaveCount(2)
  await writeFile(path, '<h2>This week</h2><p id="finish">Ash</p>')
  await button('Reload page').press('Enter')
  await expect(dialog.frameLocator('iframe').getByText('Ash')).toBeVisible()
  await button('Versions').press('Enter')
  await version.selectOption('1')
  await expect(dialog.frameLocator('iframe').getByText('Walnut')).toBeVisible()
  await resize(520, 500)
  await button('Comment').press('Enter')
  await dialog.getByLabel('Page element').selectOption({ label: 'p · Walnut' })
  const comment = dialog.getByLabel('Comment on selection')
  await comment.fill('Use oak here')
  await expect(comment).toBeInViewport({ ratio: 1 })
  await expect(button('Add to draft')).toBeInViewport({ ratio: 1 })
  await button('Source').press('Enter')
  await expect(dialog.locator('pre')).toContainText('id="finish"')
  await expect(dialog.locator('iframe')).toBeHidden()
  await button('Preview').press('Enter')
  await expect(comment).toHaveValue('Use oak here')
  await expect(dialog).toContainText('Selected Walnut')
  await expect(version).toBeDisabled()
  await expect(button('Reload page')).toBeDisabled()
  await page.keyboard.press('Escape')
  await button('Keep editing').press('Enter')
  await button('Add to draft').press('Enter')
  const draft = page.locator('#composer')
  await expect(draft).toHaveValue(
    /Original outline.*Use oak here.*Checklist\.html.*Version 1.*#finish.*Walnut/s,
  )
  await expect(draft).not.toHaveValue(/Ash|script/)
  expect(server.calls.some((c) => c.method === 'prompt.submit')).toBe(false)
})

test('adding one photo copy preserves markup on the other photo until explicitly attached', async ({
  hq,
}) => {
  const { page, dir, server } = hq
  const originals = [await swatch(page), await swatch(page, 320)]
  const photos = ['Swatch.png', 'Trim.png'].map((name) => join(dir, name))
  for (const [i, path] of photos.entries()) await writeFile(path, Buffer.from(originals[i], 'base64'))
  const dialog = await reply(hq, photos)
  const button = (name: string) => dialog.getByRole('button', { name, exact: true })
  const pin = dialog.getByLabel('Pin 1 note')
  for (const [i, text] of ['Lighten the swatch', 'Keep this trim'].entries()) {
    if (i) await button('Next photo').press('Enter')
    await button('Markup').press('Enter')
    await dialog.getByLabel('Markup tool').selectOption('Pin note')
    await dialog.locator('canvas').press('Space')
    await pin.fill(text)
  }
  const add = button('Add copy to draft')
  await add.press('Enter')
  const tray = page.locator('.attachment-tray .file-chip strong')
  await expect(tray).toHaveText(['Trim-marked.png'])
  await expect(pin).toHaveValue('Lighten the swatch')
  await add.press('Enter')
  await expect(dialog).toHaveCount(0)
  await expect(tray).toHaveText(['Trim-marked.png', 'Swatch-marked.png'])
  await expect(page.locator('#composer')).toHaveValue(
    /Original outline.*Trim-marked\.png.*1\. Keep this trim.*Swatch-marked\.png.*1\. Lighten the swatch/s,
  )
  for (const [i, path] of photos.entries())
    expect((await readFile(path)).toString('base64')).toBe(originals[i])
  for (const [i, width] of [320, 240].entries()) {
    await page.locator('.attachment-tray .file-chip').nth(i).getByRole('button').first().press('Enter')
    const photo = dialog.locator('.photo-paper img')
    await expect.poll(() => photo.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(width)
    // A red pin at the centre must be baked into the copy itself.
    expect(
      await photo.evaluate((image: HTMLImageElement) => {
        const canvas = document.createElement('canvas')
        const ctx = canvas.getContext('2d')!
        ctx.drawImage(image, -image.naturalWidth / 2 + 4, -image.naturalHeight / 2 + 4)
        const pixels = ctx.getImageData(0, 0, 8, 8).data
        return pixels.some((channel, index) => index % 4 === 0 && channel > 200 && pixels[index + 1] < 100)
      }),
    ).toBe(true)
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
  }
  expect(
    server.calls.some((c) => ['prompt.submit', 'file.attach', 'image.attach_bytes'].includes(c.method)),
  ).toBe(false)
})

test('page snapshots are inert and inline video is scoped to its chat and explicit playback controls', async ({
  hq: { page, server, dir, resize },
}, info) => {
  const video = join(dir, 'Finish.webm')
  const report = join(dir, 'Studio.html')
  await writeFile(video, await readFile(join('tests', 'support', 'swatches.webm')))
  await writeFile(
    report,
    '<h1>Oak samples</h1><button>Run</button><script>document.title="changed"</script>' +
      '<a href="https://example.invalid/track">Report</a><iframe src="https://example.invalid/track"></iframe>' +
      '<img src="https://example.invalid/track" onerror="document.title=1">',
  )
  const requests: string[] = []
  page.on('request', (r) => {
    if (r.url().startsWith('https://example.invalid')) requests.push(r.url())
  })
  const message = server.threads.get('jasper-main')!.at(-1)!
  message.text = message.content = 'MEDIA: ' + report + '\nMEDIA: ' + video
  await jasper(page)
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await resize(520, 500)
  const input = page.locator('#composer')
  await input.fill('Keep this draft')
  await expect(page.locator('.inline-attachment-content')).toHaveCount(0)
  await page.getByRole('button', { name: 'Preview page in chat' }).press('Enter')
  const snapshot = page.locator('iframe[title="Snapshot of Studio.html"]')
  await expect(snapshot).toHaveAttribute('sandbox', '')
  const frame = snapshot.contentFrame()
  await expect(frame.getByText('Oak samples')).toBeVisible()
  await expect(frame.locator('script,iframe,[onerror],[src],[href]')).toHaveCount(0)
  await expect(frame.getByText('Run')).toBeDisabled()
  await snapshot.scrollIntoViewIfNeeded()
  await page.screenshot({ path: info.outputPath('inline-page-light.png'), scale: 'css' })
  await page.getByRole('button', { name: 'Close page preview' }).press('Enter')
  await expect(snapshot).toHaveCount(0)
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  // A video waits for Play, and one press starts it right in the reply.
  const card = page.locator('.video-card')
  await expect(card.locator('video, .video-card-poster, .video-card-length')).toHaveCount(0)
  await expect(card.locator('.video-card-open small')).toHaveText('WEBM')
  await card.getByRole('button', { name: 'Play video', exact: true }).press('Enter')
  const player = card.locator('video')
  await expect
    .poll(() =>
      player.evaluate((e: HTMLVideoElement) => [e.videoWidth, e.videoHeight, e.played.length, e.controls]),
    )
    .toEqual([192, 108, 1, true])
  await player.evaluate((e: HTMLVideoElement) => e.pause())
  await expect(card.locator('.video-card-open small')).toHaveText(/^WEBM · 0:\d\d · \d+ KB$/)
  await player.scrollIntoViewIfNeeded()
  await page.screenshot({ path: info.outputPath('inline-video-dark.png'), scale: 'css' })
  const url = await player.evaluate((e: HTMLVideoElement) => e.src)
  expect(url.startsWith('hq-media://preview/')).toBe(true)
  await expect(input).toHaveValue('Keep this draft')
  await page.getByRole('button', { name: 'Show sidebar' }).press('Enter')
  await page.locator('.bot-button[data-profile="atlas"]').click()
  await expect(player).toHaveCount(0)
  // A released ticket must not start a detached player. The native protocol
  // would also return 404, which Chromium reports as an unrelated page error.
  await expect(
    page.evaluate(
      (ticket) =>
        window.hq.call('mediaWindow', {
          ticket,
          playing: false,
          position: 0,
          volume: 1,
          muted: true,
          speed: 1,
        }),
      url.split('/').at(-1)!,
    ),
  ).rejects.toThrow(/Open the recording again/)
  await page.getByRole('button', { name: 'Show sidebar' }).press('Enter')
  await page.locator('.bot-button[data-profile="jasper"]').click()
  await expect(input).toHaveValue('Keep this draft')
  await expect(page.locator('.inline-attachment-content')).toHaveCount(0)
  // Back in the chat, the card keeps its picture and length without reading the video again.
  await expect(card.locator('video')).toHaveCount(0)
  await expect(card.locator('.video-card-length')).toHaveText(/^0:\d\d$/)
  await expect
    .poll(() =>
      card.locator('.video-card-poster').evaluate((e: HTMLImageElement) => [e.naturalWidth, e.naturalHeight]),
    )
    .toEqual([192, 108])
  await page.screenshot({ path: info.outputPath('video-card-dark.png'), scale: 'css' })
  await card.getByRole('button', { name: /^Open video in player/ }).press('Enter')
  const viewer = page.getByRole('dialog', { name: 'Finish.webm' })
  await expect(viewer.locator('video')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(viewer).toHaveCount(0)
  expect(requests).toEqual([])
  expect(server.calls.filter((c) => c.method === 'prompt.submit')).toEqual([])
})

test('delivered pictures and pages stand where the Bot put them, and a missing picture keeps its chip', async ({
  hq,
}, info) => {
  const { page, server, dir, resize } = hq
  const path = (name: string) => join(dir, '.hermes/profiles/jasper', name)
  await writeFile(path('desktop.png'), Buffer.from(await swatch(page, 480), 'base64'))
  await writeFile(path('phone.png'), Buffer.from(await swatch(page, 90), 'base64'))
  await writeFile(path('index.html'), '<h1>Oak samples</h1>')
  const message = server.threads.get('jasper-main')!.at(-1)!
  message.text = message.content = [
    '**The first redesign is ready.**',
    'MEDIA:' + path('desktop.png'),
    '**Open the interactive website:**',
    'MEDIA:' + path('index.html'),
    '**Mobile preview:**',
    'MEDIA:' + path('phone.png'),
    'Both sizes have been tested.',
    'MEDIA:' + path('gone.png'),
  ].join('\n\n')
  await jasper(page)
  const reply = page.locator('.message.assistant').last()
  const photos = reply.locator('.photo-tile img')
  await expect(photos).toHaveCount(2)
  await expect
    .poll(() => photos.evaluateAll((all) => all.map((el) => (el as HTMLImageElement).naturalWidth)))
    .toEqual([480, 90])
  await expect(reply.locator('.file-chip strong')).toHaveText(['index.html', 'gone.png'])
  await expect(reply.locator('.inline-attachment-content')).toHaveCount(0)
  const order = await reply
    .locator('.markdown > *')
    .evaluateAll((all) =>
      all.map(
        (el) =>
          [...el.querySelectorAll('.photo-tile img')].map((i) => i.getAttribute('alt')).join() ||
          el.querySelector('.file-chip strong')?.textContent ||
          el.textContent,
      ),
    )
  expect(order).toEqual([
    'The first redesign is ready.',
    'desktop.png',
    'Open the interactive website:',
    'index.html',
    'Mobile preview:',
    'phone.png',
    'Both sizes have been tested.',
    'gone.png',
  ])
  // A picture arriving late must not leave the newest words out of view.
  await expect(reply.getByText('gone.png')).toBeInViewport()
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await page.screenshot({ path: info.outputPath('reply-media-' + colorScheme + '.png'), scale: 'css' })
  }
  await resize(520, 500)
  await expect.poll(() => reply.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  await reply.getByRole('button', { name: 'Open phone.png' }).press('Enter')
  await expect(page.locator('.file-dialog')).toContainText('2 of 3')
  expect(server.calls.some((c) => c.method === 'prompt.submit')).toBe(false)
})
