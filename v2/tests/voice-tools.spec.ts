import { here } from './support/platform'
import type { Page } from '@playwright/test'
import { test, expect, jasper } from './support/fixture'
import { services } from './support/services'
import { fakeInput } from './support/fake-input'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
type Spoken = typeof globalThis & {
  spoken: [string, string][]
  reading?: SpeechSynthesisUtterance
  playing: HTMLMediaElement[]
}

/** Named voices, silent output and preferences that are there from the first paint. */
async function setup(page: Page, settings: Record<string, unknown> = {}) {
  await jasper(page)
  await page.addInitScript((settings) => {
    const read = Storage.prototype.getItem
    Storage.prototype.getItem = function (key) {
      const saved = read.call(this, key)
      return key === 'hq.settings' && !sessionStorage.getItem('own')
        ? JSON.stringify({ ...JSON.parse(saved || '{}'), last: 'jasper', ...settings })
        : saved
    }
    const state = globalThis as unknown as Spoken
    state.spoken = []
    state.playing = []
    Object.defineProperty(window, 'SpeechSynthesisUtterance', {
      value: class {
        constructor(public text: string) {}
      },
    })
    Object.defineProperty(window, 'speechSynthesis', {
      value: Object.assign(new EventTarget(), {
        getVoices: () => [
          { voiceURI: 'Pine', name: 'Pine', lang: 'en-US', localService: true, default: true },
          { voiceURI: 'Encina', name: 'Encina', lang: 'es-ES', localService: true },
        ],
        speak: (u: SpeechSynthesisUtterance) => {
          state.spoken.push([u.text, u.voice?.voiceURI || ''])
          state.reading = u
          u.onstart?.(new Event('start') as SpeechSynthesisEvent)
        },
        cancel: () => {
          state.reading = undefined
        },
      }),
    })
    HTMLMediaElement.prototype.play = async function () {
      state.playing.push(this)
    }
  }, settings)
  await page.reload()
  await expect(page.locator('.chat-title')).toContainText('Jasper')
  await expect(page.locator('.message')).toHaveCount(13)
}
const spoken = (page: Page) => page.evaluate(() => (globalThis as unknown as Spoken).spoken)
const read = async (page: Page) => {
  await page.locator('.assistant .bubble').last().press('Shift+F10')
  await page.getByRole('menuitem', { name: 'Read aloud', exact: true }).click()
}
async function voiceSettings(page: Page) {
  await button(page, 'Settings').click()
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
  await settings.getByRole('navigation').getByRole('button', { name: 'Voice & microphone' }).click()
  return settings
}

test('a slow gateway voice says so, a failed one hands over to this Mac once with a way to fix it', async ({
  hq: { page, server },
}, info) => {
  await setup(page, { gatewaySpeech: true })
  let fail = () => {}
  const calls = services(server, (q) =>
    q.path === '/api/audio/speak'
      ? new Promise((resolve) => {
          fail = () => resolve(503)
        })
      : 404,
  )
  const asked = () => calls.filter((q) => q.path === '/api/audio/speak').length
  await read(page)
  const strip = page.locator('.read-strip')
  await expect(strip).toContainText('Preparing audio')
  await page.screenshot({ path: info.outputPath('preparing.png') })
  await expect.poll(asked).toBe(1)
  fail()
  await expect(strip).toContainText('Reading aloud')
  await expect(
    page.locator('.message[data-reading="speaking"]').getByRole('img', { name: 'Being read aloud' }),
  ).toHaveCount(1)
  expect((await spoken(page))[0][1]).toBe('Pine')
  const notice = page.locator('.toast')
  await expect(notice).toContainText(here('Jasper’s voice isn’t working, so the Mac’s voice is reading.'))
  await page.screenshot({ path: info.outputPath('reading.png') })
  await button(page, 'Stop reading reply').click()
  await expect(strip).toHaveCount(0)
  await expect(page.locator('[data-reading]')).toHaveCount(0)
  await notice.getByRole('button', { name: 'Fix…' }).click()
  await expect(
    page
      .getByRole('dialog', { name: 'Settings', exact: true })
      .getByRole('searchbox', { name: /Hermes settings/ }),
  ).toHaveValue('tts.provider')
  await expect(notice).toHaveCount(0)
  await page.keyboard.press('Escape')
  await read(page)
  await expect(strip).toContainText('Reading aloud')
  expect(asked()).toBe(1)
  await expect(notice).toHaveCount(0)
})

test('a gateway voice that is only slow is asked again for the next reply', async ({
  hq: { page, server },
}) => {
  await setup(page, { gatewaySpeech: true })
  await page.evaluate(() => {
    const wait = window.setTimeout
    window.setTimeout = ((run: () => void, ms?: number) =>
      wait(run, ms === 20_000 ? 300 : ms)) as typeof window.setTimeout
  })
  const calls = services(server, (q) =>
    q.path === '/api/audio/speak' ? new Promise((resolve) => setTimeout(() => resolve(503), 1500)) : 404,
  )
  for (const asked of [1, 2]) {
    await read(page)
    await expect(page.locator('.read-strip')).toContainText('Reading aloud')
    expect(calls.filter((q) => q.path === '/api/audio/speak')).toHaveLength(asked)
    await button(page, 'Stop reading reply').click()
  }
})

test('a reply in another language is read by a voice that speaks it', async ({ hq: { page, server } }) => {
  test.skip(process.platform !== 'darwin', 'The Mac recognizes the language.')
  server.threads
    .get('jasper-main')!
    .push({
      role: 'assistant',
      row_id: 901,
      text: 'El jardín está listo para la primavera y las semillas llegan mañana.',
    })
  await jasper(page).catch(() => {})
  await page.addInitScript(() => {
    ;(globalThis as unknown as Spoken).spoken = []
    Object.defineProperty(window, 'SpeechSynthesisUtterance', {
      value: class {
        constructor(public text: string) {}
      },
    })
    Object.defineProperty(window, 'speechSynthesis', {
      value: Object.assign(new EventTarget(), {
        getVoices: () => [
          { voiceURI: 'Pine', name: 'Pine', lang: 'en-US', localService: true, default: true },
          { voiceURI: 'Encina', name: 'Encina', lang: 'es-ES', localService: true },
        ],
        speak: (u: SpeechSynthesisUtterance) => {
          ;(globalThis as unknown as Spoken).spoken.push([u.text, u.voice?.voiceURI || ''])
          setTimeout(() => u.onend?.(new Event('end') as SpeechSynthesisEvent))
        },
        cancel: () => {},
      }),
    })
  })
  await page.reload()
  const bubble = page.locator('[data-mid="row:901"] .bubble')
  await bubble.press('Shift+F10')
  await page.getByRole('menuitem', { name: 'Read aloud', exact: true }).click()
  await expect
    .poll(() => spoken(page))
    .toEqual([['El jardín está listo para la primavera y las semillas llegan mañana.', 'Encina']])
})

test('Read Replies Aloud follows the gateway until it is switched in the chat', async ({
  hq: { page, server },
}, info) => {
  await setup(page)
  services(server, (q) => (q.path === '/api/config' ? { voice: { auto_tts: true } } : 404))
  await page.reload()
  const sign = button(page, 'Read Replies Aloud is on')
  await expect(sign).toBeVisible()
  await sign.click()
  await page.screenshot({ path: info.outputPath('read-replies.png') })
  await page.getByRole('menuitem', { name: 'Stop Reading Replies Aloud', exact: true }).click()
  await expect(sign).toHaveCount(0)
  await expect(page.locator('.toast')).toContainText('Read Replies Aloud is off')
  // The person's own choice wins from now on.
  await page.reload()
  await expect(page.locator('.message')).toHaveCount(13)
  await expect(sign).toHaveCount(0)
  await button(page, 'Chat actions').click()
  const item = page.getByRole('menuitemcheckbox', { name: 'Read Replies Aloud', exact: true })
  await expect(item).toHaveAttribute('aria-checked', 'false')
  await item.click()
  await expect(sign).toBeVisible()
})

test('a transcript corrected before sending teaches the next one, and every word fix can go at once', async ({
  hq: { page, server },
}, info) => {
  await setup(page, { gatewayTranscription: true })
  await page.evaluate(() => sessionStorage.setItem('own', '1'))
  services(server, (q) =>
    q.path === '/api/audio/transcribe' ? { transcript: 'Ask Jewno about the map.' } : 404,
  )
  await fakeInput(page)
  await button(page, 'Composer actions').click()
  await page.getByRole('menuitem', { name: 'Voice memo', exact: true }).click()
  const memo = page.getByRole('dialog', { name: 'Voice memo' })
  const take = async () => {
    await memo.getByRole('button', { name: 'Record voice memo' }).click()
    await expect(memo.locator('time')).toHaveText(/0:0[1-9]/)
    await memo.getByRole('button', { name: 'Stop recording' }).click()
    await memo.getByRole('button', { name: 'Transcribe memo' }).click()
  }
  await take()
  const words = memo.getByRole('textbox', { name: 'Transcript', exact: true })
  await expect(words).toHaveValue('Ask Jewno about the map.')
  await words.fill('Ask Juno about the map.')
  await memo.getByRole('button', { name: 'Add to draft' }).click()
  await expect(memo).toBeHidden()
  const settings = await voiceSettings(page)
  await expect(settings.getByText('Replaces “Jewno”')).toBeVisible()
  await settings.getByRole('button', { name: 'Remove All Corrections…', exact: true }).click()
  const confirm = page.getByRole('dialog', { name: 'Remove all 1 corrections?' })
  await confirm.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(settings.getByText('Replaces “Jewno”')).toBeVisible()
  await settings.getByRole('button', { name: 'Remove All Corrections…', exact: true }).click()
  await page.screenshot({ path: info.outputPath('remove-all.png') })
  await confirm.getByRole('button', { name: 'Remove All', exact: true }).click()
  await expect(settings.getByText('Replaces “Jewno”')).toHaveCount(0)
  await expect(settings.getByRole('button', { name: 'Remove All Corrections…', exact: true })).toHaveCount(0)
})

test('a memo that cannot load keeps its note and tries again', async ({ hq: { page } }, info) => {
  await setup(page)
  await fakeInput(page)
  await button(page, 'Composer actions').click()
  await page.getByRole('menuitem', { name: 'Voice memo', exact: true }).click()
  const memo = page.getByRole('dialog', { name: 'Voice memo' })
  await memo.getByRole('button', { name: 'Record voice memo' }).click()
  await expect(memo.locator('time')).toHaveText(/0:0[1-9]/)
  await memo.getByRole('button', { name: 'Stop recording' }).click()
  await memo.getByRole('button', { name: 'Add to draft' }).click()
  await expect(memo).toBeHidden()
  await page.evaluate(() => {
    HTMLMediaElement.prototype.play = async () => {
      throw new DOMException('No decoder', 'NotSupportedError')
    }
  })
  const player = page.locator('.memo-playback')
  await player.getByRole('button', { name: 'Play voice memo', exact: true }).click()
  await expect(player.getByRole('alert')).toContainText('Couldn’t load audio')
  await page.screenshot({ path: info.outputPath('memo-failure.png') })
  await expect(player.getByRole('button', { name: 'Try voice memo again', exact: true })).toBeVisible()
  await page.evaluate(() => {
    HTMLMediaElement.prototype.play = async function () {
      this.dispatchEvent(new Event('play'))
    }
  })
  await player.getByRole('button', { name: 'Try Again', exact: true }).click()
  await expect(player.getByRole('alert')).toHaveCount(0)
  await expect(player.getByRole('button', { name: 'Pause voice memo', exact: true })).toBeVisible()
})

test('Voice Diagnostics records, plays back and transcribes a test, lists events and copies a report', async ({
  hq: { page, server },
}, info) => {
  await setup(page, { gatewayTranscription: true })
  const calls = services(server, (q) =>
    q.path === '/api/audio/transcribe' ? { transcript: 'Testing the garden.' } : 404,
  )
  await fakeInput(page)
  const settings = await voiceSettings(page)
  await settings.getByRole('button', { name: 'Voice Diagnostics', exact: true }).click()
  const status = settings.locator('.voice-test-status')
  await page.evaluate(() => {
    Object.defineProperty(navigator.clipboard, 'writeText', {
      value: async (text: string) => {
        document.documentElement.dataset.copied = text
      },
    })
  })
  await expect(status).toContainText('Transcribe sends the test recording to your Speech to Text provider.')
  await expect(settings.getByRole('button', { name: 'Play', exact: true })).toBeDisabled()
  await settings.getByRole('button', { name: 'Record 3 s', exact: true }).click()
  await expect(status).toContainText('Recording 3 seconds…')
  await expect(settings.locator('.row').filter({ hasText: 'Microphone On' })).toContainText('Yes')
  await expect(status).toContainText(/Recorded \d+ KB/)
  await expect(page.locator('html')).toHaveAttribute('data-live', '0')
  await settings.getByRole('button', { name: 'Play', exact: true }).click()
  await page.evaluate(() =>
    (globalThis as unknown as Spoken).playing.at(-1)!.dispatchEvent(new Event('ended')),
  )
  await expect(status).toContainText(/Played \d\.\d s\./)
  await settings.getByRole('button', { name: 'Transcribe', exact: true }).click()
  await expect(status).toContainText('Transcribed: “Testing the garden.”')
  expect(calls.filter((q) => q.path === '/api/audio/transcribe')).toHaveLength(1)
  await expect(settings.locator('.voice-events')).toContainText('diagnostics: transcription answered in')
  await page.screenshot({ path: info.outputPath('diagnostics.png') })
  await settings.getByRole('button', { name: 'Copy Report', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-copied', /HQ Bot voice diagnostics/)
  const report = await page.locator('html').getAttribute('data-copied')
  expect(report).toContain('HQ Bot voice diagnostics')
  expect(report).toContain('Test: Transcribed: (speech found)')
  expect(report).not.toContain('garden')
  // Leaving the page during a test lets go of the microphone.
  await settings.getByRole('button', { name: 'Record 3 s', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-live', '1')
  await settings.getByRole('button', { name: 'Voice & microphone', exact: true }).last().click()
  await expect(page.locator('html')).toHaveAttribute('data-live', '0')
  await expect(settings.getByRole('button', { name: 'Voice Diagnostics', exact: true })).toBeVisible()
})
