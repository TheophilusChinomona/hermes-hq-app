import { readFile, readdir, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, jasper, test, type Session } from './support/fixture'

test.use({ withAgent: true })

const stagedNames = (page: Session['page']) =>
  page.evaluate(async () =>
    (await window.hq.call('draftIndex', undefined)).flatMap((d) => d.labels.map((f) => f.name)),
  )

test('dragging a file away from chat cancels staging and dropping it adds the local file for review', async ({
  hq: { page, server, resize, dir },
}) => {
  const path = join(dir, 'Finish schedule.txt')
  await writeFile(path, 'Three coats of oil')
  await jasper(page)
  await resize(520, 500)
  const draft = page.locator('#composer')
  await draft.fill('Keep this question')
  const overlay = page.locator('.drop-overlay')
  const bounds = (await page.locator('main.chat').boundingBox())!
  // Include the real fixture path so Electron exercises getPathForFile and
  // the same grant as a desktop drop. An in-memory File has no local path.
  const session = await page.context().newCDPSession(page)
  const drag = (type: 'dragEnter' | 'dragOver' | 'dragCancel' | 'drop', x = bounds.x + bounds.width / 2) =>
    session.send('Input.dispatchDragEvent', {
      type,
      x,
      y: bounds.y + bounds.height / 2,
      data: { items: [], files: [path], dragOperationsMask: 1 },
    })
  try {
    // Chromium can consume native Escape without dragleave at the pointer.
    await drag('dragEnter')
    await drag('dragOver')
    await expect(overlay).toBeVisible()
    await drag('dragCancel')
    await expect(overlay).toHaveCount(0)
    expect(await stagedNames(page)).toEqual([])
    await drag('dragEnter')
    await drag('dragOver')
    await expect(overlay).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(overlay).toHaveCount(0)
    await drag('dragCancel')
    for (const end of ['dragCancel', 'drop'] as const) {
      await drag('dragEnter')
      await drag('dragOver')
      await expect(overlay).toBeVisible()
      expect(await stagedNames(page)).toEqual([])
      // Leave the chat drop target before cancelling the desktop drag.
      if (end === 'dragCancel') await drag('dragOver', bounds.x / 2)
      await drag(end)
      await expect(overlay).toHaveCount(0)
      await expect(draft).toHaveValue('Keep this question')
      await expect.poll(() => stagedNames(page)).toEqual(end === 'drop' ? ['Finish schedule.txt'] : [])
    }
  } finally {
    await session.detach()
  }
  await page.reload()
  const tray = page.locator('.attachment-tray')
  await tray.getByRole('button', { name: /^Finish schedule/ }).press('Enter')
  await expect(page.locator('.file-dialog pre')).toHaveText('Three coats of oil')
  await page.keyboard.press('Escape')
  await tray.getByRole('button', { name: 'Remove Finish schedule.txt' }).press('Enter')
  await expect.poll(() => stagedNames(page)).toEqual([])
  await expect(draft).toHaveValue('Keep this question')
  expect(await readFile(path, 'utf8')).toBe('Three coats of oil')
  expect(server.calls.some((c) => ['file.attach', 'prompt.submit'].includes(c.method))).toBe(false)
})

test('a large pasted draft survives a missing file, cancelled replacement and explicit repair in its own chat', async ({
  hq: { page, server, app, dir, resize },
}) => {
  await jasper(page)
  const draft = page.locator('#composer')
  const tray = page.locator('.attachment-tray')
  const review = 'Keep all three materials for review'
  await draft.fill(review)
  await draft.evaluate((el) => {
    const data = new DataTransfer()
    data.items.add(new File(['First'], 'First.txt'))
    data.items.add(new File(['Second'], 'Missing.txt'))
    data.items.add(new File([new Uint8Array(8 * 1024 * 1024)], 'Swatch.bin'))
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  })
  await expect.poll(() => stagedNames(page)).toEqual(['First.txt', 'Missing.txt', 'Swatch.bin'])
  const root = join(dir, 'Attachments')
  const folders = await readdir(root)
  for (const part of folders) {
    const file = join(root, part, 'Missing.txt')
    if ((await readdir(join(root, part))).includes('Missing.txt')) await unlink(file)
  }
  await page.reload()
  await resize(520, 500)
  const repair = tray.getByRole('button', { name: 'Choose Missing.txt again' })
  await expect(repair).toBeVisible()
  await expect(tray).toContainText('8.0 MB')
  await expect(draft).toHaveValue(review)
  await draft.press('Enter')
  await expect(draft).toHaveValue(review)
  const replacement = join(dir, 'Replacement.txt')
  await writeFile(replacement, 'New finish')
  await app.evaluate(({ dialog }, path) => {
    let cancelled = false
    dialog.showOpenDialog = async () => {
      if (cancelled) return { canceled: false, filePaths: [path] }
      cancelled = true
      return { canceled: true, filePaths: [] }
    }
  }, replacement)
  await repair.press('Enter')
  await expect(tray.locator('strong')).toHaveText(['First.txt', 'Missing.txt', 'Swatch.bin'])
  await expect(draft).toHaveValue(review)
  await repair.press('Enter')
  await expect.poll(() => stagedNames(page)).toEqual(['First.txt', 'Replacement.txt', 'Swatch.bin'])
  await page.reload()
  await expect(tray.locator('strong')).toHaveText(['First.txt', 'Replacement.txt', 'Swatch.bin'])
  await tray
    .getByRole('button', { name: /Replacement.txt/ })
    .first()
    .press('Enter')
  await expect(page.locator('.file-dialog pre')).toHaveText('New finish')
  await page.keyboard.press('Escape')
  await tray.getByRole('button', { name: 'Remove Swatch.bin' }).press('Enter')
  await expect.poll(() => stagedNames(page)).toEqual(['First.txt', 'Replacement.txt'])
  await expect(draft).toHaveValue(review)
  expect(server.calls.filter((c) => ['file.attach', 'prompt.submit'].includes(c.method))).toEqual([])
})

test('retry a partial upload once without uploading the successful file again or replacing a newer draft', async ({
  hq: { page, server, resize },
}, info) => {
  const answer = server.answer.bind(server)
  let interrupt = true
  server.answer = (profile, method, params) => {
    if (method === 'file.attach' && params.name === 'Two.txt' && interrupt) {
      interrupt = false
      throw Error('Second upload interrupted')
    }
    return answer(profile, method, params)
  }
  await jasper(page)
  await resize(520, 500)
  const draft = page.locator('#composer')
  await draft.fill('Check both swatches')
  await draft.evaluate((el) => {
    const data = new DataTransfer()
    for (const name of ['One.txt', 'Two.txt']) data.items.add(new File([name], name))
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  })
  await expect(page.locator('.attachment-tray .file-chip')).toHaveCount(2)
  await draft.press('Enter')
  const failed = page.locator('.message.user').filter({ hasText: 'Second upload interrupted' })
  await expect(failed.locator('.file-chip').filter({ hasText: 'Two.txt' })).toContainText('Upload failed')
  await expect(failed.locator('.file-chip').filter({ hasText: 'One.txt' })).not.toContainText(
    /failed|Waiting|Uploading/,
  )
  const requests = (method: string) => server.calls.filter((c) => c.method === method)
  expect(requests('prompt.submit')).toHaveLength(0)
  expect(requests('file.attach').map((c) => c.params.name)).toEqual(['One.txt', 'Two.txt'])
  const retry = failed.getByRole('button', { name: 'Retry', exact: true })
  await expect(retry).toBeInViewport()
  await page.screenshot({ path: info.outputPath('attachment-retry.png'), scale: 'css' })
  await draft.fill('Later question')
  await retry.press('Enter')
  await expect.poll(() => requests('prompt.submit').length).toBe(1)
  const uploads = requests('file.attach')
  expect(uploads.map((c) => c.params.name)).toEqual(['One.txt', 'Two.txt', 'Two.txt'])
  expect(uploads[1].params.path).toBe(uploads[2].params.path)
  for (const { profile, params } of uploads) {
    expect(profile).toBe('jasper')
    expect(params.session_id).toBe('jasper-main')
    expect(await readFile(params.path, 'utf8')).toBe(params.name)
  }
  const turn = requests('prompt.submit')[0]
  expect(turn.params.text).toContain('Check both swatches')
  expect(turn.params.text).not.toContain('Later question')
  expect(turn.params.text).toContain('@file:' + uploads[0].params.path)
  expect(turn.params.text).toContain('@file:' + uploads[1].params.path)
  await expect(page.locator('.delivery')).toHaveCount(0)
  await expect(draft).toHaveValue('Later question')
  await expect.poll(() => stagedNames(page)).toEqual([])
  await page.reload()
  await expect(draft).toHaveValue('Later question')
  await expect(page.locator('.attachment-tray')).toHaveCount(0)
  expect(requests('prompt.submit')).toHaveLength(1)
})

test('a large upload waits for confirmation and dismissing a failure keeps only the newer draft', async ({
  hq: { page, server, resize },
}, info) => {
  const answer = server.answer.bind(server)
  let interrupt: (() => void) | undefined
  server.answer = (profile, method, params) => {
    if (method !== 'file.attach') return answer(profile, method, params)
    return new Promise((_, reject) => {
      interrupt = () => reject(Error('Upload unavailable'))
    })
  }
  await jasper(page)
  await resize(520, 500)
  const draft = page.locator('#composer')
  await draft.fill('Review the large sample')
  await draft.evaluate((el) => {
    const data = new DataTransfer()
    data.items.add(new File([new Uint8Array(8 * 1024 * 1024)], 'Large.bin'))
    data.items.add(new File(['Later'], 'Next.txt'))
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  })
  await expect.poll(() => stagedNames(page)).toEqual(['Large.bin', 'Next.txt'])
  await draft.press('Enter')
  const sending = page.locator('.message.user').filter({ hasText: 'Large.bin' })
  await expect(sending.locator('.file-chip').filter({ hasText: 'Large.bin' })).toContainText('Uploading')
  await expect(sending.locator('.file-chip').filter({ hasText: 'Next.txt' })).toContainText('Waiting')
  await expect.poll(() => !!interrupt).toBe(true)
  const uploads = () => server.calls.filter((c) => c.method === 'file.attach')
  expect(uploads().map((c) => c.params.name)).toEqual(['Large.bin'])
  expect((await readFile(uploads()[0].params.path)).length).toBe(8 * 1024 * 1024)
  await page.screenshot({ path: info.outputPath('upload-in-progress.png'), scale: 'css' })
  await draft.fill('Newer draft')
  interrupt!()
  await expect(sending).toContainText('Upload failed')
  await sending.getByRole('button', { name: 'Dismiss', exact: true }).press('Enter')
  await expect(sending).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => window.hq.call('recoveryList', undefined))).toEqual([])
  await expect.poll(() => stagedNames(page)).toEqual([])
  await page.reload()
  await expect(draft).toHaveValue('Newer draft')
  await expect(page.locator('.delivery, .attachment-tray')).toHaveCount(0)
  expect(uploads()).toHaveLength(1)
  expect(server.calls.some((c) => c.method === 'prompt.submit')).toBe(false)
})

test('cancelling a slow upload holds the message behind it, suppresses the late submit and permits one explicit retry', async ({
  hq: { page, server, resize },
}, info) => {
  const answer = server.answer.bind(server)
  let release: (() => void) | undefined
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  let delay = true
  server.answer = (profile, method, params) => {
    if (method === 'file.attach' && params.name === 'Two.txt' && delay) {
      delay = false
      return pending.then(() => answer(profile, method, params))
    }
    return answer(profile, method, params)
  }
  const uploaded = () => server.calls.filter((c) => c.method === 'file.attach').map((c) => c.params.name)
  const sent = () => server.calls.filter((c) => c.method === 'prompt.submit')
  await jasper(page)
  await resize(520, 500)
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  const input = page.locator('#composer')
  await input.fill('Read these three')
  await input.evaluate((el) => {
    const data = new DataTransfer()
    for (const name of ['One.txt', 'Two.txt', 'Three.txt']) data.items.add(new File([name], name))
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  })
  await expect(page.locator('.attachment-tray .file-chip')).toHaveCount(3)
  await input.press('Enter')
  try {
    await expect.poll(uploaded).toEqual(['One.txt', 'Two.txt'])
    const cancel = page.getByRole('button', { name: 'Cancel upload', exact: true })
    await expect(cancel).toBeInViewport()
    await input.fill('Newer draft')
    await input.press('Meta+Enter')
    // The next message waits behind the upload, as on iPhone.
    const queue = page.getByRole('region', { name: 'Queued messages' })
    await expect(input).toHaveValue('')
    await expect(queue).toContainText('Newer draft')
    await expect(cancel).toBeEnabled()
    expect(sent()).toHaveLength(0)
    await cancel.press('Enter')
    const row = page.locator('.message.user').filter({ hasText: 'Upload cancelled before sending' })
    await expect(row.getByRole('button', { name: 'Retry', exact: true })).toBeInViewport()
    // Nothing written later may leave ahead of the message that was cancelled.
    await expect(queue.getByRole('status')).toHaveText('Queue Paused')
    await page.screenshot({ path: info.outputPath('upload-cancelled.png'), scale: 'css' })
    expect(sent()).toHaveLength(0)
    release?.()
    await page.evaluate(() => window.hq.rpc('jasper', 'profiles.describe', { name: 'jasper' }))
    expect(uploaded()).toEqual(['One.txt', 'Two.txt'])
    expect(sent()).toHaveLength(0)
    await row.getByRole('button', { name: 'Retry', exact: true }).press('Enter')
    await expect.poll(() => sent().length).toBe(1)
    expect(uploaded()).toEqual(['One.txt', 'Two.txt', 'Two.txt', 'Three.txt'])
    await expect(cancel).toHaveCount(0)
    await expect(row).toHaveCount(0)
    await expect(queue).toContainText('Newer draft')
    server.complete('jasper', 'All three look right.')
    await queue.getByRole('button', { name: 'Resume' }).click()
    await expect.poll(() => sent().length).toBe(2)
    expect(sent()[0].params.text).toContain('Read these three')
    expect(sent()[1].params.text).toBe('Newer draft')
    await expect(queue).toHaveCount(0)
  } finally {
    release?.()
  }
})

test('a full v1 chat draft keeps all 16 files in order across relaunch and refuses a seventeenth', async ({
  hq: { page, server, relaunch },
}) => {
  await jasper(page)
  const names = Array.from({ length: 16 }, (_, i) => 'Swatch-' + (i + 1) + '.txt')
  const input = page.locator('#composer')
  await input.fill('Read the whole set')
  const paste = (items: string[]) =>
    input.evaluate((el, files) => {
      const data = new DataTransfer()
      for (const name of files) data.items.add(new File([name], name))
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
    }, items)
  await paste(names)
  await expect.poll(() => stagedNames(page)).toEqual(names)
  await paste(['Extra.txt'])
  await expect(page.getByText('Attach up to 16 files at a time.', { exact: true })).toBeVisible()
  await expect.poll(() => stagedNames(page)).toEqual(names)
  const next = await relaunch()
  await expect(next.page.locator('#composer')).toHaveValue('Read the whole set')
  await expect(next.page.locator('.attachment-tray .file-chip strong')).toHaveText(names)
  await next.page.locator('#composer').press('Enter')
  await expect.poll(() => server.calls.filter((c) => c.method === 'prompt.submit').length).toBe(1)
  expect(server.calls.filter((c) => c.method === 'file.attach').map((c) => c.params.name)).toEqual(names)
  await expect.poll(() => stagedNames(next.page)).toEqual([])
})
