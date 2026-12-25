import assert from 'node:assert/strict'
import test from 'node:test'
import type { EnvironmentField } from '../src/shared/agent'
import {
  builtInProviders,
  endpointHostAllowed,
  presetAdded,
  presetKey,
  providerPresets,
  unencryptedEndpoint,
} from '../src/shared/providerPresets'

const field = (key: string, change: Partial<EnvironmentField> = {}): EnvironmentField => ({
  key,
  label: '',
  category: 'provider',
  description: '',
  present: false,
  managed: false,
  password: true,
  channel: false,
  advanced: false,
  ...change,
})
const preset = (id: string) => providerPresets.find((p) => p.id === id)!

test('a preset opens Hermes’s own key when the gateway has one, and fills in an endpoint otherwise', () => {
  const fields = [
    field('OPENROUTER_API_KEY', { present: true }),
    field('FIREWORKS_API_KEY', { category: 'tool' }),
  ]
  assert.equal(presetKey(preset('openrouter'), fields)?.key, 'OPENROUTER_API_KEY')
  assert.equal(presetKey(preset('fireworks'), fields), undefined)
  assert.equal(presetKey(preset('groq'), fields), undefined)
  assert(presetAdded(preset('openrouter'), fields, []))
  assert(!presetAdded(preset('groq'), fields, [{ url: '' }]))
  assert(presetAdded(preset('groq'), fields, [{ url: 'https://api.groq.com/openai/v1' }]))
  // Ollama and LM Studio run on the same computer. The port tells them apart.
  const local = [{ url: 'http://127.0.0.1:11434/v1' }]
  assert(presetAdded(preset('ollama'), [], local) && !presetAdded(preset('lmstudio'), [], local))
})

test('built-in providers are listed once with the key to paste', () => {
  const rows = builtInProviders([
    field('ZAI_API_KEY'),
    field('GLM_API_KEY'),
    field('GLM_BASE_URL'),
    field('KIMI_CN_API_KEY'),
    field('KIMI_API_KEY'),
    field('ANTHROPIC_TOKEN'),
    field('ANTHROPIC_API_KEY', { present: true }),
    field('NOUS_TOKEN', { primary: true }),
    field('NOUS_API_KEY'),
    field('OPENROUTER_API_KEY'),
    field('OPENROUTER_BASE_URL'),
    field('AWS_PROFILE', { password: false }),
    field('STUDIO_API_KEY', { label: 'Studio models' }),
    field('PORCUPINE_KEY'),
    field('SEARCH_KEY', { category: 'tool' }),
  ])
  assert.deepEqual(
    rows.map((row) => [row.name, row.key.key]),
    [
      ['Nous Portal', 'NOUS_TOKEN'],
      ['Anthropic', 'ANTHROPIC_API_KEY'],
      ['GLM / Z.AI', 'GLM_API_KEY'],
      ['Kimi / Moonshot', 'KIMI_API_KEY'],
      ['Kimi (China)', 'KIMI_CN_API_KEY'],
      ['Studio models', 'STUDIO_API_KEY'],
    ],
  )
  assert.equal(rows[1].detail, 'Claude API access (Sonnet, Opus, Haiku)')
})

test('only an http address away from the gateway computer is called unencrypted', () => {
  for (const url of [
    'https://studio.example',
    'http://127.0.0.1:1234/v1',
    'http://localhost:1234',
    'http://[::1]:1234',
    'nonsense',
    '',
  ])
    assert(!unencryptedEndpoint(url), url)
  assert(unencryptedEndpoint(' http://192.168.1.20:1234/v1 ') && unencryptedEndpoint('http://workshop.lan'))
  assert(
    endpointHostAllowed(new URL('http://workshop.lan')) &&
      endpointHostAllowed(new URL('http://homeserver:8080')),
  )
  assert(
    !endpointHostAllowed(new URL('http://studio.example')) &&
      !endpointHostAllowed(new URL('http://203.0.113.9')) &&
      !endpointHostAllowed(new URL('ftp://homeserver')),
  )
  assert(unencryptedEndpoint('http://homeserver:8080'))
})
