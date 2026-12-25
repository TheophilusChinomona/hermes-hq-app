import assert from 'node:assert/strict'
import test from 'node:test'
import { configFields, configPatch, gatewayConfig, staleConfig } from '../electron/gatewayConfig'
import { handBackBrowser } from '../src/browserHandback'
import type { HttpRequest } from '../electron/gatewayHttp'
import { parseSetting } from '../src/shared/agent'
import { activeSpeechSetting, elevenLabsVoices, speechChooser } from '../src/shared/speechSettings'
import type { AgentConfig, AgentField, SettingValue } from '../src/shared/agent'
import { record } from '../src/shared/identity'
import { allowsRead } from '../src/shared/readOnly'
import {
  choiceValue,
  heldBy,
  linkedDraft,
  optionLabel,
  personalities,
  releasedAddress,
} from '../src/shared/settingChoices'

const schema = () => ({
  fields: {
    model: { type: 'string' },
    model_context_length: { type: 'number' },
    'approvals.mode': { type: 'select', options: ['manual', 'smart', 'off'] },
    'approvals.timeout': { type: 'number' },
    command_allowlist: { type: 'list' },
    'agent.service_tier': { type: 'string' },
    'display.personality': { type: 'string' },
    timezone: { type: 'string' },
    'security.redact_secrets': { type: 'boolean' },
    'browser.use_real_profile': { type: 'boolean' },
    'browser.cdp_url': { type: 'string' },
    'memory.memory_char_limit': { type: 'number' },
    'memory.provider': { type: 'select', options: ['', 'example'] },
    'voice.api_key': { type: 'string' },
    'voice.max_recording_seconds': { type: 'number' },
    'stt.provider': { type: 'select', options: ['local', 'openai', 'deepinfra'] },
    'stt.openai.model': { type: 'select', options: ['whisper-1'] },
    'stt.local.language': { type: 'string' },
    'studio.hook': { type: 'string' },
    'studio.shape': { type: 'object' },
  },
})
const source = () => ({
  model: 'draft',
  model_context_length: 128000,
  approvals: { mode: false, timeout: 60 },
  command_allowlist: ['git status'],
  agent: { service_tier: 'normal', personalities: { Harbor: 'calm' } },
  display: { personality: '' },
  timezone: '',
  security: { redact_secrets: true },
  browser: { use_real_profile: false, cdp_url: 'http://127.0.0.1:9222' },
  memory: { memory_char_limit: 2200, provider: '' },
  sessions: { auto_archive: false },
  voice: { api_key: 'private-voice', max_recording_seconds: 120 },
  stt: {
    provider: 'openai',
    openai: { model: 'studio-transcribe' },
    local: { language: '' },
    custom: { kept: 1 },
  },
  studio: { hook: 'https://ivy:private-pass@example.com/', shape: { a: 1 } },
  future: { kept: true },
})
const field = (rows: AgentField[], key: string) => rows.find((row) => row.key === key)!
const merge = (to: Record<string, unknown>, from: Record<string, unknown>) => {
  for (const [k, v] of Object.entries(from))
    if (v && typeof v === 'object' && !Array.isArray(v))
      merge((to[k] ??= {}) as Record<string, unknown>, record(v))
    else to[k] = v
}
function gateway(saved: Record<string, unknown> = source()) {
  const calls: HttpRequest[] = []
  const state = { owner: 'one', busy: false, drop: false, fail: '' }
  const ops = gatewayConfig(
    async (request) => {
      calls.push(request)
      if (request.path === state.fail) throw Error('offline')
      if (request.method === 'PUT') {
        if (!state.drop) merge(saved, record(record(request.body).config))
        return { ok: true }
      }
      if (request.path === '/api/config') return structuredClone(saved)
      if (request.path === '/api/config/schema') return schema()
      if (request.path === '/api/config/issues')
        return { issues: [{ message: 'Check the time zone', severity: 'warning' }] }
      return {}
    },
    () => state.owner,
    () => state.busy,
  )
  return {
    ops,
    calls,
    state,
    saved,
    puts: () => calls.filter((c) => c.method === 'PUT').map((c) => record(c.body).config),
  }
}

test('a linked gateway record becomes editable fields without its secrets', () => {
  const rows = configFields(source(), schema())
  assert.equal(field(rows, 'approvals.mode').value, 'off')
  assert.deepEqual(field(rows, 'agent.service_tier').options, ['normal', 'fast'])
  assert(field(rows, 'display.personality').options!.includes('harbor'))
  assert(field(rows, 'timezone').options!.includes('Europe/Paris'))
  assert.equal(field(rows, 'sessions.auto_archive_days').value, 30)
  assert.equal(field(rows, 'agent.reasoning_effort').kind, 'select')
  assert.equal(field(rows, 'voice.api_key').disabled, 'protected')
  assert.equal(field(rows, 'studio.hook').disabled, 'reference')
  // Older gateways report no defaults, so nothing is marked customized or offers a reset.
  assert(!field(rows, 'approvals.timeout').custom && !('original' in field(rows, 'approvals.timeout')))
  const known = field(configFields(source(), schema(), { approvals: { timeout: 30 } }), 'approvals.timeout')
  assert(known.custom && known.original === 30)
  assert.equal(field(rows, 'studio.shape').disabled, 'unknown')
  assert.equal(field(rows, 'model').disabled, 'special')
  assert(!JSON.stringify(rows).includes('private-'))
})

test('a save sends only what changed and follows the iPhone rules', () => {
  const rows = configFields(source(), schema())
  const patch = (changes: unknown) => configPatch(source(), rows, changes)
  assert.deepEqual(patch({ 'approvals.mode': 'smart' }), { approvals: { mode: 'smart' } })
  assert.deepEqual(patch({ model_context_length: 0 }), { model: { context_length: 0 } })
  assert.deepEqual(patch({ model_context_length: 256000 }), { model_context_length: 256000 })
  assert.deepEqual(patch({ 'sessions.auto_archive': true }), {
    sessions: { auto_archive: true, auto_archive_days: 30 },
  })
  for (const bad of [
    {},
    { 'approvals.mode': 'never' },
    { 'approvals.timeout': 'soon' },
    { model_context_length: 1000 },
    { 'memory.memory_char_limit': 0 },
    { 'sessions.auto_archive_days': 0 },
    { 'voice.api_key': 'x' },
    { model: 'x' },
    { '__proto__.x': 1 },
    { 'studio.missing': 1 },
    { command_allowlist: ['${KEY}'] },
    { timezone: 'Mars/Base' },
  ])
    assert.throws(() => patch(bad), JSON.stringify(bad))
})

test('automatic context never replaces a model Hermes keeps as a plain name', () => {
  const plain = { ...source(), model_context_length: 0 }
  assert.deepEqual(configPatch(plain, configFields(plain, schema()), { model_context_length: 0 }), {
    model_context_length: 0,
  })
})

test('time zones come from the gateway, and a gateway cannot name an unsafe path', () => {
  const rows = configFields(source(), {
    fields: {
      timezone: { type: 'select', options: ['Asia/Kolkata', 'Etc/UTC', 'UTC'] },
      'studio.__proto__.polluted': { type: 'string' },
      'constructor.prototype.polluted': { type: 'string' },
    },
  })
  assert.deepEqual(field(rows, 'timezone').options, ['', 'Asia/Kolkata', 'Etc/UTC', 'UTC'])
  assert(!rows.some((row) => row.key.includes('polluted')))
  assert(field(configFields(source(), schema()), 'timezone').options!.includes('UTC'))
})

test('saving checks the revision, keeps unknown keys and confirms the result', async () => {
  const g = gateway()
  const profile = 'jasper'
  const first = await g.ops.agentConfig({ profile })
  assert.equal(first.issues[0].message, 'Check the time zone')
  assert(g.calls.every((c) => c.includeDefaultProfile && c.profile === profile))
  const saved = await g.ops.agentUpdate({
    profile,
    revision: first.revision,
    changes: { 'agent.service_tier': 'fast', command_allowlist: [] },
  })
  assert.equal(field(saved.fields, 'agent.service_tier').value, 'fast')
  assert.deepEqual(g.puts(), [{ agent: { service_tier: 'fast' }, command_allowlist: [] }])
  assert.deepEqual(g.saved.future, { kept: true })
  await assert.rejects(
    g.ops.agentUpdate({ profile, revision: first.revision, changes: { 'approvals.timeout': 5 } }),
    { message: staleConfig },
  )
  assert.equal(g.puts().length, 1)
  g.state.drop = true
  await assert.rejects(
    g.ops.agentUpdate({ profile, revision: saved.revision, changes: { 'approvals.timeout': 5 } }),
    /different value/,
  )
})

test('saving stops for a changed connection, an open browser or an unreachable gateway', async () => {
  const g = gateway()
  const profile = 'jasper'
  const { revision } = await g.ops.agentConfig({ profile })
  g.state.busy = true
  await assert.rejects(
    g.ops.agentUpdate({ profile, revision, changes: { 'browser.use_real_profile': true } }),
    /browser/,
  )
  g.state.busy = false
  g.state.fail = '/api/config/issues'
  assert((await g.ops.agentConfig({ profile })).fields.length)
  g.state.owner = 'two'
  await assert.rejects(g.ops.agentUpdate({ profile, revision, changes: { 'approvals.timeout': 5 } }), {
    message: staleConfig,
  })
  g.state.owner = ''
  await assert.rejects(g.ops.agentConfig({ profile }), /connected Bot/)
  g.state.owner = 'one'
  g.state.fail = '/api/config'
  await assert.rejects(g.ops.agentConfig({ profile }), /offline/)
  assert.equal(g.puts().length, 0)
  assert(allowsRead('agentConfig', { profile }))
  assert(!allowsRead('agentUpdate', { profile, revision, changes: {} }))
})

test('speech to text settings are editable, open to new models and capped', () => {
  const rows = configFields(source(), schema())
  assert.equal(field(rows, 'stt.provider').kind, 'select')
  assert(field(rows, 'stt.provider').options!.includes('deepinfra'))
  // The gateway's own list is a suggestion: a model it does not name can still be typed.
  assert.equal(field(rows, 'stt.openai.model').kind, 'string')
  assert.equal(field(rows, 'stt.openai.model').value, 'studio-transcribe')
  const patch = (changes: unknown) => configPatch(source(), rows, changes)
  assert.deepEqual(
    patch({ 'stt.provider': 'local', 'stt.openai.model': 'next-model', 'stt.local.language': 'fr' }),
    { stt: { provider: 'local', openai: { model: 'next-model' }, local: { language: 'fr' } } },
  )
  assert.deepEqual(patch({ 'voice.max_recording_seconds': 600 }), { voice: { max_recording_seconds: 600 } })
  for (const bad of [0, 601, 2.5])
    assert.throws(() => patch({ 'voice.max_recording_seconds': bad }), /1 to 600|Invalid value/)
  const length = field(rows, 'voice.max_recording_seconds')
  assert.equal(parseSetting(length, '601').error, 'Type a whole number from 1 to 600.')
  assert.equal(parseSetting(length, '90').value, 90)
  assert(
    activeSpeechSetting('stt.openai.model', 'openai') && !activeSpeechSetting('stt.groq.model', 'openai'),
  )
  assert(activeSpeechSetting('stt.streaming', 'openai') && activeSpeechSetting('timezone', undefined))
  assert.equal(optionLabel('stt.provider', 'elevenlabs'), 'ElevenLabs')
})

test('text to speech settings follow the chosen provider and keep a voice HQ does not know', () => {
  const config = {
    ...source(),
    tts: {
      provider: 'elevenlabs',
      elevenlabs: { voice_id: 'voice-otto', model_id: 'eleven_v3' },
      openai: { voice: 'studio-voice' },
      xai: { speed: 1.1 },
    },
  }
  const rows = configFields(config, {
    fields: {
      'tts.provider': { type: 'select', options: ['edge', 'workshop'] },
      'tts.openai.voice': { type: 'select', options: ['alloy'] },
    },
  })
  assert(
    field(rows, 'tts.provider').options!.includes('workshop') &&
      field(rows, 'tts.provider').options!.includes('gemini'),
  )
  assert.equal(field(rows, 'tts.openai.voice').kind, 'string')
  assert.equal(field(rows, 'tts.elevenlabs.voice_id').value, 'voice-otto')
  assert.equal(field(rows, 'tts.xai.speed').kind, 'number')
  assert.deepEqual(
    configPatch(config, rows, {
      'tts.provider': 'xai',
      'tts.elevenlabs.voice_id': 'voice-ivy',
      'tts.xai.speed': 0.9,
    }),
    { tts: { provider: 'xai', elevenlabs: { voice_id: 'voice-ivy' }, xai: { speed: 0.9 } } },
  )
  const provider = (key: string) => ({ 'tts.provider': 'elevenlabs', 'stt.provider': 'openai' })[key]
  const shown = (key: string) => activeSpeechSetting(key, provider(speechChooser(key)))
  assert(
    shown('tts.elevenlabs.voice_id') &&
      !shown('tts.openai.voice') &&
      shown('stt.openai.model') &&
      !shown('stt.elevenlabs.model_id'),
  )
  assert.equal(optionLabel('tts.edge.voice', 'en-GB-SoniaNeural'), 'Sonia (UK)')
  assert.equal(optionLabel('tts.edge.voice', 'en-US-OtherNeural'), 'en-US-OtherNeural')
})

test('ElevenLabs voices come by name, and a gateway that cannot list them says so', () => {
  assert.deepEqual(
    elevenLabsVoices({
      voices: [
        { voice_id: 'a', label: 'Otto · warm' },
        { voice_id: 'b', name: 'Ivy' },
        { voice_id: 'c' },
        { voice_id: '' },
        { voice_id: 'a', label: 'Again' },
        'x',
      ],
    }),
    [
      { id: 'a', label: 'Otto · warm' },
      { id: 'b', label: 'Ivy' },
      { id: 'c', label: 'c' },
    ],
  )
  assert.deepEqual(elevenLabsVoices({ available: true, voices: [] }), [])
  assert.equal(elevenLabsVoices({ available: false, voices: [{ voice_id: 'a' }] }), undefined)
  assert.equal(elevenLabsVoices({}), undefined)
  assert(allowsRead('elevenLabsVoices', { profile: 'jasper' }))
})

test('advanced limits, tool access, terminal and output settings are editable on a linked gateway', () => {
  const config = {
    ...source(),
    toolsets: ['web'],
    terminal: { backend: 'local', timeout: 180, docker_image: 'studio:1' },
    tool_output: { max_bytes: 50000, max_lines: 2000, max_line_length: 2000 },
    checkpoints: { max_snapshots: 50 },
    agent: { max_turns: 90, api_max_retries: 3, service_tier: 'normal', tool_use_enforcement: true },
  }
  // An older gateway's schema leaves these out. The saved record still brings them.
  const rows = configFields(config, { fields: {} })
  for (const key of [
    'toolsets',
    'terminal.timeout',
    'terminal.docker_image',
    'tool_output.max_bytes',
    'tool_output.max_lines',
    'tool_output.max_line_length',
    'checkpoints.max_snapshots',
    'agent.max_turns',
    'agent.api_max_retries',
  ])
    assert(!field(rows, key).disabled && field(rows, key).value !== undefined, key)
  assert.deepEqual(field(rows, 'terminal.backend').options, [
    'local',
    'docker',
    'singularity',
    'modal',
    'daytona',
    'ssh',
  ])
  const tools = field(rows, 'agent.tool_use_enforcement')
  assert.deepEqual([tools.kind, tools.value, tools.options], ['select', true, ['auto', 'true', 'false']])
  const patch = (changes: unknown) => configPatch(config, rows, changes)
  const pick = (value: string) =>
    patch({ 'agent.tool_use_enforcement': choiceValue('agent.tool_use_enforcement', value) })
  assert.deepEqual(pick('false'), { agent: { tool_use_enforcement: false } })
  assert.deepEqual(pick('auto'), { agent: { tool_use_enforcement: 'auto' } })
  assert.throws(() => patch({ 'agent.tool_use_enforcement': 'true' }))
  assert.throws(() => pick('sometimes'))
  assert.equal(choiceValue('memory.provider', 'true'), 'true')
  assert.deepEqual(
    patch({
      'terminal.backend': 'docker',
      'agent.max_turns': 120,
      toolsets: ['web', 'files'],
      'tool_output.max_lines': 900,
    }),
    {
      terminal: { backend: 'docker' },
      agent: { max_turns: 120 },
      toolsets: ['web', 'files'],
      tool_output: { max_lines: 900 },
    },
  )
  assert.equal(optionLabel('agent.tool_use_enforcement', 'true'), 'Every model')
})

test('choices read the way they do on iPhone', () => {
  assert.equal(optionLabel('agent.service_tier', 'fast'), 'On')
  assert.equal(optionLabel('memory.provider', ''), 'Built-in only')
  assert.equal(optionLabel('timezone', 'America/New_York'), 'New York (America)')
  assert.equal(optionLabel('display.personality', 'noir'), 'Noir')
  assert.equal(
    personalities({ personalities: { None: '', Harbor: '' } })
      .filter((n) => n === 'harbor' || n === 'none')
      .join(),
    'harbor',
  )
  assert(heldBy('desktop.repo_scan_roots', () => false))
  assert(heldBy('checkpoints.max_snapshots', (key) => key !== 'checkpoints.enabled'))
  assert.equal(
    heldBy('desktop.repo_scan_roots', () => true),
    undefined,
  )
})

test('the real profile lets go of the managed browser address and takes it back', () => {
  const data = (real: boolean, url: string): AgentConfig => ({
    revision: '',
    issues: [],
    fields: [
      {
        key: 'browser.use_real_profile',
        kind: 'boolean',
        description: '',
        custom: false,
        value: real,
        original: false,
      },
      { key: 'browser.cdp_url', kind: 'string', description: '', custom: false, value: url, original: '' },
    ],
  })
  const managed = 'http://127.0.0.1:9222'
  const before = data(false, managed)
  const at =
    (config: AgentConfig) =>
    (key: string): SettingValue | undefined =>
      field(config.fields, key).value
  assert.equal(linkedDraft(before.fields[0], { value: true }, before, at(before))?.draft?.value, '')
  const own = data(false, 'http://192.0.2.4:9222')
  assert.equal(linkedDraft(own.fields[0], { value: true }, own, at(own)), undefined)
  const after = data(true, '')
  const released = releasedAddress(before, after)
  assert.equal(released, managed)
  assert.equal(
    linkedDraft(after.fields[0], { value: false }, after, at(after), released)?.draft?.value,
    managed,
  )
  assert.equal(releasedAddress(after, before, managed), undefined)
})

test('turning the real profile off gives Chrome back to the browser add-on, once', async () => {
  const data = (real: boolean, url = ''): AgentConfig => ({
    revision: url,
    issues: [],
    fields: [
      { key: 'browser.use_real_profile', kind: 'boolean', description: '', custom: false, value: real },
      { key: 'browser.cdp_url', kind: 'string', description: '', custom: false, value: url },
    ],
  })
  const calls: [string, unknown][] = []
  let choice: Record<string, unknown> = { reason: 'real_profile', takeover: true }
  const back = data(false, 'http://127.0.0.1:9222')
  const scope = globalThis as unknown as { window?: unknown }
  const old = scope.window
  scope.window = {
    hq: {
      call: async (op: string, payload: unknown) => {
        calls.push([op, payload])
        return op === 'agentConfig' ? back : { choice, review: 'r1' }
      },
    },
  }
  try {
    assert.equal(await handBackBrowser('jasper', data(true), data(false)), back)
    assert.deepEqual(calls[1], [
      'watchConfig',
      { profile: 'jasper', change: { mode: 'takeover' }, review: 'r1' },
    ])
    calls.length = 0
    choice = { reason: 'other', takeover: true }
    const after = data(false)
    assert.equal(await handBackBrowser('jasper', data(true), after), after)
    assert.equal(calls.length, 1)
    assert.equal(await handBackBrowser('jasper', data(false), after), after)
    assert.equal(calls.length, 1)
  } finally {
    scope.window = old
  }
})
