import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test, expect, jasper } from './support/fixture'
import { wav } from '../src/shared/voiceMemo'

test.use({ withAgent: true })

test('an audio file plays under its own shape, and a bad one says so with Try Again', async ({
  hq: { page, server, dir },
}, info) => {
  const samples = Float32Array.from(
    { length: 16000 * 2 },
    (_, i) => (i < 16000 ? 0.05 : 0.8) * Math.sin(i / 8),
  )
  await writeFile(join(dir, 'Walk.wav'), Buffer.from(wav(samples)))
  await writeFile(join(dir, 'Broken.mp3'), 'not a sound')
  const message = server.threads.get('jasper-main')!.at(-1)!
  message.text = message.content = 'MEDIA: ' + join(dir, 'Walk.wav') + '\nMEDIA: ' + join(dir, 'Broken.mp3')
  await jasper(page)
  await page.getByRole('button', { name: 'Preview audio in chat' }).first().click()
  const player = page.locator('.audio-player')
  await expect(player).toContainText('64 KB · WAV audio')
  await expect(player.locator('time')).toHaveText('0:00 / 0:02')
  const bars = player.locator('.audio-shape i')
  await expect(bars).toHaveCount(44)
  const heights = await bars.evaluateAll((all) => all.map((bar) => bar.getBoundingClientRect().height))
  expect(heights[40]).toBeGreaterThan(heights[4] * 3)
  const position = player.getByRole('slider', { name: 'Position' })
  await position.fill('1.5')
  await expect(player.locator('time')).toHaveText('0:01 / 0:02')
  await expect(bars.nth(20)).toHaveAttribute('data-played', 'true')
  await expect(bars.nth(43)).not.toHaveAttribute('data-played', 'true')
  await player.locator('audio').evaluate((audio: HTMLAudioElement) => {
    audio.muted = true
  })
  await page.screenshot({ path: info.outputPath('audio-player.png') })
  await player.getByRole('button', { name: 'Play', exact: true }).click()
  await expect(player.getByRole('button', { name: 'Pause', exact: true })).toBeVisible()
  await expect(player.getByRole('button', { name: 'Play', exact: true })).toBeVisible()
  await expect(player.locator('time')).toHaveText('0:00 / 0:02')
  await page.getByRole('button', { name: 'Close audio preview' }).click()
  await page.getByRole('button', { name: 'Preview audio in chat' }).last().click()
  await expect(player.getByRole('alert')).toHaveText('Couldn’t load this recording.')
  await expect(player.getByRole('button', { name: 'Try Again', exact: true })).toBeVisible()
})

test('a video that is still arriving shows how much, and can be cancelled', async ({
  hq: { page, server, dir },
}, info) => {
  await writeFile(join(dir, 'Finish.webm'), await readFile(join('tests', 'support', 'swatches.webm')))
  const message = server.threads.get('jasper-main')!.at(-1)!
  message.text = message.content = 'MEDIA: ' + join(dir, 'Finish.webm')
  await jasper(page)
  // Hold the video before it can play, as a slow gateway does.
  await page.evaluate(() => {
    for (const name of ['canplay', 'canplaythrough', 'playing'])
      document.addEventListener(
        name,
        (event) => {
          if (document.documentElement.dataset.slow !== 'no') event.stopImmediatePropagation()
        },
        true,
      )
    Object.defineProperties(HTMLVideoElement.prototype, {
      buffered: { configurable: true, get: () => ({ length: 1, start: () => 0, end: () => 4 }) },
      duration: { configurable: true, get: () => 10 },
    })
  })
  const card = page.locator('.video-card')
  await card.getByRole('button', { name: 'Play video', exact: true }).click()
  await card.locator('video').evaluate((video) => video.dispatchEvent(new Event('progress')))
  const detail = card.locator('.video-card-open small')
  await expect(detail).toHaveText('Downloading… 40%')
  await page.screenshot({ path: info.outputPath('video-arriving.png') })
  await card.getByRole('button', { name: 'Cancel video download', exact: true }).click()
  await expect(card.locator('video')).toHaveCount(0)
  await expect(detail).not.toContainText('Downloading')
  await page.evaluate(() => {
    document.documentElement.dataset.slow = 'no'
  })
  await card.getByRole('button', { name: /^(Play video|Download and play video)$/ }).click()
  await expect(card.getByRole('button', { name: 'Cancel video download', exact: true })).toHaveCount(0)
  await expect(card.locator('video')).toHaveJSProperty('controls', true)
})
