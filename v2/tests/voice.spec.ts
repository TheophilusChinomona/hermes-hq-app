import type { Page } from '@playwright/test'
import { services } from './support/services'
import { createAction } from '../src/shared/quickActions'
import { test, expect, jasper, isolateTestPointer } from './support/fixture'
import { fakeInput } from './support/fake-input'

test('discarding a recording before permission returns stops the eventual stream', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  await fakeInput(page, true)
  await page.locator('#composer').fill('Keep this draft')
  await page.getByRole('button', { name: 'Start voice input' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-mics', '1')
  await expect(page.getByRole('button', { name: 'Send message' })).toBeDisabled()
  await page.getByRole('button', { name: 'Discard recording' }).click()
  await page.evaluate(() => document.documentElement.dispatchEvent(new Event('grant-test-mic')))
  await expect(page.locator('html')).toHaveAttribute('data-live', '0')
  await expect(page.locator('#composer')).toHaveValue('Keep this draft')
  expect(server.calls.filter((c) => c.method === 'prompt.submit')).toHaveLength(0)
})
test('voice chat stops all tracks on mute and hang up, dictation stops on chat switch', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  await fakeInput(page)
  await page.getByRole('button', { name: 'Start voice chat' }).click()
  await page.getByRole('button', { name: 'Open call', exact: true }).click()
  const doc = page.locator('html')
  await expect(page.locator('.voice-dialog')).toContainText('Listening')
  await expect(doc).toHaveAttribute('data-live', '1')
  await page.getByRole('button', { name: 'Mute microphone', exact: true }).click()
  await expect(doc).toHaveAttribute('data-live', '0')
  await page.getByRole('button', { name: 'Unmute microphone' }).click()
  await expect(doc).toHaveAttribute('data-live', '1')
  await page.getByRole('button', { name: 'End call' }).click()
  await expect(doc).toHaveAttribute('data-live', '0')
  await page.getByRole('button', { name: 'Start voice input' }).click()
  await expect(doc).toHaveAttribute('data-live', '1')
  await page.getByTitle('Atlas', { exact: true }).click()
  await expect(doc).toHaveAttribute('data-live', '0')
  expect(server.calls.filter((c) => c.method === 'prompt.submit')).toHaveLength(0)
})
test('a missing speech backend gives a clear message and preserves unsent text', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  await fakeInput(page)
  await page.locator('#composer').fill('Text before dictation')
  await page.getByRole('button', { name: 'Start voice input' }).click()
  await expect
    .poll(() => page.locator('.wave i').first().evaluate((el) => el.getBoundingClientRect().height))
    .toBeGreaterThan(3.05)
  await page.getByRole('button', { name: 'Finish recording' }).click()
  await expect(page.locator('.toast')).toContainText('local Hermes source installation')
  await expect(page.locator('#composer')).toHaveValue('Text before dictation')
  await expect(page.locator('html')).toHaveAttribute('data-live', '0')
  expect(server.calls.filter((c) => c.method === 'prompt.submit')).toHaveLength(0)
})

async function openMemo(page: Page) {
  await page.getByRole('button', { name: 'Composer actions' }).click()
  await page.getByRole('menuitem', { name: 'Voice memo', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Voice memo' })
  await expect(dialog.getByRole('button', { name: 'Record voice memo' })).toBeFocused()
  return dialog
}

test.describe('Voice message persistence', () => {
  test.use({ withAgent: true })
  test('a draft keeps its player and the sent memo shows only words through history reload', async ({
    hq: { page, server, resize },
  }, info) => {
    await jasper(page)
    await fakeInput(page)
    await page.locator('#composer').fill('Compare the two samples.')
    await resize(520, 500)
    const dialog = await openMemo(page)
    await page.keyboard.press('Space')
    const stop = dialog.getByRole('button', { name: 'Stop recording' })
    await expect(stop).toBeFocused()
    await expect(dialog.locator('time')).toHaveText(/0:0[1-9]/)
    await page.keyboard.press('Enter')
    await expect(page.locator('html')).toHaveAttribute('data-live', '0')
    await expect(dialog.getByRole('button', { name: 'Send memo' })).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Add to draft' })).toBeFocused()
    await dialog.getByRole('button', { name: 'Type transcript' }).click()
    await dialog.getByLabel('Transcript', { exact: true }).fill('I prefer the darker finish.')
    const review = dialog.locator('audio')
    await expect.poll(() => review.evaluate((audio: HTMLAudioElement) => audio.duration)).toBeGreaterThan(0.5)
    await review.evaluate((audio: HTMLAudioElement) => {
      audio.muted = true
      return audio.play()
    })
    await dialog.getByRole('button', { name: /Playback speed/ }).click()
    expect(await review.evaluate((audio: HTMLAudioElement) => audio.playbackRate)).toBe(1.5)
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
      await expect(dialog.getByRole('button', { name: 'Add to draft' })).toBeInViewport({ ratio: 1 })
      expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
      await page.screenshot({ path: info.outputPath('memo-review-' + colorScheme + '.png') })
    }
    await dialog.getByRole('button', { name: 'Add to draft' }).click()
    const draft = page.locator('.attachment-tray .memo-playback')
    await expect(draft).toBeVisible()
    await expect
      .poll(() =>
        page.evaluate(async () =>
          (await window.hq.call('draftIndex', undefined)).flatMap((d) => d.labels.map((f) => f.name)),
        ),
      )
      .toEqual(['voice-memo.wav'])
    await page.reload()
    await expect(draft).toBeVisible()
    await expect(page.locator('#composer')).toHaveValue('Compare the two samples.')
    const audio = draft.locator('audio')
    await audio.evaluate((el: HTMLAudioElement) => (el.muted = true))
    await draft.getByRole('button', { name: /Playback speed/ }).press('Enter')
    await draft.getByRole('button', { name: 'Play voice memo' }).press('Enter')
    await expect(draft.getByRole('slider', { name: 'Seek in voice memo' })).toBeEnabled()
    await expect(draft.locator('.memo-wave i')).toHaveCount(48)
    expect(await audio.evaluate((el: HTMLAudioElement) => el.playbackRate)).toBe(1.5)
    expect(
      server.calls.filter((c) => c.method === 'prompt.submit' || c.method === 'file.attach'),
    ).toHaveLength(0)
    await page.getByRole('button', { name: 'Send message', exact: true }).click()
    await expect.poll(() => server.calls.filter((c) => c.method === 'prompt.submit').length).toBe(1)
    const uploads = server.calls.filter((c) => c.method === 'file.attach')
    expect(uploads).toHaveLength(1)
    expect(uploads[0].params.path).toBeUndefined()
    expect(uploads[0].params.data_url).toMatch(/^data:audio\/wav;base64,UklGR/)
    const submit = server.calls.find((c) => c.method === 'prompt.submit')!
    expect(submit.profile).toBe('jasper')
    expect(submit.params.session_id).toBe('jasper-main')
    expect(submit.params.text).toMatch(
      /^MEDIA:"[^"]+[\\/]voice-memo.wav"\n\nVoice memo transcript: I prefer the darker finish\.\nCompare the two samples\.$/,
    )
    await expect(page.locator('.assistant .bubble').last()).toContainText('Received')
    const bubble = page.locator('.user .bubble').filter({ hasText: 'Compare the two samples.' })
    const checkText = async () => {
      await expect(bubble).toHaveText('I prefer the darker finish. Compare the two samples.')
      await expect(bubble.getByRole('img', { name: 'Voice memo' })).toBeVisible()
      await expect(page.locator('.message .memo-indicator')).toHaveCount(1)
      await expect(bubble.locator('audio, button, input, details, .memo-playback, .file-chip')).toHaveCount(0)
      await expect(bubble.locator('.user-content')).toBeVisible()
    }
    await checkText()
    await page.reload()
    await checkText()
    await page.screenshot({ path: info.outputPath('memo-saved.png') })
    await resize(1440, 900)
    await expect(bubble).toBeInViewport({ ratio: 1 })
    await page.screenshot({ path: info.outputPath('memo-wide.png'), scale: 'css' })
    await page.getByRole('button', { name: 'Search', exact: true }).click()
    const search = page.getByRole('dialog', { name: 'Search' })
    await search.getByRole('combobox').fill('darker finish')
    const hit = search.getByRole('option').filter({ hasText: 'I prefer the darker finish.' })
    await expect(hit).not.toContainText('MEDIA:')
    await hit.click()
    await expect(search).toBeHidden()
    await checkText()
    await bubble.press('Shift+F10')
    await page.getByRole('menuitem', { name: 'Use in draft…' }).press('Enter')
    await expect(page.locator('#composer')).toHaveValue('I prefer the darker finish.\n\nCompare the two samples.')
    await expect(draft).toHaveCount(0)
    expect(server.calls.filter((c) => c.method === 'prompt.submit')).toHaveLength(1)
  })
})

test('memo history keeps spoken text, captions and separately attached audio distinct at large text sizes', async ({
  hq: { page, server, resize },
}, info) => {
  const spoken = 'Please listen to the second verse before the rehearsal on Friday.'
  server.threads.set('jasper-main', [
    { row_id: 11, role: 'user', text: 'MEDIA:"/fixture/voice-memo-3.m4a"\n\nVoice memo transcript: ' + spoken },
    { row_id: 12, role: 'user', text: 'MEDIA:"/fixture/voice-memo.wav"\n\nVoice memo transcript: (unavailable)\n@file:/fixture/music.wav\nThe backing track.' },
  ])
  await page.getByTitle('Jasper', { exact: true }).click()
  await page.getByRole('button', { name: 'Settings', exact: true }).press('Enter')
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
  await settings.getByRole('navigation').getByRole('button', { name: 'Appearance', exact: true }).press('Enter')
  await settings.getByLabel('Message size', { exact: true }).selectOption('larger')
  await page.keyboard.press('Escape')
  await expect(settings).toBeHidden()
  await resize(520, 500)
  const cdp = await page.context().newCDPSession(page)
  try {
    await cdp.send('Emulation.setEmulatedMedia', {
      features: [
        { name: 'prefers-contrast', value: 'more' },
        { name: 'prefers-reduced-transparency', value: 'reduce' },
        { name: 'prefers-reduced-motion', value: 'reduce' },
      ],
    })
    const chat = page.getByRole('log', { name: 'Messages' })
    const first = chat.locator('[data-mid="row:11"] .bubble')
    await expect(page.locator('html')).toHaveAttribute('data-chat-size', 'larger')
    await expect(page.locator('html')).toHaveAttribute('data-contrast', 'high')
    await expect(first).toHaveText(spoken)
    await expect(chat.getByRole('img', { name: 'Voice memo' })).toHaveCount(2)
    const frames = await chat.locator('.message.user .bubble').evaluateAll((bubbles) =>
      bubbles.map((bubble) => bubble.getBoundingClientRect().toJSON()),
    )
    expect(frames).toHaveLength(2)
    expect(frames[1].top - frames[0].bottom).toBeGreaterThanOrEqual(4)
    const icon = first.getByRole('img', { name: 'Voice memo' })
    const { relativeWidth, gap } = await icon.evaluate((el) => {
      const mark = el.getBoundingClientRect()
      const words = document.createRange()
      words.selectNodeContents(el.parentElement!)
      words.setStartAfter(el)
      return {
        relativeWidth: mark.width / parseFloat(getComputedStyle(el).fontSize),
        gap: words.getClientRects()[0].left - mark.right,
      }
    })
    expect(relativeWidth).toBeCloseTo(1)
    expect(gap).toBeCloseTo(10, 1)
    await first.scrollIntoViewIfNeeded()
    await expect(first).toBeInViewport({ ratio: 1 })
    expect(await first.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    await expect(chat.locator('[data-mid="row:12"] .user-content')).toHaveText('The backing track.')
    await expect(chat.locator('.file-chip strong')).toHaveText('music.wav')
    await expect(chat.getByRole('button', { name: 'Preview audio in chat' })).toHaveCount(1)
    await expect(chat.locator('.memo-playback, audio, .memo-wave')).toHaveCount(0)
    await page.screenshot({ path: info.outputPath('memo-large.png'), scale: 'css' })
  } finally {
    await cdp.detach()
  }
})

test('a gateway transcript can be reviewed and corrected before sending the recording once', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  const calls = services(server, (q) =>
    q.path === '/api/audio/transcribe' ? { transcript: 'Bring the green one.' } : 404,
  )
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
  await settings.getByRole('button', { name: 'Voice & microphone' }).click()
  await settings.getByRole('switch', { name: 'Gateway transcription' }).click()
  await page.keyboard.press('Escape')
  await expect(settings).toBeHidden()
  await fakeInput(page)
  await page.locator('#composer').fill('A sample.')
  const dialog = await openMemo(page)
  await dialog.getByRole('button', { name: 'Record voice memo' }).click()
  await expect(dialog.locator('time')).toHaveText(/0:0[1-9]/)
  await dialog.getByRole('button', { name: 'Stop recording' }).click()
  await dialog.getByRole('button', { name: 'Transcribe memo' }).click()
  const transcript = dialog.getByRole('textbox', { name: 'Transcript', exact: true })
  await expect(transcript).toHaveValue('Bring the green one.')
  const transcriptions = () => calls.filter((q) => q.path === '/api/audio/transcribe')
  expect(transcriptions()).toHaveLength(1)
  const call = transcriptions()[0]
  expect(call.profile).toBe('jasper')
  expect(call.body.mime_type).toBe('audio/wav')
  expect(String(call.body.data_url)).toMatch(/^data:audio\/wav;base64,UklGR/)
  const sends = () => server.calls.filter((c) => c.method === 'prompt.submit')
  expect(sends()).toHaveLength(0)
  await transcript.fill('Bring the blue one.')
  await dialog.getByRole('button', { name: 'Add to draft' }).click()
  await expect(dialog).toBeHidden()
  await page.getByRole('button', { name: 'Send message', exact: true }).click()
  await expect(page.locator('.assistant .bubble').last()).toContainText('Received')
  expect(sends()).toHaveLength(1)
  expect(sends()[0].params.text).toContain('Voice memo transcript: Bring the blue one.\nA sample.')
  expect(transcriptions()).toHaveLength(1)
})

test('a held memo cancels to the left and locks upward without a surprise send', async ({
  hq: { page, server, app },
}) => {
  await isolateTestPointer(app, page)
  await jasper(page)
  await fakeInput(page)
  const dialog = await openMemo(page)
  const mic = dialog.getByRole('button', { name: 'Record voice memo' })
  const point = (await mic.boundingBox())!
  const x = point.x + point.width / 2,
    y = point.y + point.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await expect(dialog.getByRole('status', { name: 'Microphone state' })).toContainText('Recording')
  await page.mouse.move(x - 145, y)
  await expect(dialog.getByRole('status', { name: 'Microphone state' })).toHaveText('Release to cancel')
  await page.mouse.up()
  await expect(page.locator('html')).toHaveAttribute('data-live', '0')
  await page.mouse.move(x, y)
  await page.mouse.down()
  await expect(dialog.getByRole('status', { name: 'Microphone state' })).toContainText('Recording')
  await page.mouse.move(x, y - 90)
  await page.mouse.up()
  await expect(dialog.getByRole('status', { name: 'Microphone state' })).toHaveText('Recording hands-free')
  await expect(dialog.locator('time')).toHaveText(/0:0[1-9]/)
  await dialog.getByRole('button', { name: 'Stop recording' }).click()
  await expect(dialog.locator('audio')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await page.getByRole('button', { name: 'Review unsent recording' }).press('Enter')
  await expect(dialog.locator('audio')).toBeVisible()
  expect(server.calls.filter((c) => c.method === 'prompt.submit' || c.method === 'file.attach')).toHaveLength(
    0,
  )
  const transcription = dialog.getByRole('switch', { name: 'Include transcript' })
  await expect(transcription).not.toBeChecked()
  await transcription.click()
  await dialog.getByRole('button', { name: 'Send memo' }).click()
  await expect.poll(() => server.calls.filter((c) => c.method === 'prompt.submit').length).toBe(1)
  expect(server.calls.find((c) => c.method === 'prompt.submit')!.params.text).toContain(
    'Voice memo transcript: (unavailable)',
  )
})

test('an unsent recording survives quitting until it is discarded', async ({ hq }) => {
  await jasper(hq.page)
  await fakeInput(hq.page)
  const dialog = await openMemo(hq.page)
  await hq.page.keyboard.press('Space')
  await expect(dialog.locator('time')).toHaveText(/0:0[1-9]/)
  await dialog.getByRole('button', { name: 'Stop recording' }).click()
  await dialog.getByRole('button', { name: 'Type transcript' }).click()
  await dialog.getByLabel('Transcript', { exact: true }).fill('Bring the blue one.')
  await hq.page.keyboard.press('Escape')
  await expect
    .poll(() => hq.page.evaluate(async () => (await window.hq.call('memoTakes', { action: 'list' }))[0]?.transcript))
    .toBe('Bring the blue one.')

  const next = await hq.relaunch()
  await next.page.locator('.bot-button[data-profile="jasper"]').click()
  const review = next.page.getByRole('button', { name: 'Review unsent recording' })
  await review.click()
  const saved = next.page.getByRole('dialog', { name: 'Voice memo' })
  await expect(saved.getByRole('textbox', { name: 'Transcript' })).toHaveValue('Bring the blue one.')
  await expect
    .poll(() => saved.locator('audio').evaluate((audio: HTMLAudioElement) => audio.duration))
    .toBeGreaterThan(0.5)
  expect(next.server.calls.filter((c) => c.method === 'prompt.submit')).toHaveLength(0)
  await saved.getByRole('button', { name: 'Discard' }).click()
  await next.page.keyboard.press('Escape')
  await expect(review).toHaveCount(0)
  await expect.poll(() => next.page.evaluate(() => window.hq.call('memoTakes', { action: 'list' }))).toEqual([])
})

test('release sends one memo, and the words and files of the draft go with it in one message', async ({
  hq: { page, server, app },
}) => {
  await isolateTestPointer(app, page)
  await jasper(page)
  await fakeInput(page)
  const sends = () => server.calls.filter((c) => c.method === 'prompt.submit')
  const hold = async () => {
    const dialog = await openMemo(page)
    await dialog.getByRole('switch', { name: 'Include transcript' }).click()
    await expect(dialog.getByRole('switch', { name: 'Include transcript' })).not.toBeChecked()
    const mic = dialog.getByRole('button', { name: 'Record voice memo' })
    await mic.click({ trial: true })
    const box = (await mic.boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await expect(dialog.getByRole('status', { name: 'Microphone state' })).toHaveText('Recording…')
    await expect(dialog.locator('time')).toHaveText(/0:0[1-9]/)
    await page.mouse.up()
    return dialog
  }
  await expect(await hold()).toBeHidden()
  await expect.poll(sends).toHaveLength(1)
  await expect(page.locator('.assistant .bubble').last()).toHaveText(/Received your voice memo/)
  const sent = page.locator('.user .bubble').last()
  await expect(sent).toHaveText('Voice memo (no transcript)')
  await expect(sent.locator('.memo-indicator')).toBeVisible()
  await expect(sent.getByRole('img', { name: 'Voice memo' })).toHaveCount(0)
  await expect(sent.locator('audio, details, .memo-playback')).toHaveCount(0)
  const caption = page.locator('#composer')
  await caption.fill('Keep these words.')
  await page.evaluate(() => {
    const data = new DataTransfer()
    data.items.add(new File(['Oak and brass'], 'samples.txt', { type: 'text/plain' }))
    document.querySelector('#composer')!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  })
  await expect(page.locator('.attachment-tray')).toContainText('samples.txt')
  await expect(await hold()).toBeHidden()
  await expect.poll(sends).toHaveLength(2)
  const text = String(sends()[1].params.text)
  expect(text).toMatch(/^MEDIA:"[^"]+\.wav"\n\nVoice memo transcript: /)
  expect(text).toContain('Keep these words.')
  await expect(caption).toHaveValue('')
  await expect(page.locator('.attachment-tray')).toHaveCount(0)
  expect(server.calls.filter((c) => c.method === 'file.attach')).toHaveLength(3)
  // A chat command is never sent with a memo.
  await expect(page.locator('.assistant .bubble').last()).toHaveText(/Received your voice memo/)
  await expect(page.getByRole('button', { name: 'Stop reply' })).toHaveCount(0)
  await caption.fill('/status')
  await page.keyboard.press('Escape')
  const dialog = await hold()
  await expect(dialog.locator('audio')).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Send memo' })).toHaveCount(0)
  expect(sends()).toHaveLength(2)
})

test('cancel a pending memo permission and do not capture after it arrives', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  await fakeInput(page, true)
  const dialog = await openMemo(page)
  await page.keyboard.press('Enter')
  await expect(page.locator('html')).toHaveAttribute('data-mics', '1')
  await dialog.getByRole('button', { name: 'Discard' }).click()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await page.evaluate(() => document.documentElement.dispatchEvent(new Event('grant-test-mic')))
  await expect(page.locator('html')).toHaveAttribute('data-live', '0')
  expect(server.calls.some((c) => c.method === 'prompt.submit' || c.method === 'file.attach')).toBe(false)
})

test('Talk pauses without recording, reads one question and only submits an answer after review', async ({
  hq: { page, server, resize },
}, info) => {
  await jasper(page)
  const words = ['clarify demo', 'after lunch', 'approval demo']
  services(server, (q) =>
    q.path === '/api/audio/transcribe'
      ? { transcript: words.shift() }
      : q.path === '/api/config'
        ? { voice: { barge_in: false } }
        : 404,
  )
  await page.evaluate(() => {
    const p = JSON.parse(localStorage.getItem('hq.settings')!)
    p.gatewayTranscription = true
    localStorage.setItem('hq.settings', JSON.stringify(p))
  })
  await page.reload()
  await fakeInput(page)
  await page.evaluate(() => {
    Object.defineProperty(window.speechSynthesis, 'speak', {
      configurable: true,
      value: (u: SpeechSynthesisUtterance) => {
        document.documentElement.dataset.spoken = u.text
        u.onend?.call(u, new SpeechSynthesisEvent('end', { utterance: u }))
      },
    })
  })
  const root = page.locator('html')
  await page.getByRole('button', { name: 'Start voice chat' }).click()
  await page.getByRole('button', { name: 'Open call', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Voice chat' })
  const button = (name: string) => dialog.getByRole('button', { name, exact: true })
  const finish = async () => {
    await expect(dialog).toContainText('Listening')
    await expect
      .poll(() =>
        dialog
          .locator('.voice-orb')
          .evaluate((el) => Number((el as HTMLElement).style.getPropertyValue('--level'))),
      )
      .toBeGreaterThan(1)
    await button('Finish speaking').click()
  }
  await expect(root).toHaveAttribute('data-live', '1')
  await button('Minimize call').press('Enter')
  const mini = page.getByRole('group', { name: 'Voice chat', exact: true })
  await expect(mini).toContainText('Listening')
  await expect(root).toHaveAttribute('data-live', '1')
  await page.locator('#composer').fill('My draft')
  await expect(page.locator('#composer')).toHaveValue('My draft')
  await page.screenshot({ path: info.outputPath('voice-elsewhere.png'), scale: 'css' })
  await mini.getByRole('button', { name: 'Open call' }).press('Enter')
  await finish()
  await expect(dialog).toContainText('Which day?')
  await expect(root).toHaveAttribute('data-live', '0')
  await button('Hear question').click()
  await expect(root).toHaveAttribute('data-spoken', /Which day.*Friday.*Monday/)
  await resize(520, 500)
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  const input = dialog.getByRole('textbox', { name: 'Your answer' })
  await input.fill('Monday')
  await button('Dictate answer').press('Enter')
  await expect(root).toHaveAttribute('data-live', '1')
  await expect(button('Submit')).toBeDisabled()
  await expect(dialog).toContainText('Listening for your answer')
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    await expect(button('Finish answer')).toBeInViewport({ ratio: 1 })
    await expect(button('End call')).toBeInViewport({ ratio: 1 })
    expect(
      await dialog.evaluate((el) => {
        const notice = el.querySelector('.toast')
        return (
          !notice ||
          notice.getBoundingClientRect().top >=
            el.querySelector('.call-controls')!.getBoundingClientRect().bottom
        )
      }),
    ).toBe(true)
    await page.screenshot({ path: info.outputPath('spoken-answer-' + colorScheme + '.png'), scale: 'css' })
  }
  await button('Finish answer').press('Enter')
  await expect(input).toHaveValue('Monday after lunch')
  await expect(root).toHaveAttribute('data-live', '0')
  const responses = () => server.calls.filter((c) => c.method === 'clarify.respond')
  expect(responses()).toHaveLength(0)
  await button('Turn off speaker').click()
  await button('Submit').press('Enter')
  await expect.poll(responses).toHaveLength(1)
  expect(responses()[0].params.answer).toBe('Monday after lunch')
  await finish()
  await expect(dialog).toBeHidden()
  await expect(root).toHaveAttribute('data-live', '0')
  await expect(page.getByRole('group', { name: 'Hermes request' })).toContainText('Read the sample notes?')
  expect(server.calls.some((c) => c.method === 'approval.respond')).toBe(false)
  await expect(root).toHaveAttribute('data-spoken', /Which day.*Friday.*Monday/)
  await expect(page.locator('#composer')).toHaveValue('My draft')
})

test('Talk from Favorites respects a draft, speech corrections and a standalone stop command', async ({
  hq: { page, server, resize },
}, info) => {
  await jasper(page)
  const turns = ['Har miss, stop the job.', 'Hey Hermes, stop listening!']
  const calls = services(server, (q) => {
    if (q.path === '/api/audio/voice-live/status') return { engines: { demo: { available: true } } }
    if (q.path === '/api/config') return { voice: { barge_in: false } }
    if (q.path !== '/api/audio/transcribe') return 404
    return { transcript: turns.shift() }
  })
  const item = { ...createAction('talk', 'main', 'jasper'), name: 'Talk to Jasper' }
  await page.evaluate((item) => {
    const p = JSON.parse(localStorage.getItem('hq.settings')!)
    p.quickBoard = { tiles: [item], pages: [] }
    localStorage.setItem('hq.settings', JSON.stringify(p))
  }, item)
  await page.reload()
  await fakeInput(page)
  await page.locator('#composer').fill('Do not send this draft')
  await resize(520, 500)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true })
  await settings.getByRole('button', { name: 'Settings navigation' }).click()
  await settings.getByRole('button', { name: 'Voice & microphone' }).click()
  await settings.getByRole('switch', { name: 'Gateway transcription' }).click()
  await settings.getByLabel('Heard as', { exact: true }).fill('har miss')
  await settings.getByLabel('Replace with', { exact: true }).fill('Hermes')
  await settings.getByRole('button', { name: 'Save correction' }).press('Enter')
  await expect(settings.getByRole('button', { name: 'Remove correction for har miss' })).toBeVisible()
  expect(await settings.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  await page.screenshot({ path: info.outputPath('voice-settings.png'), scale: 'css' })
  await settings.getByRole('button', { name: /Check live voice/ }).click()
  await expect(settings).toContainText('Available live voice engines · demo')
  await page.keyboard.press('Escape')
  await expect(settings).toBeHidden()
  await resize(1230, 810)
  await page
    .getByRole('navigation', { name: 'Workspace' })
    .getByRole('button', { name: 'More', exact: true })
    .click()
  await page
    .getByRole('group', { name: 'More destinations' })
    .getByRole('button', { name: 'Favorites', exact: true })
    .press('Enter')
  await page
    .getByRole('main', { name: 'Favorites' })
    .getByRole('button', { name: 'Talk to Jasper', exact: true })
    .click()
  await page.getByRole('button', { name: 'Open call', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Voice chat' })
  await expect(dialog).toContainText('Listening')
  await dialog.getByRole('button', { name: 'Turn off speaker' }).click()
  const finish = dialog.getByRole('button', { name: 'Finish speaking' })
  const sends = () => server.calls.filter((c) => c.method === 'prompt.submit')
  await expect
    .poll(() =>
      dialog
        .locator('.voice-orb')
        .evaluate((el) => Number((el as HTMLElement).style.getPropertyValue('--level'))),
    )
    .toBeGreaterThan(1)
  await finish.click()
  await expect.poll(sends).toHaveLength(1)
  expect(sends()[0].params).toMatchObject({
    text: 'Hermes, stop the job.',
    voice_turn: true,
    session_id: 'jasper-main',
  })
  await expect(dialog).toContainText('Listening')
  await expect
    .poll(() =>
      dialog
        .locator('.voice-orb')
        .evaluate((el) => Number((el as HTMLElement).style.getPropertyValue('--level'))),
    )
    .toBeGreaterThan(1)
  await finish.click()
  await expect(dialog).toBeHidden()
  expect(sends()).toHaveLength(1)
  const clips = calls.filter((c) => c.path === '/api/audio/transcribe')
  expect(clips).toHaveLength(2)
  expect(clips.every((c) => c.profile === 'jasper' && c.body.mime_type === 'audio/webm')).toBe(true)
  await expect(page.locator('#composer')).toHaveValue('Do not send this draft')
  await expect(page.locator('html')).toHaveAttribute('data-live', '0')
})

test('microphone diagnostics close the local meter when leaving Settings',async({hq:{page,resize,server}})=>{
 await jasper(page)
 await resize(1250,900)
 await fakeInput(page)
 await page.getByRole('button',{name:'Settings',exact:true}).click()
 const dialog=page.getByRole('dialog',{name:'Settings'})
 await dialog.getByRole('navigation').getByRole('button',{name:'Voice & microphone'}).click()
 await dialog.getByRole('button',{name:/Test microphone/}).click()
 await expect(page.locator('html')).toHaveAttribute('data-live','1')
 await page.keyboard.press('Escape')
 await expect(page.locator('html')).toHaveAttribute('data-live','0')
 expect(server.calls.some(c=>c.method==='prompt.submit')).toBe(false)
})
