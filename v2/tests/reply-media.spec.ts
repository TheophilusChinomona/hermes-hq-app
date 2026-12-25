import { base, installStudio } from './support/studio'
import { expect, Fixture, jasper, test } from './support/fixture'

type PhotoHost = typeof globalThis & { studioAttempts: number; photoReads: string[] }

test('a picture from a connected gateway loads in its reply with that chat’s access, live and from history', async ({
  hq: { app, page },
}, info) => {
  const studio = new Fixture()
  const desktop = '/Studio/site/desktop.png'
  const phone = '/Studio/site/phone.png'
  const earlier = '/Studio/site/earlier.png'
  const gone = '/Studio/site/gone.png'
  try {
    const [wide, tall] = await page.evaluate(() =>
      [
        [480, 300],
        [195, 422],
      ].map(([width, height]) => {
        const canvas = Object.assign(document.createElement('canvas'), { width, height })
        const paint = canvas.getContext('2d')!
        paint.fillStyle = '#356a78'
        paint.fillRect(0, 0, width, height)
        return canvas.toDataURL().split(',')[1]
      }),
    )
    await installStudio(app, studio)
    await app.evaluate(
      ({}, { base, photos }) => {
        const state = globalThis as PhotoHost
        state.studioAttempts = 1
        state.photoReads = []
        const next = globalThis.fetch
        globalThis.fetch = async (input, init) => {
          const url = new URL(input instanceof Request ? input.url : input)
          if (url.origin !== base || !['/api/fs/stat', '/api/fs/download'].includes(url.pathname)) return next(input, init)
          const q = url.searchParams
          const path = q.get('path')!
          state.photoReads.push([q.get('profile'), q.get('session_id'), path].join(' '))
          if (new Headers(init?.headers).get('authorization') !== 'Bearer fixture-access' || !photos[path])
            return new Response(null, { status: 404 })
          const bytes = Buffer.from(photos[path], 'base64')
          return url.pathname === '/api/fs/stat'
            ? Response.json({ size: bytes.length, stamp: '1', mtimeMs: 1, path })
            : new Response(bytes)
        }
      },
      { base, photos: { [desktop]: wide, [phone]: tall, [earlier]: wide } as Record<string, string> },
    )
    const message = studio.threads.get('jasper-main')!.at(-1)!
    message.text = message.content =
      'The first design is ready.\n\nMEDIA:' + desktop + '\n\nMobile:\n\nMEDIA:' + phone + '\n\nMEDIA:' + gone
    await page.evaluate((address) => window.hq.call('gatewayAdd', { address, name: 'Studio' }), base)
    await expect.poll(() => app.windows().length).toBe(2)
    const remote = app.windows().find((w) => w !== page)!
    await jasper(remote)
    const reply = remote.locator('.message.assistant').last()
    const widths = () =>
      reply
        .locator('.photo-tile img')
        .evaluateAll((all) => all.map((el) => (el as HTMLImageElement).naturalWidth))
    await expect.poll(widths).toEqual([480, 195])
    await expect(reply.locator('.file-chip strong')).toHaveText(['gone.png'])
    await remote.screenshot({ path: info.outputPath('gateway-reply.png'), scale: 'css' })
    studio.send('jasper', 'jasper-main', 'message.start', {}, 'photo')
    const text = [
      'MEDIA:' + earlier,
      ...Array.from({ length: 90 }, (_, i) => 'Design note ' + i + '.'),
      'Again:',
      'MEDIA:' + phone,
      'MEDIA:/Studio/site/page.html',
      'MEDIA:/Studio/site/demo.mp4',
      'MEDIA:/Studio/site/note.mp3',
    ].join('\n\n')
    studio.send('jasper', 'jasper-main', 'message.complete', { text }, 'photo')
    await expect(reply).toContainText('Again:')
    await expect.poll(widths).toEqual([195])
    const distant = reply.locator('.file-chip').filter({ hasText: 'earlier.png' })
    await expect(distant).toBeAttached()
    await expect(distant).not.toBeInViewport()
    const before = await app.evaluate(() => (globalThis as PhotoHost).photoReads)
    expect(before.some((read) => read.endsWith(earlier))).toBe(false)
    await distant.scrollIntoViewIfNeeded()
    await expect.poll(widths).toEqual([480, 195])
    const video = reply.locator('.video-card').filter({ hasText: 'demo.mp4' })
    await video.scrollIntoViewIfNeeded()
    await expect(video).toBeInViewport()
    const reads = await app.evaluate(() => (globalThis as PhotoHost).photoReads)
    expect(new Set(reads)).toEqual(
      new Set([desktop, phone, gone, earlier].map((path) => 'jasper jasper-main ' + path)),
    )
    await video.locator('button').first().click()
    await expect.poll(() => app.evaluate(() => (globalThis as PhotoHost).photoReads.some((read) => read.endsWith('demo.mp4')))).toBe(true)
    await expect(video.locator('.video-card-open small')).toHaveText('Video · not on your gateway')
    await expect(video.getByRole('button', { name: 'Play video', exact: true })).toHaveCount(0)
    expect(studio.calls.some((c) => c.method === 'prompt.submit')).toBe(false)
  } finally {
    for (const socket of studio.gateway.clients) socket.terminate()
    studio.gateway.close()
  }
})
