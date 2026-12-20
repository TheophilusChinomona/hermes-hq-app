import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, Fixture, jasper, test } from './support/fixture'
import { base, installStudio } from './support/studio'

test.use({ withAgent: true })

const game = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<style>
body { background: #102738; color: white; font: 18px system-ui; text-align:center; margin:0; }
canvas { display: block; margin:auto; height: 54vh; max-width:100%; }
button { padding: 8px 18px; border-radius: 18px; background:#ffe699; color:#142332; font:inherit; }
</style></head><body><h2>Catch a star</h2><canvas width="300" height="200"></canvas>
<button onclick="catchStar()">Stars 0</button>
<script>
const sky = document.querySelector('canvas').getContext('2d')
let score = 0
function draw() {
  sky.clearRect(0,0,300,200)
  sky.fillStyle='#ffe699'
  sky.font='52px system-ui'
  sky.fillText('★', 110 + (score % 3) * 25, 105)
}
function catchStar() {
  document.querySelector('button').textContent = 'Stars ' + (++score)
  draw()
}
draw()
</script></body></html>`

test('an HTML reply plays only on request and keeps one running game through Expand and Escape', async ({
  hq: { page, server, dir, resize },
}, info) => {
  const path = join(dir, 'Stars.html')
  await writeFile(path, game)
  const message = server.threads.get('jasper-main')!.at(-1)!
  message.text = message.content = 'Try it here.\n::preview{file="' + path + '"}\nGood luck!'
  await jasper(page)
  await resize(520, 640)
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  const draft = page.locator('#composer')
  await draft.fill('Keep this draft')
  const iframe = page.locator('.bubble iframe[title="Interactive page · Stars.html"]')
  const run = page.getByRole('button', { name: 'Run in chat' })
  await expect(run).toBeVisible()
  await expect(iframe).toHaveCount(0)
  await run.press('Enter')
  await expect(iframe).toHaveAttribute('sandbox', 'allow-scripts')
  const button = iframe.contentFrame().getByRole('button')
  await expect(button).toHaveText('Stars 0')
  await button.click()
  await expect(button).toHaveText('Stars 1')
  const inline = await iframe.boundingBox()
  await page.screenshot({ path: info.outputPath('inline-light.png'), scale: 'css' })
  const expand = page.getByRole('button', { name: 'Expand', exact: true })
  await expand.press('Enter')
  await expect(page.getByRole('dialog', { name: 'Stars.html' })).toBeVisible()
  await expect(button).toHaveText('Stars 1')
  expect((await iframe.boundingBox())!.width).toBeGreaterThan(inline!.width)
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await button.click()
  await expect(button).toHaveText('Stars 2')
  await page.screenshot({ path: info.outputPath('expanded-dark.png'), scale: 'css' })
  await page.keyboard.press('Escape')
  await expect(expand).toBeFocused()
  await expect(button).toHaveText('Stars 2')
  await expand.click()
  await page.getByRole('button', { name: 'Collapse', exact: true }).click()
  await expect(button).toHaveText('Stars 2')
  await page.getByRole('button', { name: 'Stop', exact: true }).click()
  await expect(iframe).toHaveCount(0)
  await expect(draft).toHaveValue('Keep this draft')
  await run.click()
  await expect(button).toHaveText('Stars 0')
  await page.getByRole('button', { name: 'Show sidebar' }).click()
  await page.locator('.bot-button[data-profile="atlas"]').click()
  await expect(iframe).toHaveCount(0)
  await page.getByRole('button', { name: 'Show sidebar' }).click()
  await page.locator('.bot-button[data-profile="jasper"]').click()
  await expect(iframe).toHaveCount(0)
  await expect(draft).toHaveValue('Keep this draft')
  expect(server.calls.filter((c) => c.method === 'prompt.submit')).toEqual([])
})

test('the live page has an opaque origin, no desktop bridge, storage, external requests or navigation', async ({
  hq: { page, server, dir },
}) => {
  const path = join(dir, 'Sample.htm')
  await writeFile(
    path,
    `<button>Check</button><script>
    const result = [typeof window.hq, typeof require, typeof RTCPeerConnection, self.origin]
    try { result.push(parent.document.title) } catch { result.push('blocked') }
    try { localStorage.setItem('key', 'data') } catch { result.push('blocked') }
    fetch('https://example.invalid/score').catch(() => {
      document.querySelector('button').textContent = result.join(' ') + ' offline'
    })
    document.querySelector('button').onclick = () => location.assign('https://example.invalid/move')
  </script>`,
  )
  const requests: string[] = []
  page.on('request', (request) => {
    if (request.url().startsWith('https://example.invalid/')) requests.push(request.url())
  })
  const message = server.threads.get('jasper-main')!.at(-1)!
  message.text = message.content = 'MEDIA: ' + path
  await jasper(page)
  await page.getByRole('button', { name: 'Run in chat' }).click()
  const button = page.frameLocator('.inline-page iframe').getByRole('button')
  await expect(button).toHaveText('undefined undefined undefined null blocked blocked offline')
  await button.click()
  await page.getByRole('button', { name: 'Restart', exact: true }).click()
  await expect(button).toHaveText('undefined undefined undefined null blocked blocked offline')
  await page.getByRole('button', { name: 'Stop', exact: true }).click()
  expect(requests).toEqual([])
  // Electron reports the intentional CSP rejection on the app console.
  for (const error of server.errors.splice(0))
    expect(error).toMatch(/Content Security Policy|example\.invalid/i)
})

test('only complete HTML documents in Bot code blocks offer to run and the source stays available', async ({
  hq: { page, server },
}) => {
  const message = server.threads.get('jasper-main')!.at(-1)!
  message.text = message.content = [
    '~~~html',
    '<button>Example</button>',
    '~~~',
    '',
    '~~~html',
    game,
    '~~~',
  ].join('\n')
  await jasper(page)
  const run = page.getByRole('button', { name: 'Run in chat' })
  await expect(run).toHaveCount(1)
  await expect(page.locator('.inline-page iframe')).toHaveCount(0)
  await run.click()
  const button = page.frameLocator('.inline-page iframe').getByRole('button')
  await button.click()
  await expect(button).toHaveText('Stars 1')
  await expect(page.locator('.code-block').last()).toContainText('function catchStar')
})

test('an oversized page stays closed and can be retried with large text at compact width', async ({
  hq: { page, server, dir, resize },
}, info) => {
  const path = join(dir, 'Constellations and shooting stars.html')
  await writeFile(path, game.padEnd(2 * 1024 * 1024))
  const message = server.threads.get('jasper-main')!.at(-1)!
  message.text = message.content = '::preview{file="' + path + '"}'
  await page.addInitScript(() => {
    if (window !== window.top) return
    const prefs = JSON.parse(localStorage.getItem('hq.settings') || '{}')
    prefs.interfaceStyle = { ...prefs.interfaceStyle, scale: 'largest' }
    localStorage.setItem('hq.settings', JSON.stringify(prefs))
  })
  await page.reload()
  await jasper(page)
  await resize(520, 500)
  const cdp = await page.context().newCDPSession(page)
  try {
    await cdp.send('Emulation.setEmulatedMedia', {
      features: [
        { name: 'prefers-contrast', value: 'more' },
        { name: 'prefers-color-scheme', value: 'dark' },
        { name: 'prefers-reduced-transparency', value: 'reduce' },
        { name: 'prefers-reduced-motion', value: 'reduce' },
      ],
    })
    await expect(page.locator('html')).toHaveAttribute('data-contrast', 'high')
    await expect(page.locator('html')).toHaveAttribute('data-ui-scale', 'largest')
    const run = page.getByRole('button', { name: 'Run in chat' })
    await expect(run).toBeInViewport({ ratio: 1 })
    await run.press('Space')
    await expect(page.locator('.inline-attachment [role=alert]')).toContainText('under 2 MB')
    await expect(page.locator('.inline-page iframe')).toHaveCount(0)
    await page.screenshot({ path: info.outputPath('large-text-error.png'), scale: 'css' })
    await page.getByRole('button', { name: 'Stop', exact: true }).press('Space')
    await writeFile(path, game)
    await run.press('Space')
    await expect(page.frameLocator('.inline-page iframe').getByRole('button')).toHaveText('Stars 0')
    await page.screenshot({ path: info.outputPath('large-text-retry.png'), scale: 'css' })
    await expect(page.getByRole('button', { name: 'Expand', exact: true })).toBeInViewport({ ratio: 1 })
    const overflow = await page
      .locator('.inline-attachment')
      .evaluate((el) => el.scrollWidth - el.clientWidth)
    expect(overflow).toBeLessThanOrEqual(1)
  } finally {
    await cdp.detach()
  }
})

test('a gateway page waits for Run and reads the original chat once without exposing credentials', async ({
  hq: { app, page },
}) => {
  const studio = new Fixture()
  const path = '/work/stars.html'
  type State = typeof globalThis & { studioAttempts: number; reads: string[] }
  try {
    await installStudio(app, studio)
    await app.evaluate(
      ({}, { base, game }) => {
        const state = globalThis as State
        state.studioAttempts = 1
        state.reads = []
        const next = globalThis.fetch
        globalThis.fetch = (input, init) => {
          const url = new URL(input instanceof Request ? input.url : input)
          if (url.origin !== base || url.pathname !== '/api/fs/read-text') return next(input, init)
          state.reads.push(
            ['profile', 'session_id', 'path'].map((name) => url.searchParams.get(name)).join(' '),
          )
          return Promise.resolve(Response.json({ text: game }))
        }
      },
      { base, game },
    )
    const message = studio.threads.get('jasper-main')!.at(-1)!
    message.text = message.content = 'MEDIA: ' + path
    await page.evaluate((address) => window.hq.call('gatewayAdd', { address, name: 'Studio' }), base)
    await expect.poll(() => app.windows().length).toBe(2)
    const remote = app.windows().find((w) => w !== page)!
    await remote.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
    await jasper(remote)
    const run = remote.getByRole('button', { name: 'Run in chat' })
    await expect(run).toBeVisible()
    const reads = () => app.evaluate(() => (globalThis as State).reads)
    expect(await reads()).toEqual([])
    await run.click()
    const button = remote.frameLocator('.inline-page iframe').getByRole('button')
    await expect(button).toHaveText('Stars 0')
    await button.click()
    await expect(button).toHaveText('Stars 1')
    await remote.getByRole('button', { name: 'Expand', exact: true }).click()
    await expect(button).toHaveText('Stars 1')
    expect(await reads()).toEqual(['jasper jasper-main ' + path])
    expect(studio.calls.some((c) => c.method === 'prompt.submit')).toBe(false)
  } finally {
    for (const socket of studio.gateway.clients) socket.terminate()
    studio.gateway.close()
  }
})
