import { base, installStudio } from './support/studio'
import { expect, Fixture, jasper, test } from './support/fixture'
import { fakeInput } from './support/fake-input'
import { readWave } from '../src/shared/voiceMemo'
import type { ElectronApplication } from '@playwright/test'

type VoiceHost = typeof globalThis & {
  studioAttempts: number
  studioVoice: { transcription: string[]; ranges: number; errors: string[]; received?: string }
}

// The RPC fixture owns the upload. Its HTTP fixture can serve only those bytes,
// under the original remote Bot and session, via the normal media range reader.
async function voiceHost(app: ElectronApplication, path: string) {
  await app.evaluate(
    ({}, { base, path }) => {
      const state = globalThis as VoiceHost
      state.studioAttempts = 1
      state.studioVoice = { transcription: [], ranges: 0, errors: [] }
      const next = globalThis.fetch
      globalThis.fetch = async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input)
        if (
          url.origin !== base ||
          !['/api/audio/transcribe', '/api/fs/stat', '/api/fs/download'].includes(url.pathname)
        )
          return next(input, init)
        const bad = (part: string) => {
          state.studioVoice.errors.push(part)
          return new Response(null, { status: 400 })
        }
        const headers = new Headers(init?.headers)
        if (
          headers.get('authorization') !== 'Bearer fixture-access' ||
          url.searchParams.get('profile') !== 'jasper'
        )
          return bad('account')
        if (url.pathname === '/api/audio/transcribe') {
          const body = JSON.parse(String(init?.body))
          if (body.mime_type !== 'audio/wav' || init?.method !== 'POST') return bad('speech')
          state.studioVoice.transcription.push(body.data_url)
          return Response.json({ transcript: 'Original sample.' })
        }
        if (
          url.searchParams.get('path') !== path ||
          url.searchParams.get('session_id') !== 'jasper-main' ||
          !state.studioVoice.received
        )
          return bad('file')
        const audio = Buffer.from(state.studioVoice.received.split(',')[1], 'base64')
        if (url.pathname === '/api/fs/stat')
          return Response.json({ size: audio.length, stamp: 'stored-1', path })
        const range = /^bytes=(\d+)-(\d+)$/.exec(headers.get('range') || '')
        if (!range || +range[1] > +range[2] || +range[2] >= audio.length) return bad('range')
        const part = audio.subarray(+range[1], +range[2] + 1)
        state.studioVoice.ranges++
        return new Response(part, {
          status: 206,
          headers: {
            'content-length': String(part.length),
            'content-range': 'bytes ' + range[1] + '-' + range[2] + '/' + audio.length,
          },
        })
      }
    },
    { base, path },
  )
}

test('A remote memo retries the failed upload without a duplicate turn and streams its own saved WAV', async ({
  hq: { app, page, server },
}, info) => {
  const studio = new Fixture()
  const path = '/Studio/attachments/voice-memo.wav'
  const requests = (method: string) => studio.calls.filter((c) => c.method === method)
  try {
    const answer = studio.answer.bind(studio)
    studio.answer = (profile, method, params) => {
      if (method !== 'file.attach') return answer(profile, method, params)
      if (requests('file.attach').length === 1) throw Error('Sample upload interrupted')
      return app
        .evaluate(({}, audio) => {
          ;(globalThis as VoiceHost).studioVoice.received = audio
        }, params.data_url)
        .then(() => ({ attached: true, path, ref_text: '@file:' + path }))
    }
    await installStudio(app, studio)
    await voiceHost(app, path)
    await jasper(page)
    await page.locator('#composer').fill('Private local draft')
    await page.evaluate((address) => window.hq.call('gatewayAdd', { address, name: 'Studio' }), base)
    await expect.poll(() => app.windows().length).toBe(2)
    const remote = app.windows().find((w) => w !== page)!
    await jasper(remote)
    const button = (name: string) => remote.getByRole('button', { name, exact: true })
    const memo = remote.getByRole('menuitem', { name: 'Voice memo', exact: true })
    await button('Composer actions').click()
    await expect(remote.getByRole('menuitem', { name: 'Add files' })).toBeVisible()
    await expect(memo).toHaveCount(0)
    await remote.keyboard.press('Escape')
    await button('Settings').click()
    const settings = remote.getByRole('dialog', { name: 'Settings', exact: true })
    await settings.getByRole('navigation').getByRole('button', { name: 'Read aloud', exact: true }).click()
    await settings.getByRole('switch', { name: 'Gateway transcription' }).click()
    await remote.keyboard.press('Escape')
    await expect(settings).toBeHidden()
    await fakeInput(remote)
    await remote.locator('#composer').fill('Compare these tones.')
    await button('Composer actions').click()
    await memo.click()
    await button('Record voice memo').click()
    await expect(remote.getByRole('dialog', { name: 'Voice memo' }).locator('time')).toHaveText(/0:0[1-9]/)
    await button('Stop recording').click()
    await expect(remote.locator('html')).toHaveAttribute('data-live', '0')
    await button('Transcribe memo').click()
    const words = remote.getByRole('textbox', { name: 'Transcript', exact: true })
    await expect(words).toHaveValue('Original sample.')
    await words.fill('Second take.')
    await button('Add to draft').click()
    await expect(remote.locator('.attachment-tray .memo-playback')).toBeVisible()
    expect(requests('file.attach')).toHaveLength(0)
    await button('Send message').click()
    const retry = remote.locator('.delivery').getByRole('button', { name: 'Retry', exact: true })
    await expect(retry).toBeVisible()
    await expect(remote.locator('.delivery').getByRole('alert')).toHaveText('Sample upload interrupted')
    await expect(remote.locator('.memo-playback [role="status"]')).toHaveText('Upload failed')
    await expect(remote.locator('.toast')).toHaveCount(0)
    expect(requests('prompt.submit')).toHaveLength(0)
    const resize = async (width: number, height: number) => {
      const window = await app.browserWindow(remote)
      try {
        await window.evaluate((w, [x, y]) => w.setSize(x, y), [width, height])
      } finally {
        await window.dispose()
      }
      await remote.waitForFunction(([x, y]) => innerWidth === x && innerHeight === y, [width, height])
    }
    await remote.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
    await resize(520, 500)
    await expect(retry).toBeInViewport({ ratio: 1 })
    await expect(remote.locator('.delivery').getByRole('alert')).toBeInViewport({ ratio: 1 })
    await remote.screenshot({ path: info.outputPath('remote-memo-retry.png'), scale: 'css' })
    await retry.focus()
    await remote.keyboard.press('Enter')
    await expect(remote.locator('.assistant .bubble').last()).toContainText('Received')
    const uploads = requests('file.attach')
    expect(uploads).toHaveLength(2)
    for (const call of uploads) {
      expect(call.profile).toBe('jasper')
      expect(call.params.path).toBeUndefined()
      expect(call.params.session_id).toBe('jasper-main')
      expect(call.params.name).toBe('voice-memo.wav')
    }
    expect(uploads[0].params.data_url === uploads[1].params.data_url).toBe(true)
    const raw = uploads[1].params.data_url
    expect(raw).toMatch(/^data:audio\/wav;base64,UklGR/)
    const seconds = readWave(Uint8Array.from(Buffer.from(raw.split(',')[1], 'base64')).buffer)
    expect(seconds).toBeGreaterThan(0.5)
    const turns = requests('prompt.submit')
    expect(turns).toHaveLength(1)
    expect(turns[0].params.text).toBe(
      'MEDIA:"' + path + '"\n\nVoice memo transcript: Second take.\nCompare these tones.',
    )
    await expect(remote.locator('.memo-playback [role="status"]')).toHaveCount(0)
    await remote.reload()
    const sent = remote.locator('.user .bubble').filter({ hasText: 'Compare these tones.' })
    await sent.locator('summary').click()
    await expect(sent).toContainText('Second take.')
    await expect(sent).not.toContainText('MEDIA:')
    for (const colorScheme of ['light', 'dark'] as const) {
      await remote.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await expect(remote.locator('html')).toHaveAttribute('data-theme', colorScheme)
      const contrast = await button('Play voice memo').evaluate((el) => {
        function luminance(css: string) {
          const parts = css
            .match(/\d+/g)!
            .slice(0, 3)
            .map((v) => Number(v) / 255)
          const [r, g, b] = parts.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
          return 0.2126 * r + 0.7152 * g + 0.0722 * b
        }
        const ink = luminance(getComputedStyle(el.querySelector('svg')!).stroke)
        const surface = luminance(getComputedStyle(el).backgroundColor)
        return (Math.max(ink, surface) + 0.05) / (Math.min(ink, surface) + 0.05)
      })
      expect(contrast).toBeGreaterThanOrEqual(3)
      await expect(button('Play voice memo')).toBeInViewport({ ratio: 1 })
      await expect(sent.getByRole('button', { name: /Playback speed/ })).toBeInViewport({ ratio: 1 })
      await remote.screenshot({
        path: info.outputPath('remote-memo-sent-' + colorScheme + '.png'),
        scale: 'css',
      })
    }
    const audio = sent.locator('audio')
    await audio.evaluate((a: HTMLAudioElement) => (a.muted = true))
    await resize(1440, 900)
    await expect(button('Play voice memo')).toBeInViewport({ ratio: 1 })
    await button('Play voice memo').focus()
    await remote.keyboard.press('Space')
    await expect.poll(() => audio.evaluate((a: HTMLAudioElement) => a.currentTime)).toBeGreaterThan(0)
    expect(await audio.evaluate((a: HTMLAudioElement) => a.duration)).toBeCloseTo(seconds, 2)
    const stats = await app.evaluate(() => (globalThis as VoiceHost).studioVoice)
    expect(stats.errors).toEqual([])
    expect(stats.ranges).toBeGreaterThan(0)
    expect(stats.received === raw).toBe(true)
    expect(stats.transcription.length === 1 && stats.transcription[0] === raw).toBe(true)
    await expect(page.locator('#composer')).toHaveValue('Private local draft')
    expect(server.calls.filter((c) => ['file.attach', 'prompt.submit'].includes(c.method))).toHaveLength(0)
    expect(requests('prompt.submit')).toHaveLength(1)
  } finally {
    for (const socket of studio.gateway.clients) socket.terminate()
    studio.gateway.close()
  }
})
