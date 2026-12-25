import type { ElectronApplication, Page } from '@playwright/test'
import { expect, Fixture, jasper, test } from './support/fixture'
import { studioFiles } from './support/remote-library'
import { base, installStudio } from './support/studio'

test.use({ withWorkspace: true })
type Slow = typeof globalThis & {
  sent?: ReadableStreamDefaultController<Uint8Array>
  asked: number
  stopped: number
}

/** /Studio/Oak.pdf arrives only as the test sends it. */
const slowly = (app: ElectronApplication, base: string) =>
  app.evaluate((_, base) => {
    const state = globalThis as Slow
    state.asked = state.stopped = 0
    const next = globalThis.fetch
    globalThis.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input)
      if (url.origin !== base || url.searchParams.get('path') !== '/Studio/Oak.pdf') return next(input, init)
      if (url.pathname === '/api/fs/stat')
        return Response.json({ size: 1000, stamp: 'one', path: '/Studio/Oak.pdf' })
      if (url.pathname !== '/api/fs/download') return new Response(null, { status: 404 })
      state.asked++
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          state.sent = controller
        },
      })
      init?.signal?.addEventListener('abort', () => {
        state.stopped++
        state.sent?.error(new DOMException('Aborted', 'AbortError'))
      })
      return new Response(body, { headers: { 'content-length': '1000' } })
    }
  }, base)
const send = (app: ElectronApplication, bytes: number) =>
  app.evaluate((_, bytes) => (globalThis as Slow).sent!.enqueue(new Uint8Array(bytes)), bytes)
const counts = (app: ElectronApplication) =>
  app.evaluate(() => [(globalThis as Slow).asked, (globalThis as Slow).stopped])

test('a large gateway file shows how far it is and can be cancelled', async ({ hq: { app, page } }, info) => {
  const studio = new Fixture()
  try {
    const message = studio.threads.get('jasper-main')!.at(-1)!
    message.text = message.content = '[Oak](/Studio/Oak.pdf)'
    await installStudio(app, studio)
    await studioFiles(app, base)
    await slowly(app, base)
    await jasper(page)
    await page.evaluate((address) => window.hq.call('gatewayAdd', { address, name: 'Studio' }), base)
    await expect.poll(() => app.windows().length).toBe(2)
    const remote: Page = app.windows().find((w) => w !== page)!
    await jasper(remote)
    await remote.locator('.chat').getByRole('link', { name: 'Oak' }).click()
    const dialog = remote.locator('.file-dialog')
    await expect.poll(() => counts(app)).toEqual([1, 0])
    await send(app, 400)
    await expect(dialog.getByRole('status').filter({ hasText: 'Downloading…' })).toContainText('40%')
    await remote.screenshot({ path: info.outputPath('downloading.png') })
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog.getByRole('alert')).toContainText('Cancelled')
    await expect.poll(() => counts(app)).toEqual([1, 1])
    await dialog.getByRole('button', { name: 'Try again' }).click()
    await expect.poll(() => counts(app)).toEqual([2, 1])
    // Closing the viewer stops the download too.
    await remote.keyboard.press('Escape')
    await expect.poll(() => counts(app)).toEqual([2, 2])

    // Only the Mac has the system Share menu.
    if (process.platform === 'darwin') {
    // A share from the menu has no page of its own, so a small bar follows it.
    await remote.locator('.chat').getByRole('link', { name: 'Oak' }).click({ button: 'right' })
    await remote.getByRole('menuitem', { name: 'Share…' }).click()
    await expect.poll(() => counts(app)).toEqual([3, 2])
    await send(app, 250)
    const bar = remote.getByRole('status').filter({ hasText: 'Downloading Oak.pdf…' })
    await expect(bar).toContainText('25%')
    await remote.screenshot({ path: info.outputPath('bar.png') })
    await bar.getByRole('button', { name: 'Cancel' }).click()
    await expect(bar).toHaveCount(0)
    await expect.poll(() => counts(app)).toEqual([3, 3])
    await expect(remote.locator('.toast')).toHaveCount(0)
    }
    const [begun, stopped] = await counts(app)

    // Choosing where to save is not a download yet.
    await app.evaluate(({ dialog }) => {
      dialog.showSaveDialog = () =>
        new Promise((resolve) =>
          Object.assign(globalThis, { choose: () => resolve({ canceled: true, filePath: '' }) }),
        )
    })
    await remote.locator('.chat').getByRole('link', { name: 'Oak' }).click()
    await expect.poll(() => counts(app)).toEqual([begun + 1, stopped])
    await app.evaluate(() => (globalThis as Slow).sent!.enqueue(new Uint8Array(1000)))
    await app.evaluate(() => (globalThis as Slow).sent!.close())
    await dialog.getByRole('button', { name: 'Save a copy' }).click()
    await expect.poll(() => app.evaluate(() => 'choose' in globalThis)).toBe(true)
    await remote.evaluate(() => new Promise((resolve) => setTimeout(resolve, 900)))
    await expect(remote.getByText(/^Downloading/)).toHaveCount(0)
    await app.evaluate(() => (globalThis as unknown as { choose: () => void }).choose())
    expect(await counts(app)).toEqual([begun + 1, stopped])
  } finally {
    for (const socket of studio.gateway.clients) socket.terminate()
    studio.gateway.close()
  }
})
