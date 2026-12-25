import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { AxeBuilder } from '@axe-core/playwright'
import { expect, isolateTestPointer, jasper, test } from './support/fixture'
import { fakeInput } from './support/fake-input'
import { services } from './support/services'
import { gateway, intro, openStudio } from './support/open-claw'
import type { Page } from '@playwright/test'

const title = 'Add Bots from gateways'
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const picker = (page: Page) => page.getByRole('dialog', { name: title })
const linked = (page: Page) => page.getByRole('region', { name: 'Linked Bots' })

async function checkDialog(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .include('dialog[open]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .setLegacyMode()
    .analyze()
  expect(violations.filter((v) => ['serious', 'critical'].includes(v.impact || ''))).toEqual([])
}

async function search(page: Page, query: string) {
  await button(page, 'Search').click()
  const input = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
  await input.fill(query)
  await input.press('Enter')
}

async function linkForMemo(page: Page, name: string) {
  await search(page, title)
  const toggle = picker(page).getByRole('switch', { name: new RegExp(name) })
  await toggle.click()
  await expect(toggle).toBeChecked()
  await button(page, 'Done').click()
  await linked(page)
    .getByRole('button', { name: new RegExp(name) })
    .press('Enter')
  const chat = page.locator('dialog.linked-chat')
  const record = chat.getByRole('button', { name: 'Record voice memo' })
  const sheet = page.getByRole('dialog', { name: 'Voice memo', exact: true })
  const mic = sheet.getByRole('button', { name: 'Record voice memo' })
  await expect(record).toBeEnabled()
  return { chat, record, sheet, mic }
}

test('linked memo to OpenClaw stays with the selected draft, previews locally and retries only on Send', async ({
  hq,
}, info) => {
  const { page, server, resize } = hq
  const studio = await gateway(false)
  try {
    const remote = await openStudio(hq, studio)
    await remote.locator('#composer').fill('Only for Nova')
    await remote.evaluate(() => window.hq.call('gatewayUse', { id: '' }))
    const requests = services(server, () => 404)
    await page.evaluate(() => {
      const prefs = JSON.parse(localStorage.getItem('hq.settings') || '{}')
      localStorage.setItem(
        'hq.settings',
        JSON.stringify({
          ...prefs,
          gatewayTranscription: true,
          memoTranscription: true,
          memoOnRelease: true,
          recognition: 'gateway',
        }),
      )
    })
    await page.reload()
    await fakeInput(page)
    await page.locator('#composer').fill('Local draft')
    const { chat, record, sheet, mic } = await linkForMemo(page, 'Nova')
    const chats = chat.getByRole('button', { name: 'Chats', exact: true })
    const input = chat.getByRole('textbox')
    const send = chat.getByRole('button', { name: 'Send message' })
    const sent = () => studio.calls.filter((call) => call.method === 'chat.send')
    await input.fill('For the main chat')
    await chats.click()
    await chat.getByRole('button', { name: 'Studio notes' }).click()
    await input.fill('Compare these proofs.')
    await resize(520, 500)
    await record.press('Enter')
    await expect(sheet).toContainText('Nova · Print shop · Studio notes')
    await expect(mic).toBeFocused()
    await expect(page.locator('html')).not.toHaveAttribute('data-mics')
    await mic.press('Space')
    const stop = sheet.getByRole('button', { name: 'Stop recording' })
    await expect(stop).toBeFocused()
    await expect(sheet.locator('time')).toHaveText(/0:0[1-9]/)
    await stop.press('Enter')
    await expect(page.locator('html')).toHaveAttribute('data-live', '0')
    await expect(sheet.locator('audio')).toBeVisible()
    // The words already typed can go with it.
    await expect(sheet.getByRole('button', { name: 'Send memo' })).toBeVisible()
    await expect(sheet.getByRole('button', { name: /transcript|Transcribe/i })).toHaveCount(0)
    await expect(sheet.getByRole('switch')).toHaveCount(0)
    const add = sheet.getByRole('button', { name: 'Add to draft' })
    await expect(add).toBeFocused()
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
      await expect(add).toBeInViewport({ ratio: 1 })
      await sheet.screenshot({ path: info.outputPath('linked-memo-' + colorScheme + '.png'), scale: 'css' })
    }
    await add.press('Enter')
    const player = chat.locator('.attachment-tray .memo-playback')
    await expect(player).toBeVisible()
    await expect(record).toBeDisabled()
    await expect(input).toBeFocused()
    await expect(input).toHaveValue('Compare these proofs.')
    await player.locator('audio').evaluate((audio: HTMLAudioElement) => (audio.muted = true))
    await player.getByRole('button', { name: 'Play voice memo' }).press('Enter')
    await expect(player.getByRole('button', { name: 'Pause voice memo' })).toBeVisible()
    await expect(player.getByRole('slider')).toBeEnabled()
    await expect(send).toBeInViewport({ ratio: 1 })
    await chat.screenshot({ path: info.outputPath('linked-memo-draft.png'), scale: 'css' })
    await chats.click()
    await chat.getByRole('button', { name: 'Main chat' }).click()
    await expect(input).toHaveValue('For the main chat')
    await expect(player).toHaveCount(0)
    await chats.click()
    await chat.getByRole('button', { name: 'Studio notes' }).click()
    await expect(player).toBeVisible()
    await expect(input).toHaveValue('Compare these proofs.')
    expect(sent()).toHaveLength(0)
    const accept = studio.methods['chat.send']
    studio.methods['chat.send'] = () => ({ status: 'error' })
    await send.click()
    await expect(chat.getByRole('alert')).toContainText('accept this message')
    await expect(player).toBeVisible()
    await expect(input).toHaveValue('Compare these proofs.')
    expect(sent()).toHaveLength(1)
    studio.methods['chat.send'] = accept
    await send.click()
    await expect(chat).toContainText('Working')
    const row = chat.locator('.message.user .bubble').last()
    await expect(row).toHaveText('Compare these proofs.')
    await expect(row.getByRole('img', { name: 'Voice memo' })).toBeVisible()
    await expect(row.locator('audio, .file-chip')).toHaveCount(0)
    expect(sent()).toHaveLength(2)
    for (const { params } of sent()) {
      expect(params).toMatchObject({
        sessionKey: 'agent:main:studio',
        agentId: 'main',
        message: 'Compare these proofs.',
        attachments: [
          { fileName: 'voice-memo.wav', mimeType: 'audio/wav', content: expect.stringMatching(/^UklGR/) },
        ],
      })
    }
    expect(sent()[0].params.attachments).toEqual(sent()[1].params.attachments)
    expect(requests.filter((q) => q.path.includes('/audio/'))).toEqual([])
    expect(server.calls.filter((c) => ['prompt.submit', 'file.attach'].includes(c.method))).toEqual([])
    await page.keyboard.press('Escape')
    await expect(page.locator('#composer')).toHaveValue('Local draft')
    await expect(remote.locator('#composer')).toHaveValue('Only for Nova')
  } finally {
    studio.close()
  }
})

test('linked memo from OpenClaw to Hermes requires explicit Send even after a long hold', async ({ hq }) => {
  const { server, app } = hq
  const studio = await gateway(false)
  try {
    const page = await openStudio(hq, studio)
    const win = await app.browserWindow(page)
    await win.evaluate((w) => w.setSize(1440, 900))
    await win.dispose()
    await isolateTestPointer(app, page)
    await fakeInput(page)
    await page.locator('#composer').fill('Keep on OpenClaw')
    const { chat, record, sheet, mic } = await linkForMemo(page, 'Jasper')
    // The keyboard opens the recorder idle. A pointer press would already record.
    await record.press('Enter')
    await expect(sheet).toContainText('Jasper · Local Hermes · Main chat')
    const box = (await mic.boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await expect(sheet.getByRole('status', { name: 'Microphone state' })).toHaveText('Recording…')
    await expect(sheet.locator('time')).toHaveText(/0:0[1-9]/)
    await page.mouse.up()
    await expect(sheet.locator('audio')).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('data-live', '0')
    const uploads = () => server.calls.filter((c) => c.method === 'file.attach')
    const sends = () => server.calls.filter((c) => c.method === 'prompt.submit')
    expect(uploads()).toHaveLength(0)
    expect(sends()).toHaveLength(0)
    await sheet.getByRole('button', { name: 'Send memo' }).click()
    await expect(chat).toContainText('Received your voice memo.')
    const row = chat.locator('.message.user .bubble').last()
    await expect(row).toHaveText('Voice memo (no transcript)')
    await expect(row.locator('.memo-indicator')).toBeVisible()
    await expect(row.locator('audio, .file-chip')).toHaveCount(0)
    expect(uploads()).toMatchObject([
      {
        profile: 'jasper',
        params: {
          session_id: 'jasper-main',
          name: 'voice-memo.wav',
          data_url: expect.stringMatching(/^data:audio\/wav;base64,UklGR/),
        },
      },
    ])
    expect(uploads()[0].params.path).toBeUndefined()
    expect(sends()).toMatchObject([
      {
        profile: 'jasper',
        params: {
          session_id: 'jasper-main',
          text: expect.stringMatching(
            /^MEDIA:"[^"]+[\\/]voice-memo.wav"\n\nVoice memo transcript: \(unavailable\)$/,
          ),
        },
      },
    ])
    await page.keyboard.press('Escape')
    await expect(page.locator('#composer')).toHaveValue('Keep on OpenClaw')
    await search(page, 'Jasper Local Hermes')
    await expect(row).toHaveText('Voice memo (no transcript)')
    await expect(row.locator('.memo-indicator')).toBeVisible()
    expect(uploads()).toHaveLength(1)
    expect(sends()).toHaveLength(1)
    expect(studio.calls.some((c) => c.method === 'chat.send')).toBe(false)
  } finally {
    studio.close()
  }
})

test('removed and unconfirmed linked memos never return on reconnect or reload', async ({ hq }) => {
  const { page, server } = hq
  const studio = await gateway(false)
  try {
    const remote = await openStudio(hq, studio)
    await remote.evaluate(() => window.hq.call('gatewayUse', { id: '' }))
    await fakeInput(page)
    const { chat, record, sheet, mic } = await linkForMemo(page, 'Maple')
    const player = chat.locator('.memo-playback')
    const send = chat.getByRole('button', { name: 'Send message' })
    const sends = () => studio.calls.filter((c) => c.method === 'chat.send')
    for (const remove of [true, false]) {
      // The keyboard opens the recorder idle. A slow click would already record.
      await record.press('Enter')
      await mic.press('Space')
      await expect(sheet.locator('time')).toHaveText(/0:0[1-9]/)
      await sheet.getByRole('button', { name: 'Stop recording' }).click()
      await sheet.getByRole('button', { name: 'Add to draft' }).click()
      await expect(player).toBeVisible()
      await expect(send).toBeEnabled()
      if (remove) {
        await player.getByRole('button', { name: 'Remove voice memo' }).press('Enter')
        await expect(player).toHaveCount(0)
        await expect(send).toBeDisabled()
      }
      expect(sends()).toHaveLength(0)
    }
    studio.methods['chat.send'] = () => ({ status: 'started' })
    await send.click()
    await expect(chat.getByRole('alert')).toContainText('unconfirmed')
    await expect(send).toBeDisabled()
    await chat.getByRole('button', { name: 'Reconnect' }).click()
    await expect(record).toBeEnabled()
    await expect(chat.getByRole('alert')).toContainText('unconfirmed')
    await expect(player).toHaveCount(0)
    await expect(send).toBeDisabled()
    await page.reload()
    await linked(page).getByRole('button', { name: /Maple/ }).click()
    await expect(record).toBeEnabled()
    await expect(player).toHaveCount(0)
    await expect(send).toBeDisabled()
    expect(sends()).toHaveLength(1)
    expect(sends()[0].params).toMatchObject({
      agentId: 'maple',
      sessionKey: 'agent:maple:main',
      message: 'Voice memo (no transcript)',
      attachments: [{ fileName: 'voice-memo.wav', mimeType: 'audio/wav' }],
    })
    expect(server.calls.some((c) => ['prompt.submit', 'file.attach'].includes(c.method))).toBe(false)
  } finally {
    studio.close()
  }
})

test('the Hermes picker offers connection setup and returns to the original Bot and draft', async ({
  hq: { page },
}) => {
  await jasper(page)
  await page.locator('#composer').fill('Stay with Jasper')
  await button(page, 'Create chat or group').press('Enter')
  await page.getByRole('menuitem', { name: title }).click()
  await expect(picker(page).getByRole('searchbox')).toBeFocused()
  await expect(picker(page)).toContainText('Connect another gateway to choose its Bots')
  await button(page, 'Connect to OpenClaw').click()
  await expect(page.getByRole('dialog', { name: 'Connect to OpenClaw' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(picker(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('#composer')).toHaveValue('Stay with Jasper')
  await expect(page.locator('.chat-title')).toContainText('Jasper')
})

test('linked memo handles denial, cancelled permission and revoked source access without sending', async ({
  hq,
}) => {
  const { page, server } = hq
  const studio = await gateway(false)
  try {
    const remote = await openStudio(hq, studio)
    await remote.evaluate(() => window.hq.call('gatewayUse', { id: '' }))
    await page.evaluate(() => {
      Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
        configurable: true,
        value: async () => {
          throw new DOMException('Fixture denied', 'NotAllowedError')
        },
      })
    })
    const { chat, record, sheet, mic } = await linkForMemo(page, 'Maple')
    const input = chat.getByRole('textbox')
    await input.fill('Keep the caption')
    await record.click()
    await mic.press('Enter')
    await expect(sheet.getByRole('alert')).toContainText('Microphone access is off')
    await fakeInput(page, true)
    const doc = page.locator('html')
    await mic.press('Enter')
    await expect(doc).toHaveAttribute('data-live', '1')
    await sheet.getByRole('button', { name: 'Discard' }).click()
    await page.keyboard.press('Escape')
    await expect(sheet).toBeHidden()
    await expect(input).toHaveValue('Keep the caption')
    await page.evaluate(() => document.documentElement.dispatchEvent(new Event('grant-test-mic')))
    await expect(doc).toHaveAttribute('data-live', '0')
    await record.click()
    await mic.press('Enter')
    await expect(doc).toHaveAttribute('data-mics', '2')
    await page.evaluate(() => document.documentElement.dispatchEvent(new Event('grant-test-mic')))
    await expect(sheet.getByRole('button', { name: 'Stop recording' })).toBeVisible()
    await remote.evaluate(() => window.hq.call('gatewayReadOnly', { enabled: true }))
    await expect(doc).toHaveAttribute('data-live', '0')
    await expect(sheet).toBeHidden()
    await expect(record).toBeDisabled()
    await expect(chat).toContainText('read-only')
    await expect(input).toHaveValue('Keep the caption')
    expect(studio.calls.some((c) => c.method === 'chat.send')).toBe(false)
    expect(server.calls.some((c) => ['prompt.submit', 'file.attach'].includes(c.method))).toBe(false)
  } finally {
    studio.close()
  }
})

test('individual and whole OpenClaw links use the owning account without changing either draft', async ({
  hq,
}, info) => {
  test.setTimeout(120000)
  const { page, resize, server } = hq
  const studio = await gateway(false)
  try {
    const remote = await openStudio(hq, studio)
    await remote.locator('#composer').fill('Print shop only')
    await remote.evaluate(() => window.hq.call('gatewayUse', { id: '' }))
    await page.locator('#composer').fill('Local draft')
    await search(page, title)
    const dialog = picker(page)
    const maple = dialog.getByRole('switch', { name: /Maple/ })
    const all = dialog.getByRole('switch', { name: 'All Bots from Print shop' })
    await expect(maple).toBeVisible()
    await expect(dialog).not.toContainText('Jasper')
    await maple.press('Space')
    await expect(maple).toBeChecked()
    for (const [width, height] of [
      [1440, 900],
      [520, 500],
    ]) {
      await resize(width, height)
      for (const colorScheme of ['dark', 'light'] as const) {
        await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
        await expect(maple).toBeChecked()
        expect(await dialog.locator('.dialog-body').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
          true,
        )
        await dialog.screenshot({
          path: info.outputPath('links-' + width + '-' + colorScheme + '.png'),
          scale: 'css',
        })
      }
    }
    await checkDialog(page)
    await resize(1440, 900)
    await button(page, 'Done').click()
    await expect(linked(page)).toContainText('Maple')
    await expect(linked(page)).not.toContainText('Nova')
    await linked(page).getByRole('button', { name: /Maple/ }).click()
    const chat = page.getByRole('dialog', { name: 'Maple · Main chat' })
    const composer = chat.getByRole('textbox')
    await expect(composer).toBeFocused()
    await composer.fill('Review this sketch')
    await composer.press('Enter')
    const call = () => studio.calls.find((c) => c.method === 'chat.send')?.params
    await expect
      .poll(call)
      .toMatchObject({ agentId: 'maple', sessionKey: 'agent:maple:main', message: 'Review this sketch' })
    await expect(chat.locator('.working-indicator')).toContainText('Maple is thinking')
    await expect(chat.locator('.typing-dots i')).toHaveCount(3)
    const sent = chat.locator('.message.user .bubble').last()
    await sent.focus()
    const reply = { sessionKey: 'agent:maple:main', runId: call()!.idempotencyKey }
    studio.event('chat', {
      ...reply,
      seq: 1,
      state: 'delta',
      message: { role: 'assistant', content: 'Blue ink' },
    })
    await expect(chat).toContainText('Blue ink')
    await expect(chat.locator('.working-indicator')).toHaveCount(0)
    studio.event('chat', {
      ...reply,
      seq: 2,
      state: 'final',
      message: { role: 'assistant', content: 'Blue ink works.' },
    })
    await expect(chat).toContainText('Blue ink works.')
    await expect(sent).toBeFocused()
    await expect(chat.getByText('Review this sketch', { exact: true })).toHaveCount(1)
    await composer.fill('Later for Maple')
    await checkDialog(page)
    await chat.screenshot({ path: info.outputPath('links-chat.png'), scale: 'css' })
    await page.keyboard.press('Escape')
    await expect(page.locator('#composer')).toHaveValue('Local draft')
    await expect(remote.locator('.chat-title')).toContainText('Nova')
    await expect(remote.locator('#composer')).toHaveValue('Print shop only')
    await linked(page).getByRole('button', { name: /Maple/ }).click()
    await expect(composer).toHaveValue('Later for Maple')
    await page.keyboard.press('Escape')
    await button(page, 'Manage linked Bots').click()
    await all.click()
    // All Bots includes it, and it can still be left out.
    await expect(maple).toBeChecked()
    await expect(maple).toBeEnabled()
    await page.keyboard.press('Escape')
    await expect(linked(page).locator('.bot-button')).toHaveCount(2)
    await page.reload()
    await expect(linked(page).locator('.bot-button')).toHaveCount(2)
    await search(page, 'Nova Print shop')
    const nova = page.getByRole('dialog', { name: 'Nova · Main chat' })
    await expect(nova).toContainText(intro)
    await expect(nova).not.toContainText('Private chain')
    await expect(nova.getByRole('textbox')).toHaveValue('')
    await page.keyboard.press('Escape')
    await expect(remote.locator('#composer')).toHaveValue('Print shop only')
    await expect(page.locator('#composer')).toHaveValue('Local draft')
    await page.locator('.place-bar').getByRole('button', { name: 'More' }).click()
    await page
      .getByRole('group', { name: 'More destinations' })
      .getByRole('button', { name: 'Gateways', exact: true })
      .click()
    await page.getByRole('button', { name: /Add Bots from gateways/ }).click()
    await all.click()
    await expect(maple).toBeChecked()
    await expect(maple).toBeEnabled()
    await maple.click()
    await button(page, 'Done').click()
    await expect(page.getByRole('dialog', { name: 'Gateways', exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(linked(page)).toHaveCount(0)
    expect(server.calls.some((c) => c.method === 'prompt.submit')).toBe(false)
    expect(studio.calls.filter((c) => ['chat.send', 'sessions.create'].includes(c.method))).toHaveLength(1)
  } finally {
    studio.close()
  }
})

test('linked OpenClaw uses chat presentation without activating host files, sessions or drafts', async ({
  hq: { page, resize, server },
}, info) => {
  const studio = await gateway(false)
  try {
    await jasper(page)
    await page.locator('#composer').fill('Only for Jasper')
    const now = Date.now()
    studio.messages.push(
      ...Array.from({ length: 24 }, (_, i) => ({
        role: i % 2 ? 'assistant' : 'user',
        timestamp: now + i,
        content: 'Proof ' + i,
      })),
      { role: 'user', timestamp: now + 30, content: 'Keep **literal** text.' },
      { role: 'assistant', timestamp: now + 31, content: '**Friday**\n\n- Blue\n- Gold' },
      {
        role: 'assistant',
        timestamp: now + 32,
        content: [
          '[Notes](file:///sample/notes.txt) · [Source](https://example.invalid/) · ![Sample](https://example.invalid/image.png)',
          '[Citation](#gbrain/notes) · [Preview](sandbox:/sample/proof.html)',
          '|Ink|Count|\n|---|---|\n|Blue|3|',
          '```ts\nconst proofs = 3\n```',
        ].join('\n\n'),
      },
    )
    await page.evaluate(
      (address) =>
        window.hq.call('openClawAdd', {
          address,
          name: 'Print shop',
          method: 'token',
          secret: 'fictional-token',
          stayInPicker: true,
        }),
      studio.address,
    )
    await search(page, title)
    const nova = picker(page).getByRole('switch', { name: /Nova/ })
    await nova.click()
    await expect(nova).toBeChecked()
    await button(page, 'Done').click()
    await linked(page).getByRole('button', { name: /Nova/ }).press('Enter')
    const chat = page.getByRole('dialog', { name: 'Nova · Main chat' })
    const log = chat.getByRole('log', { name: 'Conversation with Nova' })
    const composer = chat.getByRole('textbox', { name: 'Message Nova' })
    const chats = chat.getByRole('button', { name: 'Chats', exact: true })
    await expect(composer).toBeFocused()
    await expect(chat.locator('.chat-title')).toContainText('Print shop · @main')
    await expect(chats).toHaveAccessibleDescription('Nova · Main chat · Print shop · @main')
    await expect(chat.locator('.chat-header .chat-title .face')).toHaveAttribute('width', '24')
    await expect(chat.locator('.linked-source, select')).toHaveCount(0)
    await expect(chat.locator('.composer-dock .compose-bar textarea')).toHaveAttribute('rows', '1')
    await expect(log).toHaveAttribute('aria-live', 'off')
    await expect(log.locator('.message.user .bubble').last()).toHaveText('Keep literal text.')
    await expect(log.locator('.message.user .bubble').last().locator('strong')).toHaveText('literal')
    await expect(log.locator('.assistant .markdown strong')).toHaveText('Friday')
    await expect(log.locator('.assistant .markdown li')).toHaveText(['Blue', 'Gold'])
    const joined = log.locator('.message.assistant.joined .bubble')
    await expect(joined.locator('td')).toHaveText(['Blue', '3'])
    await expect(joined.locator('.code-block code')).toContainText('const proofs = 3')
    await expect(joined).toContainText('Notes · Source · Sample')
    // Only the web address is live. The paths, the picture and the brain page
    // belong to another gateway and never came as files, so they stay words.
    await expect(joined.locator('a')).toHaveText(['Source'])
    await expect(joined.locator('img, .inline-image, .link-chip, .file-chip')).toHaveCount(0)
    await expect(joined.getByRole('button')).toHaveText([/Expand table/, 'Copy'])
    await expect(log).not.toContainText('Private chain')
    await joined.focus()
    await joined.press('Shift+F10')
    await expect(page.getByRole('menuitem', { name: /Branch|Regenerate|Library|Forward|Pin/ })).toHaveCount(0)
    await page.keyboard.press('Escape')
    await composer.fill('Draft for Nova')
    await composer.dispatchEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true })
    await composer.press('Shift+Enter')
    await expect(composer).toHaveValue('Draft for Nova\n')
    for (const [width, height] of [
      [1440, 900],
      [520, 500],
    ]) {
      await resize(width, height)
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
        await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
        await expect(composer).toBeInViewport({ ratio: 1 })
        await expect
          .poll(() => log.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop))
          .toBeLessThan(2)
        expect(await log.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
        await chat.screenshot({
          path: info.outputPath('linked-chat-' + width + '-' + colorScheme + '.png'),
          scale: 'css',
        })
      }
    }
    await log.evaluate((el) => {
      el.scrollTop = 0
    })
    const jump = chat.getByRole('button', { name: 'Scroll to bottom' })
    await expect(jump).toBeVisible()
    await chats.press('Enter')
    await expect(chat.getByRole('button', { name: 'Studio notes' })).toBeEnabled()
    await page.keyboard.press('Escape')
    await expect(composer).toBeFocused()
    await expect(jump).toBeVisible()
    await jump.press('Enter')
    await expect(jump).toHaveCount(0)
    await composer.fill('A longer draft\n'.repeat(8))
    await chat.getByRole('button', { name: 'Expand draft' }).press('Enter')
    await expect(composer).toBeFocused()
    await composer.press('Escape')
    await expect(chat.getByRole('button', { name: 'Expand draft' })).toBeVisible()
    await composer.press('Escape')
    await expect(chat).toHaveCount(0)
    await expect(page.locator('#composer')).toHaveValue('Only for Jasper')
    expect(studio.calls.some((c) => c.method === 'chat.send')).toBe(false)
    expect(server.calls.some((c) => ['prompt.submit', 'file.attach'].includes(c.method))).toBe(false)
  } finally {
    studio.close()
  }
})

test('an OpenClaw destination can link one Hermes main chat and return to its own unsent text', async ({
  hq,
}) => {
  const { page, app } = hq
  const studio = await gateway(false)
  try {
    const remote = await openStudio(hq, studio)
    const win = await app.browserWindow(remote)
    await win.evaluate((w) => w.setSize(1200, 800))
    await win.dispose()
    await remote.locator('#composer').fill('Only for Nova')
    await button(remote, 'Create chat or section').click()
    await remote.getByRole('menuitem', { name: title }).click()
    const dialog = picker(remote)
    await dialog.getByRole('searchbox').fill('Jasper')
    const jasperSwitch = dialog.getByRole('switch', { name: /Jasper.*Local Hermes/ })
    await expect(jasperSwitch).toBeVisible()
    await expect(dialog.getByRole('switch')).toHaveCount(1)
    await jasperSwitch.click()
    await button(remote, 'Done').click()
    await expect(linked(remote).locator('.bot-button')).toHaveCount(1)
    await page.locator('#composer').fill('For Jasper')
    await page.locator('.bot-button[data-profile="default"]').click()
    await expect(page.locator('.chat-title')).not.toContainText('Jasper')
    await linked(remote)
      .getByRole('button', { name: /Jasper/ })
      .click()
    const chat = remote.getByRole('dialog', { name: 'Jasper · Main chat' })
    await expect(chat).toContainText('All set for Friday.')
    await chat.getByRole('textbox').fill('Check the proof')
    await chat.getByRole('button', { name: 'Send message' }).click()
    await expect(chat).toContainText('Received Check the proof')
    expect(hq.server.calls.filter((c) => c.method === 'prompt.submit')).toMatchObject([
      { profile: 'jasper', params: { session_id: 'jasper-main', text: 'Check the proof' } },
    ])
    await chat.getByRole('textbox').fill('approval demo')
    await chat.getByRole('button', { name: 'Send message' }).click()
    await expect(chat).toContainText('Read the sample notes?')
    await chat.getByRole('button', { name: 'Deny' }).click()
    await expect(chat).toContainText('Decision received.')
    expect(hq.server.calls.filter((c) => c.method === 'approval.respond')).toMatchObject([
      { profile: 'jasper', params: { session_id: 'jasper-main', choice: 'deny' } },
    ])
    hq.server.threads.set('jasper-retouch', [])
    hq.server.titles.set('jasper-retouch', 'Retouch')
    await chat.getByRole('button', { name: 'Chats', exact: true }).click()
    await chat.getByRole('button', { name: 'Retouch' }).click()
    const side = remote.getByRole('dialog', { name: 'Jasper · Retouch' })
    const path = join(hq.dir, 'retouch.txt')
    await writeFile(path, 'Satin finish')
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
    }, path)
    await side.getByRole('button', { name: 'Attach files' }).click()
    await expect(side).toContainText('retouch.txt')
    await side.getByRole('textbox').fill('Finish the print')
    await side.getByRole('button', { name: 'Send message' }).click()
    await expect
      .poll(() => hq.server.calls.filter((c) => c.method === 'prompt.submit').at(-1)?.params)
      .toMatchObject({
        session_id: 'jasper-retouch',
        text: expect.stringContaining('Finish the print'),
      })
    expect(hq.server.calls.filter((c) => c.method === 'file.attach').at(-1)?.params).toMatchObject({
      session_id: 'jasper-retouch',
    })
    await expect(side).toContainText('Received')
    await remote.keyboard.press('Escape')
    await expect(page.locator('.chat-title')).not.toContainText('Jasper')
    await page.getByTitle('Jasper', { exact: true }).click()
    await expect(page.locator('#composer')).toHaveValue('For Jasper')
    await expect(remote.locator('#composer')).toHaveValue('Only for Nova')
    await expect(linked(page)).toHaveCount(0)
    expect(studio.calls.some((c) => c.method === 'chat.send')).toBe(false)
  } finally {
    studio.close()
  }
})

test('a pinned gateway can open a linked read-only main chat while the source window is closed', async ({
  hq,
}) => {
  const { page, app } = hq
  const studio = await gateway(false)
  try {
    const remote = await openStudio(hq, studio)
    await remote.evaluate(() => window.hq.call('gatewayReadOnly', { enabled: true }))
    await remote.close()
    await expect.poll(() => app.windows().length).toBe(1)
    const bar = page.locator('.place-bar')
    await bar.getByRole('button', { name: 'More' }).click()
    const menu = page.getByRole('group', { name: 'More destinations' })
    await menu.getByRole('button', { name: 'Pin Gateways', exact: true }).click()
    await page.keyboard.press('Escape')
    await bar.getByRole('button', { name: 'Gateways', exact: true }).click()
    await page.getByRole('button', { name: /Add Bots from gateways/ }).click()
    const nova = picker(page).getByRole('switch', { name: /Nova/ })
    await nova.click()
    await expect(nova).toBeChecked()
    await button(page, 'Done').click()
    await page.keyboard.press('Escape')
    await linked(page).getByRole('button', { name: /Nova/ }).click()
    const chat = page.getByRole('dialog', { name: 'Nova · Main chat' })
    await expect(chat).toContainText(intro)
    await expect(chat).toContainText('read-only')
    await expect(chat.getByRole('textbox')).toBeDisabled()
    await expect(chat.getByRole('button', { name: 'Attach files' })).toBeDisabled()
    await expect(chat.getByRole('button', { name: 'Record voice memo' })).toBeDisabled()
    await expect(chat.getByRole('button', { name: 'Send message' })).toBeDisabled()
    await chat.getByRole('button', { name: 'Chats', exact: true }).press('Enter')
    await expect(chat.getByRole('button', { name: 'Studio notes' })).toBeEnabled()
    await expect(chat.getByRole('button', { name: 'New chat' })).toHaveCount(0)
    await chat.getByRole('button', { name: 'Back to chat' }).press('Enter')
    await expect(chat.getByRole('textbox')).toBeDisabled()
    expect(app.windows()).toHaveLength(1)
    expect(studio.calls.some((c) => c.method === 'chat.send')).toBe(false)
  } finally {
    studio.close()
  }
})

test('signing in inside Add Bots keeps the picker, handles an instant reply and survives a reload', async ({
  hq,
}) => {
  const { page, app, server } = hq
  const studio = await gateway(false)
  try {
    await jasper(page)
    await page.locator('#composer').fill('Original draft')
    await search(page, 'add bot from another gateway')
    await button(page, 'Connect to OpenClaw').click()
    const login = page.getByRole('dialog', { name: 'Connect to OpenClaw' })
    await login.getByLabel('Gateway address', { exact: true }).fill(studio.address)
    await login.getByLabel('Gateway name (optional)').fill('Print shop')
    await login.getByLabel('Gateway token').fill('fictional-token')
    await button(page, 'Connect').click()
    const dialog = picker(page)
    await expect(dialog.getByRole('searchbox')).toBeFocused()
    await dialog.getByRole('searchbox').fill('Maple Print shop')
    const maple = dialog.getByRole('switch', { name: /Maple/ })
    await maple.click()
    await expect(maple).toBeChecked()
    expect(app.windows()).toHaveLength(1)
    await button(page, 'Done').click()
    await expect(page.locator('#composer')).toHaveValue('Original draft')
    await expect(linked(page).locator('.bot-button')).toHaveCount(1)
    const chat = page.getByRole('dialog', { name: 'Maple · Main chat' })
    const composer = chat.getByRole('textbox')
    const open = () => linked(page).getByRole('button', { name: /Maple/ }).click()
    await open()
    await expect(composer).toBeFocused()
    studio.methods['chat.send'] = ({ sessionKey, idempotencyKey }) => {
      studio.event('chat', {
        sessionKey,
        runId: idempotencyKey,
        seq: 1,
        state: 'final',
        message: { role: 'assistant', content: 'Quick reply' },
      })
      return { runId: idempotencyKey, status: 'started' }
    }
    await composer.fill('One copy')
    await composer.press('Enter')
    await expect(chat.getByText('Quick reply', { exact: true })).toHaveCount(1)
    await expect(chat.getByText('One copy', { exact: true })).toHaveCount(1)
    await composer.fill('Keep after reload')
    await page.reload()
    await open()
    await expect(composer).toHaveValue('Keep after reload')
    await page.keyboard.press('Escape')
    await expect(page.locator('#composer')).toHaveValue('Original draft')
    expect(studio.calls.filter((c) => c.method === 'chat.send')).toHaveLength(1)
    expect(server.calls.some((c) => c.method === 'prompt.submit')).toBe(false)
    expect(app.windows()).toHaveLength(1)
    // The words also outlast a quit. The chat opened while the Bots are still loading stays open once they arrive.
    const answer = server.answer.bind(server)
    let arrive = () => {}
    const loaded = new Promise<void>((done) => (arrive = done))
    server.answer = (profile, method, params) => method === 'profiles.list'
      ? loaded.then(() => answer(profile, method, params)) : answer(profile, method, params)
    const { page: next } = await hq.relaunch()
    await linked(next).getByRole('button', { name: /Maple/ }).click()
    await expect(next.getByRole('dialog', { name: 'Maple · Main chat' })).toBeVisible()
    arrive()
    await expect(next.locator('.shell')).toContainText('Connected')
    await next.waitForTimeout(500)
    await expect(next.getByRole('dialog', { name: 'Maple · Main chat' }).getByRole('textbox')).toHaveValue(
      'Keep after reload',
    )
  } finally {
    studio.close()
  }
})

test('unconfirmed delivery stays with the correct linked Bot after reconnect and never auto-retries', async ({
  hq,
}) => {
  const { page } = hq
  const studio = await gateway(false)
  try {
    const remote = await openStudio(hq, studio)
    await remote.evaluate(() => window.hq.call('gatewayUse', { id: '' }))
    await search(page, title)
    const all = picker(page).getByRole('switch', { name: /All Bots/ })
    await all.click()
    await expect(all).toBeChecked()
    await button(page, 'Done').click()
    await linked(page).getByRole('button', { name: /Maple/ }).click()
    const chat = page.getByRole('dialog', { name: 'Maple · Main chat' })
    const composer = chat.getByRole('textbox')
    await expect(composer).toBeFocused()
    studio.methods['chat.send'] = () => ({ status: 'started' })
    await composer.fill('Check before retry')
    await composer.press('Enter')
    await expect(chat.getByRole('alert')).toContainText('unconfirmed')
    await button(page, 'Reconnect').click()
    await expect(composer).toBeEnabled()
    await expect(composer).toHaveValue('Check before retry')
    await expect(chat.getByRole('alert')).toContainText('unconfirmed')
    await page.keyboard.press('Escape')
    await linked(page).getByRole('button', { name: /Nova/ }).click()
    const nova = page.getByRole('dialog', { name: 'Nova · Main chat' })
    await expect(nova.getByRole('textbox')).toBeFocused()
    await expect(nova.getByRole('textbox')).toHaveValue('')
    await expect(nova.getByRole('alert')).toHaveCount(0)
    expect(studio.calls.filter((c) => c.method === 'chat.send')).toHaveLength(1)
  } finally {
    studio.close()
  }
})

test('a slow closed gateway does not block a different Bot or lose edits during a refused send', async ({
  hq,
}) => {
  const { app, page } = hq
  const slow = await gateway(false)
  const fast = await gateway(false)
  let releaseRoster!: () => void
  let refuse!: () => void
  const roster = new Promise<void>((resolve) => {
    releaseRoster = resolve
  })
  const receipt = new Promise<void>((resolve) => {
    refuse = resolve
  })
  try {
    await jasper(page)
    for (const [address, name] of [
      [slow.address, 'Archive'],
      [fast.address, 'Studio'],
    ]) {
      await page.evaluate(
        ({ address, name }) =>
          window.hq.call('openClawAdd', {
            address,
            name,
            method: 'token',
            secret: 'fictional-token',
            stayInPicker: true,
          }),
        { address, name },
      )
    }
    const list = slow.methods['agents.list']
    slow.methods['agents.list'] = async (params) => {
      await roster
      return list(params)
    }
    await search(page, title)
    const dialog = picker(page)
    const maple = dialog.getByRole('switch', { name: /Maple.*Studio/ })
    await expect(maple).toBeEnabled()
    await expect(dialog).toContainText('Checking gateways')
    await maple.focus()
    // Run the same focused switch faster than the secure-storage replies.
    await maple.evaluate(async (element: HTMLButtonElement) => {
      for (let i = 0; i < 21; i++) {
        element.click()
        await Promise.resolve()
      }
    })
    await expect(maple).toBeChecked()
    await expect(maple).toBeFocused()
    releaseRoster()
    await expect(dialog.getByRole('switch', { name: /Maple.*Archive/ })).not.toBeChecked()
    await expect(maple).toBeChecked()
    await button(page, 'Done').click()
    await expect(dialog).toHaveCount(0)
    await page.reload()
    await expect(linked(page).locator('.bot-button')).toHaveCount(1)
    await linked(page)
      .getByRole('button', { name: /Maple.*Studio/ })
      .click()
    const chat = page.getByRole('dialog', { name: 'Maple · Main chat' })
    const composer = chat.getByRole('textbox')
    await expect(composer).toBeFocused()
    fast.methods['chat.send'] = async () => {
      await receipt
      return { status: 'error' }
    }
    await composer.fill('First message')
    await composer.press('Enter')
    await expect.poll(() => fast.calls.filter((c) => c.method === 'chat.send').length).toBe(1)
    await expect(chat.getByText('First message', { exact: true })).toHaveCount(1)
    await composer.fill('New draft')
    await composer.press('Enter')
    await page.keyboard.press('Escape')
    await expect(chat).toBeVisible()
    await expect(composer).toHaveValue('New draft')
    refuse()
    await expect(chat.getByRole('alert')).toContainText('accept this message')
    await expect(chat.getByText('First message', { exact: true })).toHaveCount(0)
    await expect(composer).toHaveValue('First message\nNew draft')
    expect(fast.calls.filter((c) => c.method === 'chat.send')).toHaveLength(1)
    expect(slow.calls.some((c) => c.method === 'chat.send')).toBe(false)
    expect(app.windows()).toHaveLength(1)
  } finally {
    releaseRoster()
    refuse()
    slow.close()
    fast.close()
  }
})

test('the last of 500 Bots recovers both texts if the window reloads before a receipt', async ({ hq }) => {
  const { page } = hq
  const studio = await gateway(false)
  let release!: () => void
  const receipt = new Promise<void>((resolve) => {
    release = resolve
  })
  try {
    await jasper(page)
    studio.methods['agents.list'] = () => ({
      defaultId: 'main',
      mainKey: 'main',
      agents: Array.from({ length: 500 }, (_, i) => ({ id: i ? 'bot-' + i : 'main', name: 'Desk ' + i })),
    })
    await page.evaluate(
      (address) =>
        window.hq.call('openClawAdd', {
          address,
          name: 'Studio',
          method: 'token',
          secret: 'fictional-token',
          stayInPicker: true,
        }),
      studio.address,
    )
    await search(page, title)
    const dialog = picker(page)
    await expect(dialog.getByRole('switch')).toHaveCount(501)
    await dialog.getByRole('searchbox').fill('Studio Desk 499')
    await expect(dialog.getByRole('switch')).toHaveCount(2)
    await dialog.getByRole('switch', { name: /Desk 499/ }).press('Space')
    await page.keyboard.press('Escape')
    const open = () =>
      linked(page)
        .getByRole('button', { name: /Desk 499/ })
        .click()
    await open()
    const chat = page.getByRole('dialog', { name: 'Desk 499 · Main chat' })
    const composer = chat.getByRole('textbox')
    await expect(composer).toBeFocused()
    studio.methods['chat.send'] = async ({ idempotencyKey }) => {
      await receipt
      return { runId: idempotencyKey, status: 'started' }
    }
    await composer.fill('Verify delivery')
    await composer.press('Enter')
    const submits = () => studio.calls.filter((c) => c.method === 'chat.send')
    await expect.poll(submits).toHaveLength(1)
    await composer.fill('Next draft')
    await page.reload()
    await open()
    await expect(composer).toHaveValue('Verify delivery\nNext draft')
    await expect(chat.getByRole('alert')).toContainText('unconfirmed')
    release()
    await expect(composer).toBeEnabled()
    expect(submits()).toMatchObject([{ params: { agentId: 'bot-499', message: 'Verify delivery' } }])
  } finally {
    release()
    studio.close()
  }
})

test('a linked OpenClaw Bot opens and creates chats, sends and saves files, and shows read-only approvals', async ({
  hq,
}, info) => {
  test.setTimeout(90000)
  const { page, app, dir } = hq
  const studio = await gateway(false)
  try {
    const remote = await openStudio(hq, studio)
    await remote.locator('#composer').fill('Source draft')
    await remote.evaluate(() => window.hq.call('gatewayUse', { id: '' }))
    await page.locator('#composer').fill('Host draft')
    await search(page, title)
    const toggle = picker(page).getByRole('switch', { name: /Nova/ })
    await toggle.click()
    await expect(toggle).toBeChecked()
    await button(page, 'Done').click()
    const file = join(dir, 'proofs.txt')
    const output = join(dir, 'copy.txt')
    await writeFile(file, 'Two blue proofs')
    await app.evaluate(
      ({ dialog }, { file, output }) => {
        dialog.showOpenDialog = async () => ({ filePaths: [file], canceled: false })
        dialog.showSaveDialog = async () => ({ filePath: output, canceled: false })
      },
      { file, output },
    )
    await linked(page).getByRole('button', { name: /Nova/ }).click()
    const chat = page.getByRole('dialog', { name: /Nova ·/ })
    const composer = chat.getByRole('textbox')
    await expect(composer).toBeFocused()
    await composer.fill('Main draft')
    await chat.getByRole('button', { name: 'Chats', exact: true }).click()
    await chat.getByRole('button', { name: 'Studio notes', exact: true }).click()
    await expect(chat).toContainText('The press arrives on Friday.')
    await expect(composer).toHaveValue('')
    await chat.getByRole('button', { name: 'Attach files', exact: true }).click()
    await chat.getByRole('button', { name: 'Chats', exact: true }).click()
    await chat.getByRole('button', { name: 'Main chat', exact: true }).click()
    await expect(composer).toHaveValue('Main draft')
    await expect(chat).not.toContainText('proofs.txt')
    await chat.getByRole('button', { name: 'Chats', exact: true }).click()
    await chat.getByRole('button', { name: 'Studio notes', exact: true }).click()
    await chat.getByRole('button', { name: 'Remove proofs.txt', exact: true }).click()
    await expect(chat.getByRole('button', { name: 'Send message', exact: true })).toBeDisabled()
    await chat.getByRole('button', { name: 'Attach files', exact: true }).click()
    await chat.getByRole('button', { name: 'Send message', exact: true }).click()
    const sends = () => studio.calls.filter((c) => c.method === 'chat.send').map((c) => c.params)
    const sessionKey = 'agent:main:studio'
    await expect
      .poll(() => sends()[0])
      .toMatchObject({
        sessionKey,
        message: '',
        agentId: 'main',
        attachments: [{ fileName: 'proofs.txt', content: Buffer.from('Two blue proofs').toString('base64') }],
      })
    await chat.getByRole('button', { name: 'Save proofs.txt', exact: true }).click()
    await expect.poll(() => readFile(output, 'utf8').catch(() => '')).toBe('Two blue proofs')
    const decisions = () => studio.calls.filter((c) => c.method === 'approval.resolve').map((c) => c.params)
    for (const i of [0, 1]) {
      const id = 'approval-' + i
      studio.event('exec.approval.requested', {
        sessionKey,
        id,
        expiresAtMs: Date.now() + 60000,
        request: {
          agentId: 'main',
          command: 'echo proof ' + i,
          allowedDecisions: ['deny', 'allow-once', 'allow-always'],
        },
      })
      const review = chat.getByRole('region', { name: 'Review approval' })
      await expect(review).toContainText('echo proof ' + i)
      await expect(review).not.toContainText(/always/i)
      if (i === 0) {
        await checkDialog(page)
        await chat.screenshot({ path: info.outputPath('linked-approval.png'), scale: 'css' })
      }
      await expect(chat.getByRole('status')).toContainText('Respond in OpenClaw.')
      await expect(review.getByRole('button')).toHaveCount(0)
      expect(decisions()).toHaveLength(0)
      studio.event('exec.approval.resolved', { id, sessionKey })
      await expect(review).toHaveCount(0)
    }
    studio.event('chat', {
      sessionKey,
      runId: sends()[0].idempotencyKey,
      seq: 1,
      state: 'final',
      message: { role: 'assistant', content: 'Proofs saved' },
    })
    await expect(chat).toContainText('Proofs saved')
    await composer.fill('Studio draft')
    await chat.getByRole('button', { name: 'Chats', exact: true }).click()
    await chat.getByRole('button', { name: 'Main chat', exact: true }).click()
    await expect(composer).toHaveValue('Main draft')
    await chat.getByRole('button', { name: 'Chats', exact: true }).click()
    await chat.getByRole('button', { name: 'Studio notes', exact: true }).click()
    await expect(composer).toHaveValue('Studio draft')
    await chat.getByRole('button', { name: 'Chats', exact: true }).click()
    await chat.getByRole('button', { name: 'New chat', exact: true }).click()
    await expect(composer).toHaveValue('')
    await composer.fill('New project')
    await composer.press('Enter')
    await expect.poll(() => sends()[1]?.sessionKey).toMatch(/^agent:main:hq-/)
    await expect.poll(() => sends().length).toBe(2)
    await expect(chat).toContainText('Working')
    await page.keyboard.press('Escape')
    await expect(page.locator('#composer')).toHaveValue('Host draft')
    await expect(remote.locator('#composer')).toHaveValue('Source draft')
    expect(decisions()).toHaveLength(0)
  } finally {
    studio.close()
  }
})
