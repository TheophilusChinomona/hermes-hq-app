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
  const calls = services(server, (q) => {
    if (q.path === '/api/audio/voice-live/status')
      return {
        ok: true,
        engines: {
          'gpt-live': {
            available: true, auth: config.voice.gpt_live.auth, voice: 'cedar',
            credentials: { subscription: false, api_key: true, nous: true },
          },
          'gemini-live': { available: false, reason: 'Add a Gemini API key.', credentials: { subscription: false, api_key: false } },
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
  await page.getByLabel('Voice chat engine').selectOption('gemini-live')
  await expect(page.getByText('Add a Gemini API key.')).toBeVisible()
  await expect(page.getByLabel('Gemini Live voice')).toHaveValue('Kore')
  await expect(payment).toHaveCount(0)
  expect(calls.filter((q) => q.method === 'PUT').every((q) => q.profile === 'jasper')).toBe(true)
})
