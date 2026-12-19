import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, Fixture, jasper, test } from './support/fixture'
import { base, installStudio } from './support/studio'

test.use({ withAgent: true })

const picture = (page: Page, width: number, height: number, color: string) =>
  page.evaluate(
    ([width, height, color]) => {
      const canvas = document.createElement('canvas')
      canvas.width = width as number
      canvas.height = height as number
      const paint = canvas.getContext('2d')!
      paint.fillStyle = color as string
      paint.fillRect(0, 0, canvas.width, canvas.height)
      return canvas.toDataURL('image/png').split(',')[1]
    },
    [width, height, color],
  )
const reply = (root: string) =>
  [
    '**The sample page is ready.**',
    'MEDIA:' + root + '/desktop.png',
    '**Open the page:**',
    'MEDIA:' + root + '/index.html',
    '**Mobile preview:**',
    'MEDIA:' + root + '/phone.png',
    'Both sizes have been checked.',
  ].join('\n\n')
// Read the reply from top to bottom, as a person sees it.
const order = (page: Page) =>
  page
    .locator('.message.assistant')
    .last()
    .locator('.markdown > *')
    .evaluateAll((nodes) =>
      nodes
        .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)
        .map((n) => n.querySelector('.file-chip strong')?.textContent || n.querySelector('img')?.alt || n.textContent),
    )
const expected = [
  'The sample page is ready.',
  'desktop.png',
  'Open the page:',
  'index.html',
  'Mobile preview:',
  'phone.png',
  'Both sizes have been checked.',
]

test('pictures appear under their own headings while a page and an outside picture wait for a click', async ({
  hq: { page, server, dir, resize },
}, info) => {
  const root = join(dir, '.hermes/profiles/jasper')
  await writeFile(join(root, 'desktop.png'), Buffer.from(await picture(page, 1280, 800, '#4d7c8a'), 'base64'))
  await writeFile(join(root, 'phone.png'), Buffer.from(await picture(page, 390, 844, '#7a5c3e'), 'base64'))
  await writeFile(join(root, 'index.html'), '<h1>Sample</h1>')
  const outside = join(dir, 'Outside.png')
  await writeFile(outside, Buffer.from(await picture(page, 240, 160, '#884444'), 'base64'))
  const message = server.threads.get('jasper-main')!.at(-1)!
  message.text = message.content = reply(root)
  await jasper(page)
  const bubble = page.locator('.message.assistant').last()
  await expect(bubble.locator('.photo-tile img')).toHaveCount(2)
  expect(await order(page)).toEqual(expected)
  await expect(bubble.locator('iframe')).toHaveCount(0)
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await page.screenshot({ path: info.outputPath('reply-' + colorScheme + '.png'), scale: 'css' })
  }
  await resize(520, 500)
  await expect
    .poll(() => bubble.evaluate((el) => el.scrollWidth - el.clientWidth))
    .toBeLessThanOrEqual(0)
  await page.screenshot({ path: info.outputPath('reply-small.png'), scale: 'css' })
  await bubble.getByRole('button', { name: 'Open phone.png' }).press('Enter')
  await expect(page.locator('.file-dialog')).toContainText('2 of 2')
  await page.keyboard.press('Escape')
  // Keep the explicit choice for a file outside the Bot's folder.
  message.text = message.content = 'Here it is.\n\nMEDIA:' + outside
  await page.reload()
  await expect(bubble.locator('.file-chip strong')).toHaveText(['Outside.png'])
  await expect(bubble.locator('img')).toHaveCount(0)
  await bubble.getByRole('button', { name: 'Preview image in chat' }).press('Enter')
  await expect(bubble.locator('.inline-attachment-content img')).toBeVisible()
  expect(server.errors).toEqual([])
})

async function studioPictures(app: ElectronApplication, data: Record<string, string>) {
  await app.evaluate(
    ({}, { base, data }) => {
      const state = globalThis as typeof globalThis & { studioAttempts: number; reads: string[] }
      state.studioAttempts = 1
      state.reads = []
      const next = globalThis.fetch
      globalThis.fetch = async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input)
        if (url.origin !== base || !['/api/fs/stat', '/api/fs/download'].includes(url.pathname))
          return next(input, init)
        const query = url.searchParams
        const path = query.get('path') || ''
        state.reads.push(url.pathname + ' ' + path)
        if (
          new Headers(init?.headers).get('authorization') !== 'Bearer fixture-access' ||
          query.get('profile') !== 'jasper' ||
          query.get('session_id') !== 'jasper-main' ||
          !data[path]
        )
          return new Response(null, { status: 404 })
        const bytes = Buffer.from(data[path], 'base64')
        return url.pathname.endsWith('stat')
          ? Response.json({ size: bytes.length, stamp: '1', mtimeMs: 1, path })
          : new Response(bytes)
      }
    },
    { base, data },
  )
}

test('a remote Bot’s pictures load from its gateway and a missing one keeps its file chip', async ({
  hq: { app, page },
}, info) => {
  const studio = new Fixture()
  try {
    const root = '/Studio/work'
    await installStudio(app, studio)
    await studioPictures(app, { [root + '/desktop.png']: await picture(page, 1280, 800, '#4d7c8a') })
    const message = studio.threads.get('jasper-main')!.at(-1)!
    message.text = message.content = reply(root)
    await page.evaluate((address) => window.hq.call('gatewayAdd', { address, name: 'Studio' }), base)
    await expect.poll(() => app.windows().length).toBe(2)
    const remote = app.windows().find((w) => w !== page)!
    await jasper(remote)
    const bubble = remote.locator('.message.assistant').last()
    await expect(bubble.getByRole('button', { name: 'Open desktop.png' }).locator('img')).toBeVisible()
    await expect(bubble.locator('.file-chip').filter({ hasText: 'phone.png' })).toBeVisible()
    expect(await order(remote)).toEqual(expected)
    const reads = await app.evaluate(() => (globalThis as typeof globalThis & { reads: string[] }).reads)
    expect(reads.some((r) => r.includes('index.html'))).toBe(false)
    await remote.screenshot({ path: info.outputPath('remote-reply.png'), scale: 'css' })
  } finally {
    for (const socket of studio.gateway.clients) socket.terminate()
    studio.gateway.close()
  }
})

test('a local user picture keeps the chip size and focus while decoding, including broken images', async ({
  hq: { page, server, dir, resize },
}) => {
  const cache = async (name: string, data: Buffer) => {
    const hash = createHash('sha256').update(data).digest('hex')
    const root = join(dir, '.hermes/profiles/jasper/cache/documents/native-inputs', hash)
    await mkdir(root, { recursive: true })
    await writeFile(join(root, name), data)
    return join(root, name)
  }
  const png = await picture(page, 96, 160, '#4d7c8a')
  const good = await cache('sample.png', Buffer.from(png, 'base64'))
  const bad = await cache('broken.png', Buffer.from('not a PNG'))
  const message = server.threads.get('jasper-main')!.at(-2)!
  message.text = message.content = 'Samples\n@image:' + bad + '\n@image:' + good
  await page.evaluate(data => {
    const decode = HTMLImageElement.prototype.decode
    const gate = new Promise<void>(release => window.addEventListener('allow-picture', () => release(), { once: true }))
    HTMLImageElement.prototype.decode = async function () {
      if (this.src === 'data:image/png;base64,' + data) {
        document.documentElement.dataset.decoding = 'sample'
        await gate
      }
      return decode.call(this)
    }
  }, png)
  await jasper(page)
  await expect(page.locator('html')).toHaveAttribute('data-decoding', 'sample')
  const bubble = page.locator('.message.user').last()
  const open = bubble.getByRole('button', { name: 'Open sample.png' })
  await expect(open.locator('.file-chip')).toBeVisible()
  await expect(bubble.getByRole('button', { name: 'Open broken.png' }).locator('.file-chip')).toBeVisible()
  await page.locator('#composer').fill('Keep the new draft')
  await open.focus()
  const size = () => open.evaluate(el => [el.clientWidth, el.clientHeight])
  const before = await size()
  await page.evaluate(() => window.dispatchEvent(new Event('allow-picture')))
  await expect(open.locator('img')).toBeVisible()
  expect(await size()).toEqual(before)
  await expect(open).toBeFocused()
  await resize(520, 500)
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await expect.poll(() => bubble.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
  }
  await open.press('Enter')
  await expect(page.locator('.file-dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('#composer')).toHaveValue('Keep the new draft')
})

for (const focus of [false, true]) test('delayed delivered picture keeps ' +
  (focus ? 'the working preview control until focus leaves' : 'text below it at the same reading position'), async ({
  hq: { page, server, dir },
}) => {
  const file = join(dir, '.hermes/profiles/jasper/delayed.png')
  const png = await picture(page, 1280, 800, '#456789')
  await writeFile(file, Buffer.from(png, 'base64'))
  const message = server.threads.get('jasper-main')!.at(-1)!
  const lines = Array.from({ length: 72 }, (_, i) => 'Reading paragraph ' + i + '.')
  message.text = message.content = ['A sample', 'MEDIA:' + file, ...lines].join('\n\n')
  await page.evaluate(data => {
    const decode = HTMLImageElement.prototype.decode
    const gate = new Promise<void>(release => window.addEventListener('deliver-picture', () => release(), { once: true }))
    HTMLImageElement.prototype.decode = async function () {
      if (this.src === 'data:image/png;base64,' + data) {
        document.documentElement.dataset.delivery = 'pending'
        await gate
        await decode.call(this)
        document.documentElement.dataset.delivery = 'decoded'
      } else await decode.call(this)
    }
  }, png)
  await jasper(page)
  const pane = page.getByRole('log', { name: 'Messages' })
  const bubble = pane.locator('.message.assistant').last()
  const chip = bubble.locator('.file-chip')
  const composer = page.locator('#composer')
  await composer.fill('Keep writing')
  const settle = () => page.evaluate(() => new Promise<void>(done =>
    requestAnimationFrame(() => requestAnimationFrame(() => done()))))
  await settle()
  await chip.evaluate(el => {
    const log = el.closest('.transcript')!
    log.scrollTop += el.getBoundingClientRect().bottom - log.getBoundingClientRect().top + 280
  })
  await settle()
  await expect(chip).not.toBeInViewport()
  await expect(page.locator('html')).toHaveAttribute('data-delivery', 'pending')
  const preview = bubble.getByRole('button', { name: 'Preview image in chat' })
  if (focus) {
    await preview.scrollIntoViewIfNeeded()
    await preview.focus()
  }
  const paragraph = bubble.getByText(lines[10], { exact: true })
  const top = (await paragraph.boundingBox())!.y
  if (!focus) await expect(paragraph).toBeInViewport()
  await page.evaluate(() => window.dispatchEvent(new Event('deliver-picture')))
  await expect(page.locator('html')).toHaveAttribute('data-delivery', 'decoded')
  await settle()
  if (focus) {
    await expect(preview).toBeFocused()
    await preview.press('Enter')
    await expect(bubble.locator('.inline-attachment-content img')).toBeVisible()
    await composer.focus()
    await expect(bubble.locator('.inline-attachment-content img')).toBeVisible()
    await bubble.getByRole('button', { name: 'Close image preview' }).press('Enter')
    await composer.focus()
  }
  await expect(bubble.locator('.photo-tile img')).toBeAttached()
  await settle()
  if (!focus) expect(Math.abs((await paragraph.boundingBox())!.y - top)).toBeLessThan(2)
  await expect(composer).toBeFocused()
  await expect(composer).toHaveValue('Keep writing')
})

test('a login change retires a delivered picture even during an expanded preview', async ({
  hq: { page, server, dir },
}) => {
  const path = join(dir, '.hermes/profiles/jasper/edition.png')
  const original = await picture(page, 300, 200, '#345678')
  const replacement = await picture(page, 240, 220, '#987654')
  await writeFile(path, Buffer.from(original, 'base64'))
  const message = server.threads.get('jasper-main')!.at(-1)!
  message.text = message.content = 'MEDIA:' + path
  await page.evaluate((original) => {
    const decode = HTMLImageElement.prototype.decode
    const gate = new Promise<void>(release => window.addEventListener('retire', () => release(), { once: true }))
    HTMLImageElement.prototype.decode = async function () {
      if (this.src.endsWith(original)) {
        document.documentElement.dataset.preview = 'started'
        await gate
      }
      return decode.call(this)
    }
  }, original)
  await jasper(page)
  await expect(page.locator('html')).toHaveAttribute('data-preview', 'started')
  const bubble = page.locator('.message.assistant').last()
  await bubble.getByRole('button', { name: 'Preview image in chat' }).press('Enter')
  await expect(bubble.locator('.inline-attachment-content img')).toBeVisible()
  await page.locator('#composer').fill('Owned by the active chat')
  await writeFile(path, Buffer.from(replacement, 'base64'))
  server.send('jasper', 'jasper-main', 'accounts.changed', {})
  await expect(bubble.locator('.inline-attachment-content')).toHaveCount(0)
  await expect(bubble.locator('.photo-tile img')).toHaveAttribute('src', 'data:image/png;base64,' + replacement)
  await page.evaluate(() => window.dispatchEvent(new Event('retire')))
  await expect(page.locator('#composer')).toBeFocused()
  await expect(page.locator('#composer')).toHaveValue('Owned by the active chat')
  await expect(bubble.locator('.photo-tile img')).toHaveAttribute('src', 'data:image/png;base64,' + replacement)
})
