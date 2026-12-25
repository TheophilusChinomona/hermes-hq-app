import { test, expect, jasper } from './support/fixture'
import { services } from './support/services'

test('voice settings show what pays for a live call and which speech service each bot uses', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  const config: { stt: { provider?: string | null }; voice: { gpt_live: { auth: string } } } = {
    stt: {},
    voice: { gpt_live: { auth: 'auto' } },
  }
  let geminiKey = false
  const calls = services(server, (q) => {
    if (q.path === '/api/audio/voice-live/status')
      return {
        ok: true,
        engines: {
          'gpt-live': {
            available: true, auth: config.voice.gpt_live.auth, voice: 'cedar',
            credentials: { subscription: false, api_key: true, nous: true },
          },
          'gemini-live': geminiKey
            ? { available: true, credentials: { subscription: false, api_key: true } }
            : { available: false, reason: 'Add a Gemini API key.', credentials: { subscription: false, api_key: false } },
        },
      }
    if (q.path === '/api/tools/toolsets/stt/config')
      return {
        name: 'stt',
        stt_auto_provider: config.stt.provider ? null : 'local',
        providers: [
          { name: 'Local Whisper', stt_provider: 'local', status: 'ready' },
          { name: 'Groq', stt_provider: 'groq', status: 'needs_keys', env_vars: [{ key: 'GROQ_API_KEY', is_set: false }] },
        ],
      }
    if (q.path === '/api/tools/toolsets/stt/provider' && q.method === 'PUT') {
      config.stt.provider = 'groq'
      return { ok: true, name: 'stt' }
    }
    if (q.path === '/api/config' && q.method === 'PUT') {
      const { voice } = q.body.config as { voice: { gpt_live: { auth: string } } }
      config.voice.gpt_live.auth = voice.gpt_live.auth
      return { ok: true }
    }
    if (q.path === '/api/config') return config
    return 404
  })
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
  await click('Settings')
  await click('Voice & microphone')
  const service = page.getByLabel('Speech to text service')
  await expect(service).toHaveValue('')
  await expect(page.getByText('Uses Local Whisper now.')).toBeVisible()
  await service.selectOption('groq')
  await expect(service).toHaveValue('groq')
  await expect(page.getByText('Add its key in Vault & keys')).toBeVisible()
  await page.getByLabel('Voice chat engine').selectOption('gpt-live')
  const payment = page.getByLabel('Pay for live calls with')
  await expect(page.getByText('Next call uses: OpenAI API key.')).toBeVisible()
  await payment.selectOption('nous')
  await expect(page.getByText('Next call uses: Nous credits. It does not switch to another source.')).toBeVisible()
  // An engine this gateway cannot start says why and cannot be chosen until that is fixed.
  const gemini = page.getByLabel('Voice chat engine').locator('option[value="gemini-live"]')
  await expect(gemini).toHaveText('Gemini Live · Not available: Add a Gemini API key.')
  await expect(gemini).toBeDisabled()
  geminiKey = true
  await page.keyboard.press('Escape')
  await click('Settings')
  await click('Voice & microphone')
  await page.getByLabel('Voice chat engine').selectOption('gemini-live')
  await expect(
    page.getByRole('dialog', { name: 'Settings', exact: true }).getByRole('button', { name: 'Gemini Live voice, Kore', exact: true }),
  ).toBeVisible()
  await expect(payment).toHaveCount(0)
  expect(calls.filter((q) => q.method === 'PUT').every((q) => q.profile === 'jasper')).toBe(true)
})
