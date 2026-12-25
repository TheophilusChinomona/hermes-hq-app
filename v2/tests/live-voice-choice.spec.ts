import type { Page } from '@playwright/test'
import { test, expect, jasper, type Session } from './support/fixture'
import { services } from './support/services'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

// Every Bot keeps its own configuration, like the gateway does.
async function gateway({ page, server }: Session, own: Record<string, string>) {
  await jasper(page)
  const voices: Record<string, string | undefined> = { ...own }
  const refused = new Set<string>()
  const saves: { profile: string; voice?: string }[] = []
  services(server, ({ profile, path, method, body }) => {
    if (path !== '/api/config') return 404
    if (method === 'PUT') {
      const voice = (body.config as { voice?: { gpt_live?: { voice?: string } } }).voice?.gpt_live?.voice
      saves.push({ profile, voice })
      if (refused.has(profile)) return 503
      voices[profile] = voice
      return { ok: true }
    }
    return voices[profile] ? { voice: { gpt_live: { voice: voices[profile] } } } : {}
  })
  // No sound leaves this Mac during a test.
  await page.evaluate(() => {
    const played: string[] = ((globalThis as unknown as { played: string[] }).played = [])
    HTMLMediaElement.prototype.play = async function () {
      played.push(this.src)
    }
  })
  return {
    voices,
    refused,
    saves,
    played: () => page.evaluate(() => (globalThis as unknown as { played: string[] }).played),
  }
}
async function voiceSettings(page: Page) {
  await button(page, 'Settings').click()
  const panel = page.getByRole('dialog', { name: 'Settings', exact: true })
  await panel.getByRole('button', { name: 'Voice & microphone', exact: true }).click()
  await panel.getByLabel('Default voice engine', { exact: true }).selectOption('gpt-live')
  return panel
}

test('one voice for all Bots asks before it replaces voices of their own, and names a Bot it could not save', async ({
  hq,
}, info) => {
  const { page, resize } = hq
  const { voices, refused, saves, played } = await gateway(hq, { jasper: 'stone', atlas: 'vesper' })
  const settings = await voiceSettings(page)
  const row = settings.getByRole('button', { name: /^GPT-Live Voice, / })
  await expect(row).toHaveAccessibleName('GPT-Live Voice, Cedar')
  await row.click()
  const list = page.getByRole('dialog', { name: 'GPT-Live Voice', exact: true })
  const question = page.getByRole('dialog', { name: 'Change Every Bot’s Voice?' })
  await expect(list.getByRole('radio', { name: /^Cedar/ })).toBeChecked()

  await list.getByRole('radio', { name: /^Willow/ }).check()
  await expect(question).toContainText('Jasper (Stone)')
  await expect(question).toContainText('Atlas (Vesper)')
  await expect(question).toContainText('have voices of their own.')
  expect((await played()).at(-1)).toContain('voice-gpt-live-willow')
  await resize(520, 500)
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    for (const name of ['Change All Bots', 'Keep Their Own Voices', 'Cancel'])
      await expect(question.getByRole('button', { name })).toBeInViewport({ ratio: 1 })
    await page.screenshot({ path: info.outputPath('question-' + colorScheme + '.png') })
  }
  await question.getByRole('button', { name: 'Cancel' }).click()
  await expect(list.getByRole('radio', { name: /^Cedar/ })).toBeChecked()
  expect(saves).toEqual([])

  await list.getByRole('radio', { name: /^Willow/ }).check()
  await question.getByRole('button', { name: 'Keep Their Own Voices' }).click()
  await expect.poll(() => voices.scout).toBe('willow')
  await expect(question).toHaveCount(0)
  expect(voices).toMatchObject({ jasper: 'stone', atlas: 'vesper' })
  expect(saves.map((s) => s.profile)).not.toContain('jasper')

  refused.add('scout')
  await list.getByRole('radio', { name: /^Beacon/ }).check()
  await question.getByRole('button', { name: 'Change All Bots' }).click()
  await expect(list.getByRole('alert')).toContainText('Couldn’t save it for Scout.')
  expect(voices).toMatchObject({ jasper: 'beacon', atlas: 'beacon', scout: 'willow' })
  await page.screenshot({ path: info.outputPath('voices-dark.png') })
})

test('one Bot has its own live voice from Bot Info and the voice button, and a voice written by hand stays listed', async ({
  hq,
}, info) => {
  const { page } = hq
  const { voices, refused, saves } = await gateway(hq, { jasper: 'studio-custom' })
  await voiceSettings(page)
  await page.keyboard.press('Escape')

  await button(page, 'Start voice chat').click({ button: 'right' })
  await page.getByRole('menuitem', { name: /^Voice\b(?! engine| settings)/ }).click()
  await expect(page.getByRole('menuitemradio', { name: /Custom voice/ })).toBeChecked()
  await page.screenshot({ path: info.outputPath('menu.png') })
  await page.getByRole('menuitemradio', { name: /^Willow/ }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Jasper will speak as Willow' })).toBeVisible()
  expect(saves).toEqual([{ profile: 'jasper', voice: 'willow' }])

  voices.jasper = 'studio-custom'
  await page.locator('.bot-button[data-profile="jasper"]').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Bot Info', exact: true }).click()
  await page.getByRole('tab', { name: 'Profile & connections' }).click()
  await page
    .getByRole('button', { name: /^GPT-Live voice, / })
    .last()
    .click()
  const list = page.getByRole('dialog', { name: 'Voice for Jasper' })
  await expect(list).toContainText('Custom voice')
  await expect(list.getByRole('radio', { checked: true })).toHaveCount(0)
  await list.getByRole('radio', { name: /^Beacon/ }).check()
  await expect.poll(() => voices.jasper).toBe('beacon')
  await expect(list).not.toContainText('Custom voice')
  refused.add('jasper')
  await list.getByRole('radio', { name: /^Cedar/ }).check()
  await expect(list.getByRole('alert')).toContainText('Couldn’t change the voice')
  await expect(list.getByRole('radio', { name: /^Beacon/ })).toBeChecked()
  await page.screenshot({ path: info.outputPath('bot-voice.png') })
  expect(new Set(saves.map((s) => s.profile))).toEqual(new Set(['jasper']))
})

test('the voice button menu switches Read Replies Aloud, dictates, explains voice and lists only engines that can start', async ({
  hq,
}, info) => {
  const { page, server } = hq
  await jasper(page)
  services(server, ({ path }) =>
    path === '/api/audio/voice-live/status'
      ? {
          ok: true,
          mode: 'chained',
          engines: {
            'gpt-live': { available: true },
            'grok-live': { available: false, reason: 'no xAI login' },
          },
        }
      : path === '/api/config'
        ? { stt: { enabled: false } }
        : 404,
  )
  const talk = button(page, 'Start voice chat')
  await talk.click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: /^Dictate with Hermes/ })).toBeDisabled()
  await expect(page.getByRole('menuitem', { name: /^Dictate with Hermes/ })).toContainText(
    'Speech to Text is off',
  )
  await page.getByRole('menuitem', { name: /^Voice engine/ }).click()
  await expect(page.getByRole('menuitemradio')).toHaveText(['Standard', 'GPT-Live'])
  await page.keyboard.press('Escape')
  await talk.click({ button: 'right' })
  await page.getByRole('menuitemcheckbox', { name: 'Read Replies Aloud' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Read Replies Aloud is on' })).toBeVisible()
  await talk.click({ button: 'right' })
  await expect(page.getByRole('menuitemcheckbox', { name: 'Read Replies Aloud' })).toBeChecked()
  await page.screenshot({ path: info.outputPath('voice-options.png') })
  await page.getByRole('menuitem', { name: 'How Voice Works', exact: true }).click()
  const help = page.getByRole('dialog', { name: 'How Voice Works' })
  await expect(help).toContainText('Pause when you’re done, and Jasper answers out loud.')
  await page.screenshot({ path: info.outputPath('voice-help.png') })
  await help.getByRole('button', { name: 'Done' }).click()

  await button(page, 'Settings').click()
  const panel = page.getByRole('dialog', { name: 'Settings', exact: true })
  await panel.getByRole('button', { name: 'Voice & microphone', exact: true }).click()
  const engine = panel.getByLabel('Default voice engine', { exact: true })
  await expect(engine.locator('option[value="gpt-live"]')).toBeEnabled()
  await expect(engine.locator('option[value="grok-live"]')).toBeDisabled()
  await expect(engine.locator('option[value="grok-live"]')).toHaveText(
    'Grok Live · Not available: no xAI login',
  )
  await expect(engine.locator('option[value="elevenlabs-live"]')).toHaveText(
    'ElevenLabs Live · Not available on this gateway.',
  )
  await panel.getByText('Your speech to text, the bot’s reply, then text to speech.').scrollIntoViewIfNeeded()
  await page.screenshot({ path: info.outputPath('engine-setting.png') })
})
