import { here } from './support/platform'
import type { Page } from '@playwright/test'
import { test, expect, jasper, isolateTestPointer, type Session } from './support/fixture'
import { services } from './support/services'
import { fakeInput } from './support/fake-input'
import { wav } from '../src/shared/voiceMemo'

type Device = { kind: 'audioinput' | 'audiooutput'; deviceId: string; groupId: string; label: string }
type Fixture = typeof globalThis & {
  devices: Device[]
  asked: (string | undefined)[]
  played: { src: string; sink: string }[]
  tracks: MediaStreamTrack[]
}
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const live = (page: Page, count: number) =>
  expect(page.locator('html')).toHaveAttribute('data-live', String(count))
const bar = (page: Page) =>
  page.locator('.composer-container').getByRole('group', { name: 'Voice chat', exact: true })

/** Voice settings, a room with devices that can come and go, and no sound on the Mac that runs this. */
async function setup({ page, app }: Session, settings: Record<string, unknown> = {}) {
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBoxSync = () => 1
  })
  await jasper(page)
  await page.addInitScript((settings) => {
    const state = globalThis as Fixture
    const read = Storage.prototype.getItem
    Storage.prototype.getItem = function (key) {
      const saved = read.call(this, key)
      if (key !== 'hq.settings') return saved
      return JSON.stringify({
        ...JSON.parse(saved || '{}'),
        last: 'jasper',
        gatewayTranscription: true,
        gatewaySpeech: true,
        ...settings,
      })
    }
    const pair = (id: string, label: string): Device[] => [
      { kind: 'audioinput', deviceId: id, groupId: id, label: label + ' Microphone' },
      { kind: 'audiooutput', deviceId: id, groupId: id, label: label + ' Speaker' },
    ]
    state.devices = [
      { kind: 'audioinput', deviceId: 'default', groupId: 'desk', label: 'Default' },
      { kind: 'audiooutput', deviceId: 'default', groupId: 'desk', label: 'Default' },
      ...pair('desk', 'Desk'),
      ...pair('studio', 'Studio'),
    ]
    state.played = []
    state.asked = []
    Object.defineProperty(navigator.mediaDevices, 'enumerateDevices', { value: async () => state.devices })
    const sinks = new WeakMap<object, string>()
    HTMLMediaElement.prototype.setSinkId = async function (id: string) {
      sinks.set(this, id)
    }
    HTMLMediaElement.prototype.play = async function () {
      state.played.push({ src: this.src, sink: sinks.get(this) ?? '' })
    }
  }, settings)
  await page.reload()
  await expect(page.locator('.message')).toHaveCount(13)
  await fakeInput(page)
  await page.evaluate(() => {
    const state = globalThis as Fixture
    const mic = navigator.mediaDevices.getUserMedia
    state.tracks = []
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      configurable: true,
      async value(wanted: { audio: { deviceId?: { exact: string } } }) {
        const id = wanted.audio.deviceId?.exact
        state.asked.push(id)
        if (id && !state.devices.some((d) => d.deviceId === id))
          throw new DOMException('Gone', 'OverconstrainedError')
        const stream = await mic(wanted as MediaStreamConstraints)
        state.tracks.push(...stream.getAudioTracks())
        return stream
      },
    })
  })
}
const sound = 'data:audio/wav;base64,' + Buffer.from(wav(new Float32Array(16000))).toString('base64')
const speech =
  (words: string[], config: Record<string, unknown> = {}) =>
  (q: { path: string }) =>
    q.path === '/api/audio/transcribe'
      ? { transcript: words.shift() ?? '' }
      : q.path === '/api/audio/speak'
        ? { ok: true, data_url: sound }
        : q.path === '/api/config'
          ? { voice: { barge_in: false, ...config } }
          : 404

test('Talk opens above the message field with its time, and a line stays after it ends', async ({
  hq,
}, info) => {
  const { page, resize } = hq
  await setup(hq)
  services(hq.server, speech([]))
  await button(page, 'Start voice chat').click()
  await expect(bar(page)).toContainText('Jasper · Listening')
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  await live(page, 1)
  // The chat stays in use: its messages are readable and the field takes words.
  await expect(page.locator('.message').last()).toBeInViewport()
  await page.locator('#composer').fill('Keep these words.')
  await expect(bar(page).locator('.talk-time')).toHaveText('0:02')
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await page.screenshot({ path: info.outputPath('talk-bar-' + colorScheme + '.png') })
  }
  await resize(520, 500)
  for (const name of ['Audio', 'Mute microphone', 'Finish speaking', 'Open call', 'End call'])
    await expect(bar(page).getByRole('button', { name, exact: true })).toBeInViewport({ ratio: 1 })
  await page.screenshot({ path: info.outputPath('talk-bar-small.png') })
  await resize(1440, 900)
  // Away from its chat it floats, and it comes back into place.
  await page.getByTitle('Scout', { exact: true }).click()
  await expect(page.locator('.floating-call')).toContainText('Jasper · Listening')
  await expect(page.locator('.floating-call .talk-time')).toHaveText(/0:0\d/)
  await page.getByTitle('Jasper', { exact: true }).click()
  await expect(page.locator('.floating-call')).toHaveCount(0)
  await bar(page).getByRole('button', { name: 'Open call' }).click()
  const dialog = page.getByRole('dialog', { name: 'Voice chat', exact: true })
  await expect(dialog.locator('.talk-time')).toHaveText(/0:\d\d/)
  await button(page, 'Minimize call').click()
  await bar(page).getByRole('button', { name: 'End call' }).click()
  await live(page, 0)
  const ended = page.locator('.voice-ended')
  await expect(ended).toHaveText(/^Voice chat ended · 0:\d\d$/)
  await page.screenshot({ path: info.outputPath('voice-ended.png') })
  await button(page, 'Send message').click()
  await expect(ended).toHaveCount(0)
})

test('the conversation goes on when headphones come and go, and follows the devices chosen in its menu', async ({
  hq,
}, info) => {
  const { page, server } = hq
  await setup(hq)
  services(server, speech(['hold the line']))
  await button(page, 'Start voice chat').click()
  await expect(bar(page)).toContainText('Listening')
  await bar(page).getByRole('button', { name: 'Audio' }).click()
  await page.getByRole('menuitem', { name: /^Microphone/ }).click()
  await page.screenshot({ path: info.outputPath('microphones.png') })
  await page.getByRole('menuitemradio', { name: 'Studio Microphone' }).click()
  const asked = () => page.evaluate(() => (globalThis as Fixture).asked)
  await expect.poll(asked).toEqual([undefined, 'studio'])
  await live(page, 1)
  await bar(page).getByRole('button', { name: 'Audio' }).click()
  await page.getByRole('menuitem', { name: /^Speaker/ }).click()
  await page.getByRole('menuitemradio', { name: 'Studio Speaker' }).click()
  await expect(bar(page)).toContainText('Listening')
  await bar(page).getByRole('button', { name: 'Finish speaking' }).click()
  await expect.poll(() => server.calls.filter((c) => c.method === 'prompt.submit').length).toBe(1)
  server.complete('jasper', 'The two samples are ready for you.')
  const played = () =>
    page.evaluate(() =>
      (globalThis as Fixture).played.filter((p) => p.src.startsWith('data:')).map((p) => p.sink),
    )
  await expect.poll(played).toEqual(['studio'])
  await bar(page).getByRole('button', { name: 'Stop response' }).click()
  await expect(bar(page)).toContainText('Listening')
  const before = (await asked()).length
  // The studio headset is unplugged: its sound ends first, the list of devices follows.
  await page.evaluate(() => {
    const state = globalThis as Fixture
    const track = state.tracks.at(-1)!
    track.stop()
    track.dispatchEvent(new Event('ended'))
    setTimeout(() => {
      state.devices = state.devices.filter((d) => d.deviceId !== 'studio')
      navigator.mediaDevices.dispatchEvent(new Event('devicechange'))
    }, 250)
  })
  await expect.poll(async () => (await asked()).slice(before)).toEqual(['studio', undefined])
  await expect(bar(page)).toContainText('Jasper · Listening')
  await expect(bar(page)).toContainText('The microphone changed. Say that again.')
  await live(page, 1)
  await bar(page).getByRole('button', { name: 'End call' }).click()
  await live(page, 0)
})

test('a microphone chosen while the turn is still opening is used at once', async ({ hq }) => {
  const { page } = hq
  await setup(hq)
  services(hq.server, speech([]))
  await page.evaluate(() => {
    const media = navigator.mediaDevices,
      open = media.getUserMedia
    let held = false
    Object.defineProperty(media, 'getUserMedia', {
      configurable: true,
      async value(wanted: MediaStreamConstraints) {
        if (!held) {
          held = true
          await new Promise((go) => document.documentElement.addEventListener('go', go, { once: true }))
        }
        return open.call(media, wanted)
      },
    })
  })
  await button(page, 'Start voice chat').click()
  await expect(bar(page)).toContainText('Connecting')
  await bar(page).getByRole('button', { name: 'Audio' }).click()
  await page.getByRole('menuitem', { name: /^Microphone/ }).click()
  await page.getByRole('menuitemradio', { name: 'Studio Microphone' }).click()
  await expect(bar(page)).toContainText('Listening')
  await page.evaluate(() => document.documentElement.dispatchEvent(new Event('go')))
  // The first request arrives late and is closed again.
  await expect.poll(() => page.evaluate(() => (globalThis as Fixture).asked)).toEqual(['studio', undefined])
  await live(page, 1)
  await bar(page).getByRole('button', { name: 'End call' }).click()
  await live(page, 0)
})

test('a conversation that stops says why, copies its details and starts again or closes', async ({
  hq,
}, info) => {
  const { page } = hq
  await setup(hq)
  services(hq.server, speech([]))
  await page.evaluate(() => {
    Object.defineProperty(navigator.clipboard, 'writeText', {
      value: async (text: string) => {
        document.documentElement.dataset.copied = text
      },
    })
  })
  await button(page, 'Start voice chat').click()
  await expect(bar(page)).toContainText('Listening')
  await live(page, 1)
  await page.evaluate(() => {
    const track = (globalThis as Fixture).tracks.at(-1)!
    track.stop()
    track.dispatchEvent(new Event('ended'))
  })
  await expect(bar(page)).toContainText('Voice Paused')
  await expect(bar(page)).toContainText(
    'The headset or microphone disconnected. Your chat with Jasper is saved.',
  )
  await page.screenshot({ path: info.outputPath('voice-stopped.png') })
  await bar(page).getByRole('button', { name: 'Copy Details' }).click()
  await expect(bar(page).getByRole('button', { name: 'Copied' })).toBeVisible()
  const copied = await page.locator('html').getAttribute('data-copied')
  expect(copied).toMatch(
    /^Voice Paused\nThe headset or microphone disconnected\. Your chat with Jasper is saved\.\nRecent voice events:\n {2}\d\d:\d\d:\d\d {2}/,
  )
  expect(copied).toContain('conversation started: Standard')
  await bar(page).getByRole('button', { name: 'Resume' }).click()
  await expect(bar(page)).toContainText('Jasper · Listening')
  await expect(bar(page).locator('.talk-time')).toHaveText('0:00')
  await hq.app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].webContents.send('hq:event', { kind: 'awake' })
  })
  await expect(bar(page)).toContainText('Voice Paused')
  await expect(bar(page)).toContainText(here('Your Mac woke from sleep. Your chat with Jasper is saved.'))
  await expect(bar(page).getByRole('button', { name: 'Resume' })).toBeVisible()
  await bar(page).getByRole('button', { name: 'Done' }).click()
  await expect(bar(page)).toHaveCount(0)
  await expect(page.locator('.voice-ended')).toHaveCount(0)
})

test('the first conversation is introduced once, and the guide stays in Settings', async ({ hq }, info) => {
  const { page } = hq
  await setup(hq)
  services(hq.server, speech([]))
  await page.evaluate(() => {
    localStorage.setItem('hq.voiceLessons', JSON.stringify(['talk']))
    window.dispatchEvent(new StorageEvent('storage', { key: 'hq.voiceLessons' }))
  })
  await button(page, 'Start voice chat').click()
  const intro = page.getByRole('dialog', { name: 'Talk with Jasper', exact: true })
  await expect(intro).toContainText('Pause when you’re done, and Jasper answers out loud.')
  await expect(intro).not.toContainText('If a Conversation Pauses')
  await page.screenshot({ path: info.outputPath('intro.png') })
  await intro.getByRole('button', { name: 'Not Now' }).click()
  await expect(intro).toHaveCount(0)
  await live(page, 0)
  await button(page, 'Start voice chat').click()
  await intro.getByRole('button', { name: 'Start Talking' }).click()
  await expect(bar(page)).toContainText('Listening')
  await bar(page).getByRole('button', { name: 'End call' }).click()
  await button(page, 'Start voice chat').click()
  await expect(intro).toHaveCount(0)
  await expect(bar(page)).toContainText('Listening')
  await bar(page).getByRole('button', { name: 'End call' }).click()
  await button(page, 'Settings').click()
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
  await settings.getByRole('button', { name: 'Voice & microphone' }).click()
  await settings.getByRole('button', { name: 'How Voice Works' }).click()
  await expect(page.getByRole('dialog', { name: 'How Voice Works' })).toContainText(
    'If a Conversation Pauses',
  )
})

test('tips show once in a settled chat, step aside for words and leave for good when closed', async ({
  hq,
}, info) => {
  const { page } = hq
  await setup(hq, { appearance: { 'hq.voice.micButtonMode': 'memo' }, memoTranscription: false })
  await isolateTestPointer(hq.app, page)
  const forget = (known: string[]) =>
    page.evaluate((known) => {
      localStorage.setItem('hq.voiceLessons', JSON.stringify(known))
      window.dispatchEvent(new StorageEvent('storage', { key: 'hq.voiceLessons' }))
    }, known)
  await forget(['intro', 'nowHold'])
  const tip = page.locator('.voice-tip')
  await expect(tip).toContainText(
    'Talk with Jasper Click the waveform to talk out loud. Click and hold the mic for a voice memo.',
  )
  await page.screenshot({ path: info.outputPath('talk-tip.png') })
  await page.locator('#composer').fill('A')
  await expect(tip).toHaveCount(0)
  await page.locator('#composer').fill('')
  await expect(tip).toBeVisible()
  await button(page, 'Close Talk tip').click()
  await expect(tip).toHaveCount(0)
  // A quick click records hands-free and earns the tip about holding.
  await page.locator('.compose-bar').getByRole('button', { name: 'Record voice memo' }).click()
  const memo = page.getByRole('dialog', { name: 'Voice memo' })
  await expect(memo.locator('time')).toHaveText('0:01')
  await button(page, 'Stop recording').click()
  await expect(memo.locator('audio')).toBeVisible()
  await button(page, 'Discard').click()
  await page.keyboard.press('Escape')
  await expect(memo).toHaveCount(0)
  await expect(tip).toContainText(
    'Click and Hold to Record Next time, click and hold the mic and let go to send.',
  )
  await button(page, 'Close tip').click()
  await expect(tip).toHaveCount(0)
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('hq.voiceLessons')!).sort())).toEqual([
    'holdToRecord',
    'intro',
    'nowHold',
    'talk',
  ])
  // In-app tips are one switch.
  await forget(['intro'])
  await expect(tip).toBeVisible()
  await button(page, 'Settings').click()
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
  await settings.getByRole('button', { name: 'Appearance' }).click()
  await settings.getByRole('switch', { name: 'New chat tips' }).click()
  await page.keyboard.press('Escape')
  await page.waitForTimeout(1000)
  await expect(tip).toHaveCount(0)
})

test('dictation runs as long as the gateway allows, counts down and goes on while the window is hidden', async ({
  hq,
}, info) => {
  const { page } = hq
  await setup(hq)
  const requests = services(
    hq.server,
    speech(['Order more paper.', 'And two pens.'], { max_recording_seconds: 8 }),
  )
  await button(page, 'Start voice input').click()
  const row = page.locator('.listening')
  await expect(row.locator('.talk-time')).toHaveText('0:01')
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect(row.locator('.talk-time')).toHaveText('0:02')
  await live(page, 1)
  await expect(row).toContainText(/[1-4] seconds left/)
  await page.screenshot({ path: info.outputPath('countdown.png') })
  // It stops by itself. The words wait in the draft.
  await expect(page.locator('#composer')).toHaveValue('Order more paper.')
  await live(page, 0)
  await page.evaluate(() => Reflect.deleteProperty(document, 'hidden'))
  expect(requests.filter((q) => q.path === '/api/audio/transcribe')).toHaveLength(1)
  expect(hq.server.calls.filter((c) => c.method === 'prompt.submit')).toHaveLength(0)
  await expect(page.locator('.phone-chip')).toHaveCount(0)
})
