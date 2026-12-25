import { here } from './support/platform'
import type { Page } from '@playwright/test'
import type { DesktopEvent } from '../src/shared/types'
import { createAction } from '../src/shared/quickActions'
import { test, expect, jasper, isolateTestPointer, type Session } from './support/fixture'
import { services } from './support/services'
import { fakeInput } from './support/fake-input'

type VoiceFixture = typeof globalThis & {
  mic: MediaStreamTrack
  input: string
  output: string
  denied: boolean
  starts: number
  sounds: string[]
  recorder: MediaRecorder
  reading?: SpeechSynthesisUtterance
  spoken: [string, string, number][]
}

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
/** The call starts above the message field. The dialog has the rest of its controls. */
const openCall = (page: Page) => button(page, 'Open call').click()
const packet = (hq: Session, event: DesktopEvent) =>
  hq.app.evaluate(({ BrowserWindow }, event) => {
    BrowserWindow.getAllWindows()[0].webContents.send('hq:event', event)
  }, event)

// The fixture owns a temporary profile. Inject the device choices on read,
// keep Web Audio off all output devices and replace speech and media playback.
async function setup({ page, app }: Session, settings: Record<string, unknown> = {}, delayed = false) {
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBoxSync = () => 1
  })
  await jasper(page)
  await page.addInitScript((settings) => {
    const state = globalThis as VoiceFixture
    const read = Storage.prototype.getItem
    Storage.prototype.getItem = function (key) {
      const saved = read.call(this, key)
      if (key !== 'hq.settings') return saved
      return JSON.stringify({
        ...JSON.parse(saved || '{}'),
        last: 'jasper',
        notifications: false,
        gatewayTranscription: true,
        voices: { jasper: { voice: 'Maple', speed: 1.25 } },
        wordFixes: [{ heard: 'har miss', meant: 'Hermes' }],
        ...settings,
      })
    }
    state.input = 'Built-in'
    state.output = 'Headset'
    state.spoken = []
    state.starts = 0
    state.sounds = []
    const start = MediaRecorder.prototype.start
    MediaRecorder.prototype.start = function (interval) {
      const attempt = ++state.starts
      state.recorder = this
      delete document.documentElement.dataset.recorded
      this.addEventListener('dataavailable', (event) => {
        if (event.data.size && state.starts === attempt)
          document.documentElement.dataset.recorded = String(attempt)
      })
      start.call(this, interval)
    }
    window.AudioContext = class extends AudioContext {
      constructor(options?: AudioContextOptions) {
        super({ ...options, sinkId: { type: 'none' } } as AudioContextOptions)
      }
    }
    Object.defineProperty(navigator.mediaDevices, 'enumerateDevices', {
      value: async () => [
        { kind: 'audioinput', deviceId: 'default', groupId: state.input },
        { kind: 'audiooutput', deviceId: 'default', groupId: state.output },
      ],
    })
    Object.defineProperty(window, 'SpeechSynthesisUtterance', {
      value: class {
        constructor(public text: string) {}
      },
    })
    Object.defineProperty(window, 'speechSynthesis', {
      value: Object.assign(new EventTarget(), {
        getVoices: () => [
          { voiceURI: 'Network', localService: false },
          { voiceURI: 'Pine', localService: true, default: true },
          { voiceURI: 'Maple', localService: true },
        ],
        speak: (u: SpeechSynthesisUtterance) => {
          state.spoken.push([u.text, u.voice?.voiceURI || '', u.rate])
          state.reading = u
        },
        cancel: () => {
          state.reading = undefined
        },
      }),
    })
    const active = new WeakSet<HTMLMediaElement>()
    Object.defineProperty(HTMLMediaElement.prototype, 'paused', {
      get() {
        return !active.has(this)
      },
    })
    HTMLMediaElement.prototype.play = async function () {
      state.sounds.push(this.src)
      active.add(this)
      this.dispatchEvent(new Event('play'))
    }
    HTMLMediaElement.prototype.pause = function () {
      if (active.delete(this)) this.dispatchEvent(new Event('pause'))
    }
  }, settings)
  await page.reload()
  await expect(page.locator('.chat-title')).toContainText('Jasper')
  await expect(page.locator('.message')).toHaveCount(13)
  await fakeInput(page, delayed)
  await page.evaluate(() => {
    const state = globalThis as VoiceFixture
    const mic = navigator.mediaDevices.getUserMedia
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      configurable: true,
      async value() {
        if (state.denied) throw new DOMException('Access denied', 'NotAllowedError')
        const stream = await mic()
        state.mic = stream.getAudioTracks()[0]
        return stream
      },
    })
  })
}

const live = (page: Page, count: number) =>
  expect(page.locator('html')).toHaveAttribute('data-live', String(count))
const recorded = (page: Page) =>
  expect
    .poll(() =>
      page.evaluate(() => {
        const state = globalThis as VoiceFixture
        return (
          state.recorder?.state === 'recording' &&
          document.documentElement.dataset.recorded === String(state.starts)
        )
      }),
    )
    .toBe(true)
const grant = (page: Page) =>
  page.evaluate(() => document.documentElement.dispatchEvent(new Event('grant-test-mic')))
const deny = (page: Page, denied: boolean) =>
  page.evaluate((denied) => {
    ;(globalThis as VoiceFixture).denied = denied
  }, denied)
const lost = (page: Page, type: 'ended' | 'mute') =>
  page.evaluate((type) => {
    const track = (globalThis as VoiceFixture).mic
    if (type === 'ended') track.stop()
    track.dispatchEvent(new Event(type))
  }, type)
const switchOutput = (page: Page) =>
  page.evaluate(() => {
    const state = globalThis as VoiceFixture
    state.output = state.output === 'Headset' ? 'Speaker' : 'Headset'
    navigator.mediaDevices.dispatchEvent(new Event('devicechange'))
  })
const hideWindow = (page: Page) =>
  page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    document.dispatchEvent(new Event('visibilitychange'))
    Reflect.deleteProperty(document, 'hidden')
    document.dispatchEvent(new Event('visibilitychange'))
  })
const read = async (page: Page) => {
  await page.locator('.assistant .bubble').last().press('Shift+F10')
  await page.getByRole('menuitem', { name: 'Read aloud', exact: true }).press('Enter')
}
// Taking turns only. Talking over a reply has its own test.
const turnTaking = { voice: { barge_in: false } }
const quiet = (page: Page, on: boolean) =>
  page.evaluate((on) => { document.documentElement.dataset.quiet = String(on) }, on)
const submits = ({ server }: Session) => server.calls.filter((c) => c.method === 'prompt.submit')

test.afterEach(async ({ hq }, info) => {
  // These tests check every request themselves.
  if (info.tags.includes('@voice-request')) return
  const expected = info.tags.includes('@talk-turn')
    ? [expect.objectContaining({ method: 'prompt.submit', profile: 'jasper', params: expect.objectContaining({ text: 'hold the line' }) })]
    : []
  expect(
    hq.server.calls.filter((c) =>
      ['prompt.submit', 'file.attach', 'clarify.respond', 'approval.respond'].includes(c.method),
    ),
  ).toEqual(expected)
})

test('Mac dictation shortcut ignores release and repeat, recovers from denial and corrects only new words', async ({
  hq,
}) => {
  test.skip(process.platform !== 'darwin')
  const { page, server } = hq
  await setup(hq, { dictationKey: 'KeyD' })
  const requests = services(server, (q) =>
    q.path === '/api/audio/transcribe' ? { transcript: 'Har miss, check the note.' } : 404,
  )
  const draft = page.locator('#composer')
  await draft.fill('Keep har miss')
  await deny(page, true)
  await page.keyboard.press('Control+Meta+d')
  await expect(page.getByRole('status')).toContainText(/microphone|denied/i)
  await expect(draft).toHaveValue('Keep har miss')
  await deny(page, false)
  await draft.focus()
  await page.keyboard.down('Control')
  await page.keyboard.down('Meta')
  await page.keyboard.down('d')
  await live(page, 1)
  await page.keyboard.down('d')
  await page.keyboard.up('d')
  await page.keyboard.up('Meta')
  await page.keyboard.up('Control')
  await expect(button(page, 'Finish recording')).toBeEnabled()
  await expect(page.locator('html')).toHaveAttribute('data-mics', '1')
  await recorded(page)
  await page.keyboard.press('Control+Meta+d')
  await live(page, 0)
  await expect(draft).toHaveValue('Keep har miss Hermes, check the note.')
  expect(requests.filter((q) => q.path === '/api/audio/transcribe').map((q) => q.profile)).toEqual(['jasper'])
})

test('a discarded permission wait never starts recording or supersedes the next capture', async ({ hq }) => {
  const { page, server } = hq
  await setup(hq, {}, true)
  const requests = services(server, () => 503)
  const draft = page.locator('#composer')
  await draft.fill('Keep this draft')
  await button(page, 'Start voice input').press('Enter')
  await live(page, 1)
  await button(page, 'Discard recording').press('Enter')
  await grant(page)
  await live(page, 0)
  await expect(draft).toHaveValue('Keep this draft')
  expect(await page.evaluate(() => (globalThis as VoiceFixture).starts)).toBe(0)
  await button(page, 'Start voice input').click()
  await live(page, 1)
  await grant(page)
  await recorded(page)
  await button(page, 'Discard recording').press('Enter')
  await live(page, 0)
  await expect(draft).toHaveValue('Keep this draft')
  expect(await page.evaluate(() => (globalThis as VoiceFixture).starts)).toBe(1)
  await button(page, 'Start voice input').click()
  await live(page, 1)
  await grant(page)
  await recorded(page)
  await page.getByTitle('Atlas', { exact: true }).click()
  await live(page, 0)
  await expect(draft).toHaveValue('')
  await jasper(page)
  await expect(draft).toHaveValue('Keep this draft')
  expect(requests.filter((q) => q.path.includes('transcribe'))).toEqual([])
})

test('late dictation after wake or reconnect cannot append to a draft', async ({ hq }) => {
  const { page, server } = hq
  await setup(hq)
  const pending: (() => void)[] = []
  services(server, (q) =>
    q.path === '/api/audio/transcribe'
      ? new Promise((resolve) => pending.push(() => resolve({ transcript: 'Stale words.' })))
      : 404,
  )
  const draft = page.locator('#composer')
  await draft.fill('Keep this draft')
  for (const event of [
    { kind: 'awake' },
    { kind: 'connection', profile: 'jasper', state: 'reconnecting' },
  ] as const) {
    await button(page, 'Start voice input').click()
    await recorded(page)
    await button(page, 'Finish recording').press('Enter')
    await live(page, 0)
    await expect.poll(() => pending.length).toBe(1)
    await packet(hq, event)
    if (event.kind === 'connection')
      await packet(hq, { kind: 'connection', profile: 'jasper', state: 'online' })
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())))
    pending.shift()!()
    await expect(button(page, 'Start voice input')).toBeEnabled()
    await expect(draft).toHaveValue('Keep this draft')
  }
})

test('muting while Talk is opening releases a late grant and changing speakers never opens a second mic', async ({
  hq,
}) => {
  const { page, server } = hq
  await setup(hq, {}, true)
  const requests = services(server, () => 503)
  await button(page, 'Start voice chat').press('Enter')
  await openCall(page)
  await live(page, 1)
  await button(page, 'Turn off speaker').click()
  await button(page, 'Turn on speaker').click()
  await expect(page.locator('html')).toHaveAttribute('data-mics', '1')
  await button(page, 'Mute microphone').press('Enter')
  await grant(page)
  await live(page, 0)
  expect(await page.evaluate(() => (globalThis as VoiceFixture).starts)).toBe(0)
  await button(page, 'Unmute microphone').press('Enter')
  await live(page, 1)
  await grant(page)
  await recorded(page)
  await button(page, 'Minimize call').press('Enter')
  const call = page.getByRole('group', { name: 'Voice chat', exact: true })
  await expect(call).toContainText('Jasper · Listening')
  await page.getByTitle('Atlas', { exact: true }).click()
  await expect(page.locator('.chat-title')).toContainText('Atlas')
  await expect(call).toContainText('Jasper · Listening')
  await live(page, 1)
  await expect(page.locator('html')).toHaveAttribute('data-mics', '2')
  await call.getByRole('button', { name: 'End call' }).press('Enter')
  await expect(call).toHaveCount(0)
  await live(page, 0)
  expect(requests.filter((q) => q.path.includes('transcribe'))).toEqual([])
})

test('Mac live words recover from unavailable speech, correct interim and final text, and discard cleanly', async ({
  hq,
}) => {
  test.skip(process.platform !== 'darwin')
  const { page, app, server } = hq
  await setup(hq, { recognition: 'mac', gatewayTranscription: false })
  const requests = services(server, () => 403)
  // No helper is launched. Only the PCM pipe and the JSON response are simulated.
  await app.evaluate(() => {
    const cp = process.getBuiltinModule('child_process')
    const { PassThrough } = process.getBuiltinModule('stream')
    const { EventEmitter } = process.getBuiltinModule('events')
    let attempts = 0
    cp.spawn = ((bin: string, args: string[]) => {
      if (
        bin !== '/usr/bin/xcrun' ||
        !args.includes('listen') ||
        !args.some((v) => v.endsWith('LiveWords.swift'))
      )
        throw Error('Unexpected subprocess during dictation')
      const stdin = new PassThrough()
      const stdout = new PassThrough()
      const child = Object.assign(new EventEmitter(), {
        stdin,
        stdout,
        exitCode: null,
        kill() {
          stdin.destroy()
          stdout.destroy()
          child.emit('close')
        },
      })
      const denied = ++attempts === 1
      stdin.once('data', () =>
        stdout.write(
          JSON.stringify(denied ? { type: 'error' } : { type: 'partial', text: 'Har miss' }) + '\n',
        ),
      )
      stdin.on('end', () =>
        stdout.end(JSON.stringify({ type: 'final', transcript: 'Har miss has notes.' }) + '\n'),
      )
      return child
    }) as unknown as typeof cp.spawn
  })
  const draft = page.locator('#composer')
  await draft.fill('Keep har miss')
  await button(page, 'Start voice input').click()
  await recorded(page)
  await button(page, 'Finish recording').click()
  await expect(page.getByRole('status')).toContainText(here('No words heard on this Mac'))
  await expect(draft).toHaveValue('Keep har miss')
  for (const action of ['Discard recording', 'Finish recording']) {
    await button(page, 'Start voice input').click()
    await expect(page.locator('.listening > .ellipsis')).toHaveText('Hermes')
    await recorded(page)
    await button(page, action).press('Enter')
    await live(page, 0)
    await expect(draft).toHaveValue(
      action === 'Discard recording' ? 'Keep har miss' : 'Keep har miss Hermes has notes.',
    )
  }
  expect(requests.filter((q) => q.path.includes('transcribe'))).toEqual([])
})

test('microphone diagnostics release on interruption and remain idle when reached through direct search', async ({
  hq,
}) => {
  const { page, server } = hq
  await setup(hq)
  const requests = services(server, () => 404)
  await hq.resize(1440, 900)
  const draft = page.locator('#composer')
  await draft.fill('Keep this draft')
  await button(page, 'Settings').click()
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true })
  await dialog.getByRole('navigation').getByRole('button', { name: 'Voice & microphone' }).press('Enter')
  const testMic = dialog.getByRole('button', { name: /Test microphone/ })
  await deny(page, true)
  await testMic.click()
  await expect(dialog).toContainText('Microphone unavailable')
  await deny(page, false)
  await testMic.click()
  await live(page, 1)
  await expect(dialog.getByRole('meter')).toBeVisible()
  await lost(page, 'mute')
  await live(page, 0)
  await expect(dialog).toContainText('Microphone interrupted')
  await testMic.click()
  await live(page, 1)
  await packet(hq, { kind: 'awake' })
  await live(page, 0)
  await page.keyboard.press('Escape')
  await hq.resize(520, 500)
  await button(page, 'Search').press('Enter')
  const input = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
  await input.fill('Test microphone')
  await input.press('Enter')
  await expect(testMic).toBeFocused()
  await live(page, 0)
  await testMic.press('Enter')
  await live(page, 1)
  await page.keyboard.press('Escape')
  await live(page, 0)
  await button(page, 'Search').press('Enter')
  await input.fill('Play test sound')
  await input.press('Enter')
  await expect(button(page, 'Play test sound')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(draft).toHaveValue('Keep this draft')
  expect(await page.evaluate(() => (globalThis as VoiceFixture).starts)).toBe(0)
  expect(requests.filter((q) => q.path.includes('transcribe'))).toEqual([])
})

test('pinned Favorites opens Talk for the intended Bot and a corrected stop phrase ends it with the draft intact', async ({
  hq,
}) => {
  const { page, server } = hq
  const item = { ...createAction('talk', 'main', 'jasper'), name: 'Talk to Jasper' }
  await setup(hq, { workspacePins: ['quick-actions'], quickBoard: { tiles: [item], pages: [] } })
  const requests = services(server, (q) =>
    q.path === '/api/audio/transcribe' ? { transcript: 'Har miss, stop listening!' } : 404,
  )
  const draft = page.locator('#composer')
  await draft.fill('Keep this draft')
  await hq.resize(1440, 900)
  await page
    .getByRole('navigation', { name: 'Workspace' })
    .getByRole('button', { name: 'Favorites', exact: true })
    .press('Enter')
  await page
    .getByRole('main', { name: 'Favorites' })
    .getByRole('button', { name: 'Talk to Jasper', exact: true })
    .click()
  const call = page.getByRole('group', { name: 'Voice chat', exact: true })
  await expect(call).toContainText('Jasper')
  await recorded(page)
  await button(page, 'Finish speaking').press('Enter')
  await expect(call).toHaveCount(0)
  await expect(page.locator('.voice-ended')).toHaveText(/^Voice chat ended · 0:\d\d$/)
  await live(page, 0)
  await expect(draft).toHaveValue('Keep this draft')
  expect(requests.filter((q) => q.path.includes('transcribe')).map((q) => q.profile)).toEqual(['jasper'])
})

test('an ordinary question stops Talk, reads only on request and leaves a corrected answer for review', async ({
  hq,
}) => {
  const { page, server } = hq
  await setup(hq)
  const requests = services(server, (q) =>
    q.path === '/api/audio/transcribe' ? { transcript: 'after lunch with Har miss' } : 404,
  )
  await button(page, 'Start voice chat').click()
  await openCall(page)
  await live(page, 1)
  await packet(hq, {
    kind: 'request',
    profile: 'jasper',
    sid: 'jasper-main',
    request: {
      id: 'fixture-question',
      title: 'Which day?',
      generation: 1,
      type: 'clarify',
      choices: ['Monday', 'Friday'],
    },
  })
  await live(page, 0)
  const dialog = page.getByRole('dialog', { name: 'Voice chat', exact: true })
  await expect(dialog).toContainText('Review your answer')
  expect(await page.evaluate(() => (globalThis as VoiceFixture).spoken)).toEqual([])
  await button(page, 'Hear question').press('Enter')
  await expect
    .poll(() => page.evaluate(() => (globalThis as VoiceFixture).spoken))
    .toEqual([['Which day? Monday Friday', 'Maple', 1.25]])
  await button(page, 'Turn off speaker').click()
  await expect(button(page, 'Hear question')).toBeDisabled()
  expect(await page.evaluate(() => !!(globalThis as VoiceFixture).reading)).toBe(false)
  await hq.resize(520, 500)
  const input = dialog.getByRole('textbox', { name: 'Your answer' })
  await input.fill('Monday')
  await button(page, 'Dictate answer').press('Enter')
  await live(page, 1)
  await button(page, 'Cancel dictation').press('Enter')
  await live(page, 0)
  await expect(input).toHaveValue('Monday')
  await button(page, 'Dictate answer').press('Enter')
  await recorded(page)
  const submit = dialog.getByRole('button', { name: 'Submit', exact: true })
  await expect(submit).toBeDisabled()
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
    await expect(button(page, 'Finish answer')).toBeInViewport({ ratio: 1 })
    await expect(button(page, 'End call')).toBeInViewport({ ratio: 1 })
  }
  await button(page, 'Finish answer').press('Enter')
  await live(page, 0)
  await expect(input).toHaveValue('Monday after lunch with Hermes')
  await expect(submit).toBeEnabled()
  await button(page, 'End call').press('Enter')
  await expect(dialog).toBeHidden()
  expect(requests.filter((q) => q.path.includes('transcribe')).map((q) => q.profile)).toEqual(['jasper'])
})

test('a recorder stopping before an ended event cannot transcribe a partial turn', async ({ hq }) => {
  const { page, server } = hq
  await setup(hq)
  const requests = services(server, () => ({ transcript: 'Stop listening.' }))
  const dialog = page.getByRole('dialog', { name: 'Voice chat', exact: true })
  await button(page, 'Start voice chat').click()
  await openCall(page)
  await recorded(page)
  await page.evaluate(() => {
    // Track.stop() changes readyState without dispatching an ended event.
    const { mic, recorder } = globalThis as VoiceFixture
    mic.stop()
    if (recorder.state === 'recording') recorder.stop()
  })
  await live(page, 0)
  await expect(dialog).toContainText('Call paused')
  expect(requests.filter((q) => q.path.includes('transcribe'))).toEqual([])
  await button(page, 'End call').click()
})

test('Talk retries denied access, ignores another Bot reconnecting and ends on gateway release', async ({
  hq,
}) => {
  const { page, server } = hq
  await setup(hq)
  const requests = services(server, () => 503)
  const dialog = page.getByRole('dialog', { name: 'Voice chat', exact: true })
  await deny(page, true)
  await button(page, 'Start voice chat').press('Enter')
  await openCall(page)
  await expect(dialog).toContainText('Microphone access is off')
  await live(page, 0)
  await deny(page, false)
  await button(page, 'Try again').press('Enter')
  await recorded(page)
  await packet(hq, { kind: 'connection', profile: 'atlas', state: 'reconnecting' })
  await expect(dialog).toContainText('Listening')
  await live(page, 1)
  await packet(hq, { kind: 'releaseTools' })
  await live(page, 0)
  await expect(dialog).toBeHidden()
  await expect(page.locator('.chat-title')).toContainText('Jasper')
  expect(requests.filter((q) => q.path.includes('transcribe'))).toEqual([])
})

test('Talk discards interrupted words, pauses after microphone loss, and honors Dock mute and end', async ({
  hq,
}) => {
  const { page, server } = hq
  await setup(hq)
  const calls = services(server, () => ({ transcript: 'Stop listening.' }))
  const dialog = page.getByRole('dialog', { name: 'Voice chat', exact: true })
  await button(page, 'Start voice chat').press('Enter')
  await openCall(page)
  await live(page, 1)
  await packet(hq, { kind: 'navigate', action: 'desk.talkMute' })
  await live(page, 0)
  await expect(dialog).toContainText('Microphone muted')
  await packet(hq, { kind: 'navigate', action: 'desk.talkMute' })
  await live(page, 1)
  await expect
    .poll(() =>
      dialog
        .locator('.voice-orb')
        .evaluate((el) => Number((el as HTMLElement).style.getPropertyValue('--level'))),
    )
    .toBeGreaterThan(1)
  await lost(page, 'ended')
  await live(page, 0)
  await expect(dialog).toContainText('Call paused')
  await expect(dialog).toContainText(/microphone/i)
  expect(calls.filter((q) => q.path.includes('transcribe'))).toHaveLength(0)
  await button(page, 'Try again').press('Enter')
  await live(page, 1)
  await packet(hq, { kind: 'navigate', action: 'desk.talkEnd' })
  await expect(dialog).toBeHidden()
  await live(page, 0)
})

test('Talk pauses on input mute, wake and connection loss and requires deliberate retry', async ({ hq }) => {
  const { page, server } = hq
  await setup(hq)
  const calls = services(server, () => ({ transcript: 'Stop listening.' }))
  const dialog = page.getByRole('dialog', { name: 'Voice chat', exact: true })
  await button(page, 'Start voice chat').click()
  await openCall(page)
  await live(page, 1)
  await lost(page, 'mute')
  await live(page, 0)
  await expect(dialog).toContainText('Call paused')
  await button(page, 'Try again').click()
  await live(page, 1)
  await packet(hq, { kind: 'awake' })
  await live(page, 0)
  await expect(dialog).toContainText('Call paused')
  await button(page, 'Try again').click()
  await live(page, 1)
  await packet(hq, { kind: 'connection', profile: 'jasper', state: 'reconnecting' })
  await live(page, 0)
  await packet(hq, { kind: 'connection', profile: 'jasper', state: 'online' })
  await expect(dialog).toContainText('Call paused')
  await button(page, 'Try again').click()
  await live(page, 1)
  // Headphones come and go without ending the conversation.
  await switchOutput(page)
  await page.waitForTimeout(300)
  await live(page, 1)
  await expect(dialog).toContainText('Listening')
  await button(page, 'End call').click()
  expect(calls.filter((q) => q.path.includes('transcribe'))).toHaveLength(0)
})

test('manual reading uses the Bot’s voice and ends on a chat change, device switch or wake', async ({
  hq,
}) => {
  const { page } = hq
  await setup(hq)
  const reading = () => page.evaluate(() => !!(globalThis as VoiceFixture).reading)
  await read(page)
  await expect
    .poll(() => page.evaluate(() => (globalThis as VoiceFixture).spoken))
    .toEqual([['All set for Friday.', 'Maple', 1.25]])
  await page.getByTitle('Atlas', { exact: true }).click()
  await expect.poll(reading).toBe(false)
  await jasper(page)
  await read(page)
  await expect.poll(reading).toBe(true)
  await switchOutput(page)
  await expect.poll(reading).toBe(false)
  await read(page)
  await expect.poll(reading).toBe(true)
  await packet(hq, { kind: 'awake' })
  await expect.poll(reading).toBe(false)
  await read(page)
  await expect.poll(reading).toBe(true)
  await hideWindow(page)
  await expect.poll(reading).toBe(false)
  await read(page)
  await expect.poll(reading).toBe(true)
  await packet(hq, { kind: 'navigate', action: 'desk.here' })
  await expect(page.locator('.message')).toHaveCount(0)
  await expect(page.locator('.chat-title')).toContainText('Jasper')
  await expect.poll(reading).toBe(false)
})

test('reconnecting while gateway speech is pending invalidates the clip and the local fallback', async ({
  hq,
}) => {
  const { page, server } = hq
  await setup(hq, { gatewaySpeech: true, recoverSpeech: true })
  let respond!: () => void
  const requests = services(server, (q) =>
    q.path === '/api/audio/speak'
      ? new Promise((resolve) => {
          respond = () => resolve(503)
        })
      : 404,
  )
  await read(page)
  await expect.poll(() => requests.filter((q) => q.path === '/api/audio/speak').length).toBe(1)
  await packet(hq, { kind: 'connection', profile: 'jasper', state: 'reconnecting' })
  await page.locator('.assistant .bubble').last().press('Shift+F10')
  try {
    await expect(page.getByRole('menuitem', { name: 'Read aloud', exact: true })).toBeVisible()
  } finally {
    respond()
  }
  await page.keyboard.press('Escape')
  await packet(hq, { kind: 'connection', profile: 'jasper', state: 'online' })
  await expect(page.locator('.message')).toHaveCount(13)
  expect(await page.evaluate(() => (globalThis as VoiceFixture).spoken)).toEqual([])
})

// Two seconds of 8 kHz mono. A clip that can't be decoded would end the reading.
function silence() {
  const wav = Buffer.alloc(44 + 32_000)
  wav.write('RIFF', 0)
  wav.writeUInt32LE(wav.length - 8, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(8000, 24)
  wav.writeUInt32LE(16_000, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(32_000, 40)
  return wav
}
test('automatic replies use the chosen gateway voice, ignore a replay and stop when the window is hidden', async ({ hq }) => {
  const { page, server } = hq
  await setup(hq, { appearance: { 'hq.voice.readRepliesAloud': true }, gatewaySpeech: true })
  const requests = services(server, (q) =>
    q.path === '/api/audio/speak' ? { ok: true, data_url: 'data:audio/wav;base64,' + silence().toString('base64') } : 404)
  const event = (type: string, payload: Record<string, unknown>) =>
    packet(hq, {
      kind: 'chat',
      profile: 'jasper',
      sid: 'jasper-main',
      run: 'fictional-turn',
      type,
      payload,
    })
  const text = 'Two samples ready.'
  await event('message.start', {})
  await event('message.delta', { text })
  await event('message.complete', { text, status: 'completed' })
  const clips = () => requests.filter((q) => q.path === '/api/audio/speak').map((q) => q.body?.text)
  await expect.poll(clips).toEqual([text])
  const stop = button(page, 'Stop reading reply')
  await expect(stop).toBeVisible()
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await expect(stop).toBeVisible()
  await hideWindow(page)
  await expect(stop).toHaveCount(0)
  await event('message.complete', { text, status: 'completed' })
  await page.locator('.assistant .bubble').last().press('Shift+F10')
  await expect(page.getByRole('menuitem', { name: 'Read aloud', exact: true })).toBeVisible()
  expect(clips()).toEqual([text])
  expect(await page.evaluate(() => (globalThis as VoiceFixture).spoken)).toEqual([])
})

test('Dock memo supports slide cancellation, hands-free lock, hidden-window recovery and local review', async ({
  hq,
}) => {
  const { page, server, app } = hq
  await setup(hq)
  const calls = services(server, () => 503)
  await isolateTestPointer(app, page)
  const draft = page.locator('#composer')
  await draft.fill('Keep this caption')
  await packet(hq, { kind: 'navigate', action: 'desk.memo.jasper' })
  const dialog = page.getByRole('dialog', { name: 'Voice memo' })
  const mic = button(page, 'Record voice memo')
  const state = dialog.getByRole('status', { name: 'Microphone state' })
  for (const intent of ['cancel', 'lock']) {
    await mic.click({ trial: true })
    const box = (await mic.boundingBox())!
    const x = box.x + box.width / 2,
      y = box.y + box.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await expect(state).toContainText('Recording')
    await page.mouse.move(intent === 'cancel' ? x - 145 : x, intent === 'lock' ? y - 90 : y)
    await expect(state).toHaveText(intent === 'lock' ? 'Recording hands-free' : 'Release to cancel')
    await page.mouse.up()
    await live(page, intent === 'cancel' ? 0 : 1)
  }
  await expect(dialog.locator('time')).toHaveText(/0:0[1-9]/)
  await recorded(page)
  await hideWindow(page)
  await live(page, 0)
  await expect(dialog.getByRole('alert')).toContainText('hidden')
  await expect(dialog.locator('audio')).toBeVisible()
  // The words already in the message can go with it.
  await expect(button(page, 'Send memo')).toBeVisible()
  await expect(dialog).toContainText('The words and attachments in your message go with it.')
  await button(page, 'Playback speed 1 times').press('Enter')
  await expect(button(page, 'Playback speed 1.5 times')).toBeVisible()
  await button(page, 'Type transcript').click()
  await dialog.getByLabel('Transcript', { exact: true }).fill('Review the samples')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(draft).toHaveValue('Keep this caption')
  await button(page, 'Review unsent recording').press('Enter')
  await live(page, 0)
  await expect(dialog.getByRole('textbox', { name: 'Transcript' })).toHaveValue('Review the samples')
  await expect(button(page, 'Playback speed 1.5 times')).toBeVisible()
  expect(await dialog.locator('audio').evaluate((audio: HTMLAudioElement) => audio.playbackRate)).toBe(1.5)
  await button(page, 'Discard').press('Enter')
  await page.keyboard.press('Escape')
  await expect(button(page, 'Review unsent recording')).toHaveCount(0)
  await expect(draft).toHaveValue('Keep this caption')
  expect(calls.filter((q) => q.path.includes('transcribe'))).toEqual([])
})

async function holdMemo(hq: Session) {
  const { page, app } = hq
  await isolateTestPointer(app, page)
  await hq.resize(520, 500)
  await button(page, 'Composer actions').click()
  await page.getByRole('menuitem', { name: 'Voice memo', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Voice memo' })
  const mic = button(page, 'Record voice memo')
  await mic.click({ trial: true })
  const box = (await mic.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await expect(dialog.locator('time')).toHaveText(/0:0[1-9]/)
  await recorded(page)
  return dialog
}

test('the composer microphone records while it is held and sends on release, and a quick click goes on hands-free', { tag: '@voice-request' }, async ({
  hq,
}) => {
  const { page, server, app } = hq
  await setup(hq, { appearance: { 'hq.voice.micButtonMode': 'memo' }, memoTranscription: false })
  await isolateTestPointer(app, page)
  const mic = page.locator('.compose-bar').getByRole('button', { name: 'Record voice memo' })
  const dialog = page.getByRole('dialog', { name: 'Voice memo' })
  const press = async () => {
    await mic.click({ trial: true })
    const box = (await mic.boundingBox())!
    const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    await page.mouse.move(at.x, at.y)
    await page.mouse.down()
    await expect(dialog.getByRole('status', { name: 'Microphone state' })).toContainText('Recording')
    return at
  }
  const at = await press()
  await page.mouse.move(at.x - 160, at.y)
  await expect(dialog).toContainText('Release to cancel')
  await page.mouse.up()
  await expect(dialog).toHaveCount(0)
  await live(page, 0)
  await mic.click()
  await expect(dialog.getByRole('status', { name: 'Microphone state' })).toHaveText('Recording hands-free')
  await expect(dialog.locator('time')).toHaveText(/0:0[1-9]/)
  await recorded(page)
  await button(page, 'Stop recording').click()
  await expect(dialog.locator('audio')).toBeVisible()
  await button(page, 'Discard').click()
  await page.keyboard.press('Escape')
  const sent = () => server.calls.filter((c) => c.method === 'prompt.submit')
  expect(sent()).toHaveLength(0)
  await press()
  await expect(dialog.locator('time')).toHaveText(/0:0[1-9]/)
  await recorded(page)
  await page.mouse.up()
  await expect(dialog).toHaveCount(0)
  await expect.poll(() => sent().length).toBe(1)
  await live(page, 0)
})

test('holding the dictation button sends the words on release', { tag: '@voice-request' }, async ({ hq }) => {
  const { page, server, app } = hq
  await setup(hq)
  services(server, (q) => q.path === '/api/audio/transcribe' ? { transcript: 'Book the table' } : 404)
  await isolateTestPointer(app, page)
  const mic = button(page, 'Start voice input')
  await mic.click({ trial: true })
  const box = (await mic.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await live(page, 1)
  await recorded(page)
  await page.waitForTimeout(1100)
  await page.mouse.up()
  await expect.poll(() => server.calls.filter((c) => c.method === 'prompt.submit').map((c) => c.params.text))
    .toEqual(['Book the table'])
  await expect(page.locator('#composer')).toHaveValue('')
})

test('disconnecting after a long release leaves the voice memo and delayed transcript in review', async ({
  hq,
}) => {
  const { page, server } = hq
  await setup(hq)
  let complete!: () => void
  const requests = services(server, (q) =>
    q.path === '/api/audio/transcribe'
      ? new Promise((resolve) => {
          complete = () => resolve({ transcript: 'Sample for Har miss.' })
        })
      : 404,
  )
  const dialog = await holdMemo(hq)
  await page.mouse.up()
  await live(page, 0)
  await expect.poll(() => requests.filter((q) => q.path === '/api/audio/transcribe').length).toBe(1)
  // Remain offline until the release has been revoked and the take is in review.
  await packet(hq, { kind: 'connection', profile: 'default', state: 'offline' })
  await expect(dialog).toContainText('Review your draft before sending.')
  await expect(button(page, 'Send memo')).toHaveCount(0)
  complete()
  await expect(dialog.getByRole('alert')).toContainText('Recording interrupted')
  await expect(dialog.getByRole('textbox', { name: 'Transcript' })).toHaveValue('Sample for Hermes.')
  await expect(dialog.locator('audio')).toBeVisible()
  await packet(hq, { kind: 'connection', profile: 'default', state: 'online' })
  await expect(button(page, 'Add to draft')).toBeEnabled()
  await button(page, 'Discard').click()
  await page.keyboard.press('Escape')
  await expect(page.locator('#composer')).toHaveValue('')
  await expect(page.locator('.attachment-tray .memo-playback')).toHaveCount(0)
})

test('a held memo interrupted during recording requires review with the chosen preview speed', async ({
  hq,
}) => {
  const { page, server } = hq
  await setup(hq, { appearance: { 'hq.voice.memoSpeed': 1.5 } })
  const calls = services(server, () => 503)
  const dialog = await holdMemo(hq)
  await lost(page, 'ended')
  await page.mouse.up()
  await live(page, 0)
  await expect(dialog.getByRole('alert')).toContainText(/microphone/i)
  const audio = dialog.locator('audio')
  await expect(audio).toBeVisible()
  await expect(button(page, 'Playback speed 1.5 times')).toBeVisible()
  expect(await audio.evaluate((a: HTMLAudioElement) => a.playbackRate)).toBe(1.5)
  await audio.evaluate((a: HTMLAudioElement) => a.play())
  await switchOutput(page)
  await expect.poll(() => audio.evaluate((a: HTMLAudioElement) => a.paused)).toBe(true)
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await expect(button(page, 'Add to draft')).toBeInViewport({ ratio: 1 })
    await expect(button(page, 'Discard')).toBeInViewport({ ratio: 1 })
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  }
  await button(page, 'Discard').press('Enter')
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  expect(calls.filter((q) => q.path.includes('transcribe'))).toHaveLength(0)
})

// No ICE negotiation or networking. The renderer gets a local data channel
// and a fixed, microphone-only answer from the fictional gateway.
type PeerFixture = VoiceFixture & {
  channel: RTCDataChannel
  voiceFrames: Record<string, unknown>[]
}
async function livePeer(hq: Session) {
  const { page, server } = hq
  await setup(hq, { talkEngine: { jasper: 'gpt-live' } })
  const sdp = 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n'
  let calls = 0
  const http = services(server, (q) => {
    if (q.path.endsWith('/status')) return { engines: { 'gpt-live': { available: true } } }
    if (q.path.endsWith('/session'))
      return { transport: { type: 'webrtc', sdp }, release_id: 'call-' + ++calls }
    if (q.path.endsWith('/release')) return { ok: true }
    return 404
  })
  await page.evaluate((sdp) => {
    const state = globalThis as PeerFixture
    state.voiceFrames = []
    Object.defineProperty(window, 'RTCPeerConnection', {
      value: class {
        iceGatheringState = 'complete'
        localDescription = { sdp }
        addTrack() {
          return { replaceTrack: async () => {} }
        }
        createDataChannel() {
          return (state.channel = {
            readyState: 'open',
            send: (json: string) => state.voiceFrames.push(JSON.parse(json)),
            close() {},
          } as unknown as RTCDataChannel)
        }
        async createOffer() {
          return this.localDescription
        }
        async setLocalDescription() {}
        async setRemoteDescription() {
          state.channel.onopen?.call(state.channel, new Event('open'))
        }
        close() {}
      },
    })
  }, sdp)
  const draft = page.locator('#composer')
  await draft.fill('Keep these words with Jasper.')
  await button(page, 'Composer actions').press('Enter')
  await page.getByRole('menuitem', { name: 'Start voice chat', exact: true }).press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Live voice chat' })
  const emit = (...events: object[]) =>
    page.evaluate((events) => {
      const { channel } = globalThis as PeerFixture
      for (const event of events)
        channel.onmessage?.call(channel, new MessageEvent('message', { data: JSON.stringify(event) }))
    }, events)
  const start = async () => {
    await button(page, 'Start GPT-Live').click()
    await openCall(page)
    await expect(dialog).toContainText('Listening')
    await live(page, 1)
  }
  const releases = () => http.filter((q) => q.path.endsWith('/release')).map((q) => q.body.release_id)
  const frames = () => page.evaluate(() => (globalThis as PeerFixture).voiceFrames)
  return { http, dialog, draft, start, emit, frames, releases }
}

test('live Talk keeps muted words out of requests and handles a declined handoff and duplicate once', async ({
  hq,
}) => {
  const { page } = hq
  const { http, dialog, draft, start, emit, frames, releases } = await livePeer(hq)
  await hq.resize(520, 500)
  const picker = dialog.getByLabel('Bot for voice requests')
  await picker.selectOption('scout')
  await dialog.getByRole('switch', { name: 'Review transcript after call' }).press('Space')
  await start()
  const history = JSON.stringify(http.find((q) => q.path.endsWith('/session'))?.body.history)
  expect(history).toContain('All set for Friday.')
  expect(history).not.toContain('Keep these words')
  const words = (delta: string) => ({ type: 'session.input_transcript.delta', delta })
  const ask = (id: string) => ({ type: 'session.delegation.created', delegation: { id } })
  await button(page, 'Mute microphone').press('Enter')
  expect(await page.evaluate(() => (globalThis as VoiceFixture).mic.enabled)).toBe(false)
  await emit(words('Do not hand this off.'), ask('muted'))
  await expect(dialog).toContainText('Microphone muted')
  await expect(dialog).not.toContainText('Do not hand this off')
  await button(page, 'Unmute microphone').press('Enter')
  await emit(words('Har '), words('miss, check the samples.'), ask('one'), ask('one'))
  await expect(dialog).toContainText('Review spoken request')
  await expect(dialog).toContainText('Hermes, check the samples.')
  await expect(button(page, 'Send to Scout')).toBeInViewport()
  await expect(dialog).not.toContainText('Keep these words')
  await emit(ask('busy'), ask('busy'))
  await button(page, 'Decline').press('Enter')
  await emit(ask('one'), ask('busy'))
  await expect(dialog).toContainText('Listening')
  expect(
    (await frames()).filter((f) => f.type === 'session.commentary.append').map((f) => f.delegation_id),
  ).toEqual(['muted', 'busy', 'one'])
  await button(page, 'Interrupt voice').click()
  await button(page, 'End call').click()
  await live(page, 0)
  await expect.poll(releases).toEqual(['call-1'])
  await expect(draft).toHaveValue('Keep these words with Jasper.')
})

test('live speech access and an expired session can be retried without replaying the last call', async ({
  hq,
}) => {
  const { page } = hq
  const { http, dialog, draft, start, emit, releases } = await livePeer(hq)
  const share = dialog.getByRole('switch', { name: 'Share recent chat' })
  await expect(share).toHaveAttribute('aria-checked', 'true')
  await dialog.getByText('Review shared text', { exact: true }).press('Enter')
  await expect(dialog).toContainText('All set for Friday.')
  await expect(dialog).not.toContainText('Keep these words')
  await share.press('Space')
  await dialog.getByRole('switch', { name: 'Review transcript after call' }).press('Space')
  await deny(page, true)
  await button(page, 'Start GPT-Live').press('Enter')
  const stopped = page.getByRole('group', { name: 'Live voice chat' })
  await expect(stopped).toContainText('Voice Stopped')
  await expect(stopped).toContainText('Allow microphone access')
  await expect(stopped.getByRole('button', { name: process.platform === 'win32' ? 'Open Windows Settings' : 'Open System Settings' })).toBeVisible()
  await openCall(page)
  await expect(dialog).toContainText('Allow microphone access')
  await live(page, 0)
  expect(http.filter((q) => q.path.endsWith('/session'))).toEqual([])
  await deny(page, false)
  await start()
  const spoken = { type: 'session.input_transcript.delta', event_id: 'part', delta: 'Good morning.' }
  const reply = { type: 'session.output_transcript.delta', event_id: 'reply', delta: 'Hello.' }
  await emit(spoken, spoken, reply, reply)
  await expect(dialog.locator('.live-lines p')).toHaveText(['You Good morning.', 'Jasper Hello.'])
  await emit({ type: 'error', error: { code: 'token_expired', message: 'fixture provider details' } })
  // The conversation goes on with the standard voice.
  const standard = page.getByRole('dialog', { name: 'Voice chat', exact: true })
  await expect(standard).toContainText('Using the standard voice instead')
  await expect(standard).toContainText('Listening')
  await expect(standard).not.toContainText('fixture provider details')
  await live(page, 1)
  await expect.poll(releases).toEqual(['call-1'])
  await button(page, 'End call').click()
  await live(page, 0)
  const words = page.getByRole('dialog', { name: 'Review voice transcript' })
  await expect(words).toContainText('Good morning.')
  await button(page, 'Discard').click()
  await expect(words).toHaveCount(0)
  // Answered once, so the next call starts without the form.
  await button(page, 'Composer actions').press('Enter')
  await page.getByRole('menuitem', { name: 'Start voice chat', exact: true }).press('Enter')
  await openCall(page)
  await expect(dialog).toContainText('Listening')
  await live(page, 1)
  await expect(dialog.locator('.live-lines p')).toHaveCount(0)
  expect(http.filter((q) => q.path.endsWith('/session')).every((q) => !q.body.history)).toBe(true)
  await packet(hq, { kind: 'navigate', action: 'desk.talkEnd' })
  await live(page, 0)
  await expect.poll(releases).toEqual(['call-1', 'call-2'])
  await expect(draft).toHaveValue('Keep these words with Jasper.')
})

test('live Talk survives minimize and audio route changes but releases on a lost microphone and wake', async ({
  hq,
}) => {
  const { page } = hq
  const { dialog, draft, start, emit, releases } = await livePeer(hq)
  await dialog.getByRole('switch', { name: 'Review transcript after call' }).press('Space')
  await start()
  await emit({ type: 'session.input_transcript.delta', delta: 'Review the samples.' })
  await expect(dialog).toContainText('Review the samples.')
  await lost(page, 'mute')
  await live(page, 0)
  await expect(dialog).toContainText('Microphone input stopped')
  await expect.poll(releases).toEqual(['call-1'])
  await hq.resize(520, 500)
  const review = dialog.getByText('Review recent transcript', { exact: true })
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
    await review.press('Enter')
    await expect(dialog.getByText('Review the samples.', { exact: false })).toBeInViewport()
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    await review.press('Enter')
  }
  await start()
  await expect(dialog).not.toContainText('Review the samples.')
  await emit({ type: 'session.delegation.created', delegation: { id: 'old' } })
  await expect(dialog).not.toContainText('Review spoken request')
  await button(page, 'Minimize call').press('Enter')
  await expect(dialog).toHaveCount(0)
  await hideWindow(page)
  await live(page, 1)
  await button(page,'Settings').click()
  await page.keyboard.press('Escape')
  await hq.resize(1440, 900)
  await page.getByTitle('Scout', { exact: true }).click()
  await expect(page.locator('.chat-title')).toContainText('Scout')
  await expect(page.locator('.floating-call')).toContainText('Jasper')
  await live(page, 1)
  await page.getByTitle('Jasper', { exact: true }).click()
  await button(page, 'Open call').click()
  await expect(dialog).toContainText('Listening')
  await switchOutput(page)
  await expect(button(page,'Turn off speaker')).toBeVisible()
  const microphones = Number(await page.locator('html').getAttribute('data-mics'))
  await page.evaluate(() => {
    ;(globalThis as VoiceFixture).input = 'Headset'
    navigator.mediaDevices.dispatchEvent(new Event('devicechange'))
  })
  // The call moves to the new microphone by itself and stays open.
  await expect(page.locator('html')).toHaveAttribute('data-mics', String(microphones + 1))
  await live(page, 1)
  await expect(dialog).toContainText('Listening')
  await expect(button(page, 'Mute microphone')).toBeVisible()
  expect(releases()).toEqual(['call-1'])
  await packet(hq, { kind: 'awake' })
  await live(page, 0)
  await expect.poll(releases).toEqual(['call-1', 'call-2'])
  await button(page, 'Use standard voice').press('Enter')
  await live(page, 1)
  await button(page, 'End call').click()
  await live(page, 0)
  await expect(draft).toHaveValue('Keep these words with Jasper.')
})

test('an intrinsic microphone mute and Mac inactivity each close one live call without automatic resumption', async ({
  hq,
}) => {
  const { page, app } = hq
  const { dialog, draft, start, releases } = await livePeer(hq)
  await start()
  await lost(page, 'mute')
  await live(page, 0)
  await expect(dialog).toContainText('Microphone input stopped')
  await expect.poll(releases).toEqual(['call-1'])
  const expected = ['call-1']
  for (const [off, on] of [
    ['lock-screen', 'unlock-screen'],
    ['user-did-resign-active', 'user-did-become-active'],
    ['suspend', 'resume'],
  ] as const) {
    await start()
    await app.evaluate(({ powerMonitor }, event) => {
      powerMonitor.emit(event)
      powerMonitor.emit(event)
    }, off)
    await live(page, 0)
    await expect(dialog).toContainText(here('Your Mac became inactive'))
    expected.push('call-' + (expected.length + 1))
    await expect.poll(releases).toEqual(expected)
    await app.evaluate(({ powerMonitor }, event) => {
      powerMonitor.emit(event)
    }, on)
    await expect(button(page, 'Start GPT-Live')).toBeEnabled()
    await live(page, 0)
  }
  await expect(button(page, 'End call')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(draft).toHaveValue('Keep these words with Jasper.')
  expect(releases()).toEqual(expected)
})

test('a remembered live call starts at once, knows the recent chat and sends its request while another chat is open', { tag: '@voice-request' }, async ({
  hq,
}) => {
  const { page } = hq
  const { http, dialog, draft, start, emit, frames, releases } = await livePeer(hq)
  await expect(dialog.getByRole('switch', { name: 'Send spoken requests automatically' })).toHaveAttribute('aria-checked', 'true')
  await start()
  await button(page, 'End call').click()
  await expect(dialog).toHaveCount(0)
  await draft.fill('')
  await button(page, 'Start voice chat').click()
  await openCall(page)
  await expect(dialog).toContainText('Listening')
  await expect(button(page, 'Start GPT-Live')).toHaveCount(0)
  const sessions = http.filter((q) => q.path.endsWith('/session'))
  expect(sessions).toHaveLength(2)
  // Each call says once that it is connected and listening.
  expect(await page.evaluate(() => (globalThis as VoiceFixture).sounds.filter((src) => src.includes('voice-connected')).length)).toBe(2)
  for (const q of sessions) expect(JSON.stringify(q.body.history)).toContain('All set for Friday.')
  await button(page, 'Minimize call').click()
  await page.getByTitle('Scout', { exact: true }).click()
  await expect(page.locator('.chat-title')).toContainText('Scout')
  await emit(
    { type: 'session.input_transcript.delta', delta: 'Check the samples.' },
    { type: 'session.delegation.created', delegation: { id: 'away' } },
  )
  await expect.poll(() => submits(hq).length).toBe(1)
  expect(submits(hq)[0]).toMatchObject({
    profile: 'jasper',
    params: { session_id: 'jasper-main', text: 'Check the samples.', voice_turn: true },
  })
  // Spoken context is only added by hand.
  expect(String(submits(hq)[0].params.voice_context)).not.toContain('Check the samples.')
  await expect
    .poll(async () => (await frames()).some((f) => f.delegation_id === 'away' && String(f.content).includes('Check the samples.')))
    .toBe(true)
  const call = page.getByRole('group', { name: 'Live voice chat' })
  await expect(call).toContainText('Jasper · Listening')
  await expect(page.locator('.chat-title')).toContainText('Scout')
  await call.getByRole('button', { name: 'End call' }).click()
  await live(page, 0)
  await expect.poll(releases).toEqual(['call-1', 'call-2'])
  // The conversation goes into its own chat without a review, once.
  await expect.poll(() => submits(hq).length).toBe(2)
  expect(submits(hq)[1]).toMatchObject({ profile: 'jasper', params: { session_id: 'jasper-main' } })
  const saved = String(submits(hq)[1].params.text)
  expect(saved).toMatch(/^\[Voice chat transcript · 0:\d\d\]\n/)
  expect(saved).toContain('User: Check the samples.')
  expect(submits(hq)[1].params.voice_turn).toBeUndefined()
  await expect(page.getByRole('dialog', { name: 'Review voice transcript' })).toHaveCount(0)
  await expect(page.locator('.chat-title')).toContainText('Scout')
  await page.getByTitle('Jasper', { exact: true }).click()
  await expect(page.locator('.user-content .voice-record')).toHaveCount(1)
  await expect(page.locator('.chat')).not.toContainText('NO_REPLY')
  // The answers can be taken back.
  await button(page, 'Settings').click()
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
  await settings.getByRole('button', { name: 'Voice & microphone' }).click()
  await settings.getByRole('button', { name: 'Ask again' }).click()
  await expect(settings.getByRole('button', { name: 'Ask again' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await button(page, 'Start voice chat').click()
  await expect(button(page, 'Start GPT-Live')).toBeVisible()
  await live(page, 0)
})

test('a live call asks the question of a Bot aloud and sends the spoken choice while another chat is open', { tag: '@voice-request' }, async ({ hq }, info) => {
  const { page, server } = hq
  const { dialog, start, emit, frames, draft } = await livePeer(hq)
  await start()
  const said = (id: string, delta: string) => emit(
    { type: 'session.input_transcript.delta', delta },
    { type: 'session.delegation.created', delegation: { id } },
  )
  const answers = () => server.calls.filter((c) => c.method === 'clarify.respond')
  const asked = async (id: string) => (await frames()).filter((f) =>
    f.delegation_id === id && String(f.content).includes('Before I can go on, I need to know: Which day? The choices are: Friday, or Monday.')).length
  await said('first', 'clarify demo')
  await expect(dialog).toContainText('Listening for your answer…')
  await expect(dialog.getByRole('group', { name: 'Hermes request' })).toContainText('Which day?')
  await expect.poll(() => asked('first')).toBe(1)
  await live(page, 1)
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  await expect(dialog.getByRole('button', { name: 'Submit' })).toBeInViewport({ ratio: 1 })
  await page.screenshot({ path: info.outputPath('question.png') })
  await button(page, 'Minimize call').click()
  await page.getByTitle('Scout', { exact: true }).click()
  const call = page.getByRole('group', { name: 'Live voice chat' })
  await expect(call).toContainText('Jasper · Question')
  await said('second', 'The second one')
  await expect.poll(() => answers().length).toBe(1)
  expect(answers()[0]).toMatchObject({ profile: 'jasper', params: { prompt_id: 'p2', answer: 'Monday' } })
  // An answer goes to the running turn. It is not a new request.
  expect(submits(hq)).toHaveLength(1)
  await expect.poll(async () => (await frames()).filter((f) => String(f.content).includes('Decision received.')).length).toBe(1)
  await expect(call).toContainText('Jasper · Listening')
  expect(await asked('first')).toBe(1)
  // An approval still needs the person. The voice asks for it and the call goes on.
  await said('third', 'approval demo')
  await expect.poll(() => submits(hq).length).toBeGreaterThan(1)
  await expect.poll(async () => (await frames()).some((f) => String(f.content).includes('Should it go ahead? Say yes or no.'))).toBe(true)
  await live(page, 1)
  expect(server.calls.filter((c) => c.method === 'approval.respond')).toEqual([])
  await call.getByRole('button', { name: 'End call' }).click()
  await live(page, 0)
  expect(server.calls.filter((c) => c.method === 'approval.respond')).toEqual([])
  await expect(draft).not.toHaveValue(/Decision/)
})

test('a spoken answer waits for a review when automatic requests are off', { tag: '@voice-request' }, async ({ hq }) => {
  const { page, server } = hq
  const { dialog, start, emit } = await livePeer(hq)
  await dialog.getByRole('switch', { name: 'Send spoken requests automatically' }).press('Space')
  await start()
  const said = (id: string, delta: string) => emit(
    { type: 'session.input_transcript.delta', delta },
    { type: 'session.delegation.created', delegation: { id } },
  )
  const answers = () => server.calls.filter((c) => c.method === 'clarify.respond')
  await said('first', 'clarify demo')
  await button(page, 'Send to Jasper').click()
  await expect(dialog).toContainText('Listening for your answer…')
  await said('second', 'Friday please')
  await expect(dialog).toContainText('Review spoken answer')
  await expect(dialog).toContainText('Friday please')
  expect(answers()).toEqual([])
  await button(page, 'Decline').click()
  await expect(dialog).toContainText('Listening for your answer…')
  await said('third', 'Friday please')
  await button(page, 'Send answer').click()
  await expect.poll(() => answers().map((c) => c.params.answer)).toEqual(['Friday'])
  await expect(dialog).toContainText('Listening · Speak to interrupt')
  await button(page, 'End call').click()
  await live(page, 0)
})

test('a request waiting for review is sent to its own chat from another chat, and a typed stop phrase ends the call', { tag: '@voice-request' }, async ({ hq }, info) => {
  const { page } = hq
  const { dialog, start, emit, draft } = await livePeer(hq)
  await draft.fill('')
  await dialog.getByRole('switch', { name: 'Send spoken requests automatically' }).press('Space')
  await start()
  const said = (id: string, delta: string) => emit(
    { type: 'session.input_transcript.delta', delta },
    { type: 'session.delegation.created', delegation: { id } },
  )
  await button(page, 'Minimize call').click()
  await page.getByTitle('Scout', { exact: true }).click()
  const title = page.locator('.chat-title')
  await expect(title).toContainText('Scout')
  await said('away', 'Check the samples.')
  const call = page.getByRole('group', { name: 'Live voice chat' })
  await expect(call).toContainText('Jasper · Review request')
  await page.screenshot({ path: info.outputPath('away-bar.png') })
  expect(submits(hq)).toEqual([])
  await call.getByRole('button', { name: 'Open call' }).click()
  await expect(dialog).toContainText('Send to the chat with Jasper where this call started.')
  await page.screenshot({ path: info.outputPath('away-review.png') })
  await button(page, 'Send to Jasper').click()
  await expect.poll(() => submits(hq).length).toBe(1)
  expect(submits(hq)[0]).toMatchObject({
    profile: 'jasper',
    params: { session_id: 'jasper-main', text: 'Check the samples.', voice_turn: true },
  })
  await expect(dialog).toContainText('Listening · Speak to interrupt')
  await expect(title).toContainText('Scout')
  await button(page, 'Minimize call').click()
  await call.getByRole('button', { name: 'Return to the conversation' }).click()
  await expect(title).toContainText('Jasper')
  await expect(call.getByRole('button', { name: 'Return to the conversation' })).toHaveCount(0)
  await live(page, 1)
  await draft.fill('Hey Hermes, stop listening!')
  await draft.press('Enter')
  await live(page, 0)
  await expect(call).toHaveCount(0)
  await expect(draft).toHaveValue('')
  // Only the record of the conversation follows.
  await expect.poll(() => submits(hq).length).toBe(2)
  expect(String(submits(hq)[1].params.text)).toMatch(/^\[Voice chat transcript/)
  await draft.fill('stop')
  await draft.press('Enter')
  await expect.poll(() => submits(hq).at(-1)?.params.text).toBe('stop')
})

test('a typed stop phrase ends a Standard conversation and a longer message does not', { tag: '@voice-request' }, async ({ hq }) => {
  const { page } = hq
  await streamingTurn(hq)
  // A spoken conversation starts beside the chat, so there is no call window to put away.
  const call = page.getByRole('group', { name: 'Voice chat', exact: true })
  await expect(call).toContainText('Jasper')
  await page.getByTitle('Scout', { exact: true }).click()
  await expect(page.locator('.chat-title')).toContainText('Scout')
  const draft = page.locator('#composer')
  await draft.fill('stop the job')
  await draft.press('Enter')
  await expect.poll(() => submits(hq).map((c) => c.profile)).toEqual(['jasper', 'scout'])
  await expect(call).toBeVisible()
  await draft.fill('Goodbye.')
  await draft.press('Enter')
  await expect(call).toHaveCount(0)
  await live(page, 0)
  await expect(draft).toHaveValue('')
  expect(submits(hq)).toHaveLength(2)
})

test('Talk carries on in another chat, speaks the reply there and listens again', { tag: '@voice-request' }, async ({ hq }) => {
  const { page, server } = hq
  const spoken = await streamingTurn(hq)
  await page.getByTitle('Scout', { exact: true }).click()
  await expect(page.locator('.chat-title')).toContainText('Scout')
  await hideWindow(page)
  const call = page.getByRole('group', { name: 'Voice chat', exact: true })
  await expect(call).toContainText('Jasper · Speaking')
  server.complete('jasper', opening + ' ' + tail)
  const finish = () => page.evaluate(() => {
    ;(globalThis as VoiceFixture).reading!.onend?.(new Event('end') as SpeechSynthesisEvent)
  })
  await finish()
  await expect.poll(spoken).toEqual([opening, tail])
  await finish()
  await expect(call).toContainText('Jasper · Listening')
  await live(page, 1)
  await expect(page.locator('.chat-title')).toContainText('Scout')
  await call.getByRole('button', { name: 'Open call' }).click()
  await expect(page.getByRole('dialog', { name: 'Voice chat', exact: true })).toContainText('Jasper')
  await button(page, 'End call').click()
  await live(page, 0)
  expect(submits(hq).map((c) => c.profile)).toEqual(['jasper'])
})

test('talking over a spoken reply stops it and sends what was said as the next turn', { tag: '@voice-request' }, async ({ hq }) => {
  const { page, server } = hq
  await setup(hq)
  const words = ['hold the line', 'Wait, hold a table for four instead.']
  services(server, (q) => q.path === '/api/audio/transcribe' ? { transcript: words.shift() } : 404)
  await button(page, 'Start voice chat').click()
  await openCall(page)
  await recorded(page)
  await quiet(page, true)
  await button(page, 'Finish speaking').click()
  await expect.poll(() => submits(hq).length).toBe(1)
  expect(submits(hq)[0].params.interrupted).toBeUndefined()
  server.send('jasper', 'jasper-main', 'message.delta', {
    text: opening.slice('Received '.length) + ' and every sample ', segment: 1,
  })
  const dialog = page.getByRole('dialog', { name: 'Voice chat', exact: true })
  await expect(dialog).toContainText('Speaking')
  await expect(dialog).toContainText('Start talking or press Stop response to cut in.')
  // A quiet room leaves the reply alone.
  await live(page, 1)
  await page.waitForTimeout(1200)
  await expect(dialog).toContainText('Speaking')
  expect(server.calls.filter((c) => c.method === 'session.interrupt')).toEqual([])
  await quiet(page, false)
  await expect(dialog).toContainText('Listening')
  await expect.poll(() => page.evaluate(() => !!(globalThis as VoiceFixture).reading)).toBe(false)
  await expect.poll(() => server.calls.filter((c) => c.method === 'session.interrupt').length).toBe(1)
  await quiet(page, true)
  await expect.poll(() => submits(hq).length).toBe(2)
  expect(submits(hq)[1]).toMatchObject({
    profile: 'jasper',
    params: { text: 'Wait, hold a table for four instead.', voice_turn: true, interrupted: true },
  })
  await button(page, 'End call').click()
  await live(page, 0)
})

// The first message gives a new chat its own key. The conversation goes on in it.
const fresh = (hq: Session) => submits(hq).map((c) => String(c.params.session_id))
test('a live call started in a new chat goes on in that chat after its first request', { tag: '@voice-request' }, async ({ hq }) => {
  const { page } = hq
  const { dialog, draft, start, emit, frames, releases } = await livePeer(hq)
  await expect(button(page, 'Start GPT-Live')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await packet(hq, { kind: 'navigate', action: 'desk.here' })
  await expect(page.locator('.chat')).toContainText('New chat')
  await expect(draft).toHaveValue('')
  await button(page, 'Start voice chat').click()
  await start()
  const said = (id: string, delta: string) => emit(
    { type: 'session.input_transcript.delta', delta },
    { type: 'session.delegation.created', delegation: { id } },
  )
  const heard = async (id: string, text: string) =>
    (await frames()).filter((f) => f.delegation_id === id && String(f.content).includes(text)).length
  await said('first', 'Check the samples.')
  await expect.poll(() => heard('first', 'Received Check the samples.')).toBe(1)
  await expect(dialog).toContainText('Listening')
  await live(page, 1)
  await button(page, 'Minimize call').click()
  await page.getByTitle('Scout', { exact: true }).click()
  await said('second', 'Now count them.')
  await expect.poll(() => heard('second', 'Received Now count them.')).toBe(1)
  const call = page.getByRole('group', { name: 'Live voice chat' })
  await expect(call).toContainText('Jasper · Listening')
  await call.getByRole('button', { name: 'End call' }).click()
  await live(page, 0)
  await expect.poll(releases).toEqual(['call-1'])
  await expect.poll(() => submits(hq).length).toBe(3)
  expect(String(submits(hq)[2].params.text)).toMatch(/^User: .*Now count them\.$/m)
  expect(new Set(fresh(hq)).size).toBe(1)
  expect(fresh(hq)[0]).not.toBe('jasper-main')
})

test('a call that ends while its new chat is still being made saves its words there once', { tag: '@voice-request' }, async ({ hq }) => {
  const { page, server } = hq
  const { dialog, start, emit } = await livePeer(hq)
  await expect(button(page, 'Start GPT-Live')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await packet(hq, { kind: 'navigate', action: 'desk.here' })
  await button(page, 'Start voice chat').click()
  await start()
  let make!: () => void
  const made = new Promise<void>((resolve) => { make = resolve })
  const answer = server.answer.bind(server)
  server.answer = (profile, method, params) =>
    method === 'session.create' ? made.then(() => answer(profile, method, params)) : answer(profile, method, params)
  await emit(
    { type: 'session.input_transcript.delta', delta: 'Check the samples.' },
    { type: 'session.delegation.created', delegation: { id: 'first' } },
  )
  await expect.poll(() => server.calls.some((c) => c.method === 'session.create')).toBe(true)
  await button(page, 'End call').click()
  await expect(dialog).toHaveCount(0)
  await live(page, 0)
  expect(submits(hq)).toEqual([])
  make()
  await expect.poll(() => submits(hq).length).toBe(2)
  expect(String(submits(hq)[1].params.text)).toMatch(/^\[Voice chat transcript · 0:\d\d\]\n/)
  expect(new Set(fresh(hq)).size).toBe(1)
  expect(fresh(hq)[0]).not.toBe('jasper-main')
})

test('Talk started in a new chat reads the first reply and listens again', { tag: '@voice-request' }, async ({ hq }) => {
  const { page, server } = hq
  await setup(hq)
  services(server, (q) => q.path === '/api/audio/transcribe' ? { transcript: 'Check the samples.' } : q.path === '/api/config' ? turnTaking : 404)
  await packet(hq, { kind: 'navigate', action: 'desk.here' })
  await expect(page.locator('.chat')).toContainText('New chat')
  await button(page, 'Start voice chat').click()
  await openCall(page)
  await recorded(page)
  await button(page, 'Finish speaking').click()
  const dialog = page.getByRole('dialog', { name: 'Voice chat', exact: true })
  await expect.poll(() => page.evaluate(() => (globalThis as VoiceFixture).reading?.text)).toBe('Received Check the samples.')
  await expect(dialog).toContainText('Speaking')
  await page.evaluate(() => {
    ;(globalThis as VoiceFixture).reading!.onend?.(new Event('end') as SpeechSynthesisEvent)
  })
  await expect(dialog).toContainText('Listening')
  await live(page, 1)
  await button(page, 'End call').click()
  await live(page, 0)
  expect(fresh(hq)).toHaveLength(1)
  expect(fresh(hq)[0]).not.toBe('jasper-main')
})

test('recording a Mac dictation shortcut rejects conflicts, supports Cancel and Off and keeps the Chat menu', async ({
  hq,
}, info) => {
  test.skip(process.platform !== 'darwin')
  const { page, app, server } = hq
  await setup(hq)
  const requests = services(server, (q) =>
    q.path === '/api/audio/transcribe' ? { transcript: 'Notes' } : 404,
  )
  const draft = page.locator('#composer')
  await draft.fill('Proof')
  await expect(button(page, 'Start voice input')).toHaveAttribute('aria-keyshortcuts', 'Shift+Meta+D')
  await page.keyboard.press('Meta+Shift+d')
  await recorded(page)
  await page.keyboard.press('Meta+Shift+d')
  await expect(draft).toHaveValue('Proof Notes')
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
  const select = settings.getByLabel('Dictation shortcut', { exact: true })
  async function controls() {
    await button(page, 'Settings').click()
    await settings.getByRole('button', { name: 'Settings navigation' }).click()
    await settings.getByRole('button', { name: 'Voice & microphone' }).click()
    await select.scrollIntoViewIfNeeded()
  }
  await hq.resize(520, 500)
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await controls()
  await expect(select).toHaveValue('1179648:d')
  await select.selectOption('record')
  const cancel = settings.locator('[data-recording-shortcut]')
  await expect(cancel).toBeFocused()
  await page.keyboard.press('Shift+j')
  await expect(settings).toContainText('Include Command')
  await page.keyboard.press('Meta+c')
  await expect(settings).toContainText('Already used for Copy')
  await page.keyboard.press('Meta+Shift+k')
  await expect(settings).toContainText('Already used for Favorites')
  await page.screenshot({ path: info.outputPath('dictation-conflict-light.png') })
  await page.keyboard.press('Escape')
  await expect(select).toBeFocused()
  await expect(select).toHaveValue('1179648:d')
  await select.selectOption('record')
  await expect(cancel).toBeFocused()
  await page.keyboard.press('Control+Meta+k')
  await expect(select).toHaveValue('1310720:k')
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await page.screenshot({ path: info.outputPath('dictation-custom-dark.png') })
  await page.keyboard.press('Escape')
  await expect(settings).toHaveCount(0)
  await expect(button(page, 'Start voice input')).toHaveAttribute('aria-keyshortcuts', 'Control+Meta+K')
  await draft.focus()
  await page.keyboard.press('Meta+Shift+d')
  await live(page, 0)
  await page.keyboard.press('Control+Meta+k')
  await recorded(page)
  await page.keyboard.press('Control+Meta+k')
  await expect(draft).toHaveValue('Proof Notes Notes')
  await controls()
  await expect(select).toHaveValue('1310720:k')
  await select.selectOption('')
  await page.keyboard.press('Escape')
  await expect(settings).toHaveCount(0)
  await draft.focus()
  await page.keyboard.press('Control+Meta+k')
  await page.keyboard.press('Meta+Shift+d')
  await live(page, 0)
  const dictate = () =>
    app.evaluate(({ Menu }) => {
      const item = Menu.getApplicationMenu()!
        .items.find((x) => x.label === 'Chat')
        ?.submenu?.items.find((x) => x.label === 'Dictate with Hermes')
      if (!item?.enabled) throw Error('Expected Chat menu dictation')
      item.click()
    })
  await dictate()
  await recorded(page)
  await dictate()
  await expect(draft).toHaveValue('Proof Notes Notes Notes')
  expect(requests.filter((q) => q.path === '/api/audio/transcribe').map((q) => q.profile)).toEqual(
    Array(3).fill('jasper'),
  )
})

test('all sixteen Mac completion tones render audible samples offline, close, honor Off and suppress a replay',async({hq})=>{
  const {page,server}=hq
  await setup(hq)
  const requests=services(server,()=>404)
  type Sample={peak:number;duration:number;closed:boolean;crossings:number}
  type Renderer=typeof globalThis&{tones:Sample[]}
  await page.evaluate(()=>{
    document.hasFocus=()=>true
    const state=globalThis as Renderer
    state.tones=[]
    // Render the unchanged production graph with Web Audio's offline engine.
    // Nothing is connected to an input, output device or route on this Mac.
    window.AudioContext=class extends OfflineAudioContext {
      sample:Sample={peak:0,duration:0,closed:false,crossings:0}
      constructor(){
        // Singing Bowl has a 2.09-second decay.
        super(1,144000,48000)
        state.tones.push(this.sample)
        setTimeout(async()=>{
          const out=await this.startRendering()
          const samples=out.getChannelData(0)
          for(let i=0;i<samples.length;i++){
            const amplitude=Math.abs(samples[i])
            this.sample.peak=Math.max(amplitude,this.sample.peak)
            if(amplitude>0.0001)this.sample.duration=i/out.sampleRate
            if(i&&samples[i-1]<0&&samples[i]>=0)this.sample.crossings++
          }
        },0)
      }
      async resume(){}
      async close(){this.sample.closed=true}
    } as unknown as typeof AudioContext
  })
  const tones=()=>page.evaluate(()=>(globalThis as Renderer).tones)
  async function search(term:string){
    await button(page,'Search').press('Enter')
    const box=page.getByRole('dialog',{name:'Search'}).getByRole('combobox')
    await box.fill(term)
    await box.press('Enter')
  }
  let count=0
  async function rendered() {
    count++
    await expect.poll(async()=>{
      const all=await tones()
      return all.length===count && all.every(sample=>sample.closed&&sample.peak>0.001&&sample.peak<1&&
        sample.duration>0.03&&sample.duration<2.99&&sample.crossings>5)
    },{intervals:[10,30,75,100],message:'Expected full offline rendering for cue '+count}).toBe(true)
  }
  await page.locator('#composer').fill('Quiet test')
  await search('Play test sound')
  await button(page,'Play test sound').press('Enter')
  await rendered()
  await page.keyboard.press('Escape')
  await search('Completion sound')
  const select=page.getByLabel('Completion sound',{exact:true})
  await expect(select).toBeVisible()
  const entries=await select.locator('option').evaluateAll(options=>options.map(o=>(o as HTMLOptionElement).value))
  expect(entries).toEqual(['','soft','bell',...Array.from({length:14},(_,i)=>String(i+1))])
  for(const id of entries.slice(1)) {
    await select.selectOption(id)
    await expect(select).toHaveValue(id)
    await rendered()
  }
  const samples=await tones()
  expect(new Set(samples.slice(1).map(s=>[s.crossings,s.duration].join('/'))).size).toBe(16)
  for (const sample of samples.slice(1)) expect(sample.peak).toBeCloseTo(0.455, 3)
  const volume=page.getByRole('slider',{name:'Completion volume'})
  await volume.press('Home')
  await button(page,'Preview completion sound').press('Enter')
  await volume.press('End')
  await button(page,'Preview completion sound').press('Enter')
  await rendered()
  expect((await tones()).at(-1)?.peak).toBeCloseTo(0.7, 3)
  await button(page,'Preview completion sound').press('Enter')
  await rendered()
  await page.keyboard.press('Escape')
  const event=(type:string,payload:Record<string,unknown>,run='tone-turn')=>
    packet(hq,{kind:'chat',profile:'jasper',sid:'jasper-main',run,type,payload})
  const text='First sample.'
  await event('message.start',{})
  await event('message.delta',{text})
  await event('message.complete',{text,status:'completed'})
  await rendered()
  await page.evaluate(()=>{const now=Date.now.bind(Date);Date.now=()=>now()+3100})
  await event('message.complete',{text,status:'completed'})
  await search('Completion sound')
  await expect(select).toHaveValue('14')
  await select.selectOption('')
  await expect(button(page,'Preview completion sound')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await event('message.start',{},'muted')
  await event('message.complete',{text:'Silent sample.',status:'completed'},'muted')
  await expect(page.locator('.assistant .bubble').last()).toContainText('Silent sample.')
  await expect(page.locator('#composer')).toHaveValue('Quiet test')
  expect(await tones()).toHaveLength(count)
  // Settings asks which voice engines the gateway can run. No sound or words go with it.
  const sound=requests.filter(r=>!(r.method==='GET'&&r.path==='/api/audio/voice-live/status'))
  expect(sound.some(r=>r.path.includes('audio')||r.path.includes('transcribe'))).toBe(false)
})

const opening = 'Received a full report from the print shop,'
const tail = 'and every sample is ready.'
async function streamingTurn(hq: Session) {
  const { page, server } = hq
  await setup(hq)
  services(server, q => q.path === '/api/audio/transcribe' ? { transcript: 'hold the line' } : q.path === '/api/config' ? turnTaking : 404)
  await button(page, 'Start voice chat').click()
  await recorded(page)
  await button(page, 'Finish speaking').click()
  await expect.poll(() => server.calls.some(c => c.method === 'prompt.submit')).toBe(true)
  // The gateway fixture starts a held request with “Received ” and leaves it running.
  server.send('jasper', 'jasper-main', 'message.delta', {
    text: opening.slice('Received '.length) + ' and every sample ', segment: 1,
  })
  const spoken = () => page.evaluate(() => (globalThis as VoiceFixture).spoken.map(entry => entry[0]))
  await expect.poll(spoken).toEqual([opening])
  await live(page, 0)
  return spoken
}

test('Talk speaks the opening before completion and reads the remaining words once', { tag: '@talk-turn' }, async ({ hq }) => {
  const { server, page } = hq
  const spoken = await streamingTurn(hq)
  const finish = () => page.evaluate(() => {
    const state = globalThis as VoiceFixture
    state.reading!.onend?.(new Event('end') as SpeechSynthesisEvent)
  })
  server.complete('jasper', opening + ' ' + tail)
  await expect(page.locator('.assistant .bubble').last()).toContainText(tail)
  // The rest is still to be read, so it can still be stopped.
  await expect(button(page, 'Stop response')).toBeVisible()
  expect(await spoken()).toEqual([opening])
  await finish()
  await expect.poll(spoken).toEqual([opening, tail])
  await live(page, 0)
  await finish()
  await live(page, 1)
  await button(page, 'End call').click()
  expect(await spoken()).toEqual([opening, tail])
})

test('Talk stops a speaking reply without replaying it when listening resumes', { tag: '@talk-turn' }, async ({ hq }) => {
  const { page } = hq
  const spoken = await streamingTurn(hq)
  await button(page, 'Stop response').click()
  await expect.poll(() => page.evaluate(() => !!(globalThis as VoiceFixture).reading)).toBe(false)
  await expect.poll(() => hq.server.calls.some(c => c.method === 'session.interrupt')).toBe(true)
  await live(page, 1)
  await button(page, 'End call').click()
  expect(await spoken()).toEqual([opening])
})

test('Talk discards the remaining words if the gateway disconnects mid-speech', { tag: '@talk-turn' }, async ({ hq }) => {
  const { page, server } = hq
  const spoken = await streamingTurn(hq)
  await openCall(page)
  await packet(hq, { kind: 'connection', profile: 'jasper', state: 'reconnecting' })
  await expect(page.getByRole('dialog', { name: 'Voice chat' })).toContainText('Call paused')
  await packet(hq, { kind: 'connection', profile: 'jasper', state: 'online' })
  server.complete('jasper', opening + ' ' + tail)
  await expect(button(page, 'Try again')).toBeVisible()
  await live(page, 0)
  await button(page, 'End call').click()
  expect(await spoken()).toEqual([opening])
})

test('Talk pauses instead of repeating a rewritten opening', { tag: '@talk-turn' }, async ({ hq }) => {
  const { page, server } = hq
  const spoken = await streamingTurn(hq)
  await openCall(page)
  server.complete('jasper', 'Correction, the samples are still being made.')
  await expect(page.getByRole('dialog', { name: 'Voice chat' })).toContainText('The reply changed')
  await live(page, 0)
  await button(page, 'End call').click()
  expect(await spoken()).toEqual([opening])
})

test('Talk cancels a pending gateway opening before the rest can be requested', { tag: '@talk-turn' }, async ({ hq }) => {
  const { page, server } = hq
  await setup(hq, { gatewaySpeech: true, recoverSpeech: true })
  let release!: () => void
  const calls = services(server, q => {
    if (q.path === '/api/audio/transcribe') return { transcript: 'hold the line' }
    if (q.path === '/api/config') return turnTaking
    if (q.path === '/api/audio/speak') return new Promise(resolve => { release = () => resolve(503) })
    return 404
  })
  await button(page, 'Start voice chat').click()
  await openCall(page)
  await recorded(page)
  await button(page, 'Finish speaking').click()
  await expect.poll(() => server.calls.some(c => c.method === 'prompt.submit')).toBe(true)
  server.send('jasper', 'jasper-main', 'message.delta', {
    text: opening.slice('Received '.length) + ' and every sample ', segment: 1,
  })
  const clips = () => calls.filter(q => q.path === '/api/audio/speak').map(q => [q.profile, q.body.text])
  await expect.poll(clips).toEqual([['jasper', opening]])
  await button(page, 'Turn off speaker').click()
  release()
  server.complete('jasper', opening + ' ' + tail)
  await live(page, 1)
  expect(clips()).toEqual([['jasper', opening]])
  expect(await page.evaluate(() => (globalThis as VoiceFixture).spoken)).toEqual([])
  await button(page, 'End call').click()
})

test('a Mac memo still reaches review when no MediaRecorder encoder is available',async({hq})=>{
  await setup(hq,{memoTranscription:false})
  const {page}=hq
  await page.evaluate(()=>Object.defineProperty(window,'MediaRecorder',{value:undefined,configurable:true}))
  await packet(hq,{kind:'navigate',action:'desk.memo.jasper'})
  await button(page,'Record voice memo').press('Enter')
  const dialog=page.getByRole('dialog',{name:'Voice memo'})
  await expect(dialog.locator('time')).toHaveText(/0:0[1-9]/)
  await button(page,'Stop recording').click()
  await expect(dialog.locator('audio')).toBeVisible()
  await live(page,0)
  await button(page,'Discard').click()
})

for (const consent of [false,true]) test('Mac recognition failure checks local fallback consent · '+consent,async({hq})=>{
  test.skip(process.platform !== 'darwin')
  const {page,app,server}=hq
  await setup(hq,{recognition:'mac',gatewayTranscription:true,gatewayFallback:consent})
  const calls=services(server,q=>q.path==='/api/audio/transcribe'?{transcript:'Approved fallback'}:404)
  await app.evaluate(()=>{
    const cp=process.getBuiltinModule('child_process')
    const original=cp.spawn
    cp.spawn=((...args:Parameters<typeof cp.spawn>)=>{
      if(Array.isArray(args[1])&&args[1].includes('listen'))throw Error('No model')
      return original(...args)
    }) as typeof cp.spawn
  })
  await button(page,'Start voice input').click()
  await recorded(page)
  await button(page,'Finish recording').click()
  if(consent)await expect(page.locator('#composer')).toHaveValue('Approved fallback')
  else await expect(page.getByRole('status')).toContainText(here('No words heard on this Mac'))
  expect(calls.filter(q=>q.path==='/api/audio/transcribe')).toHaveLength(consent?1:0)
})
