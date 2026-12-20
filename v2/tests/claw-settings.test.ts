import assert from 'node:assert/strict'
import { test } from 'node:test'
import { allowsRead } from '../src/shared/readOnly'
import { workbench } from './support/claw-tools'
import { wakePhrases } from '../electron/claw/speech'
import { pretty } from '../electron/claw/fields'
const config = {
  agents: {
    defaults: {
      model: { primary: 'studio/ink', fallbacks: ['studio/swatch', 'studio/draft'] },
      fastModeDefault: true,
    },
  },
}
const profile = 'main'
const secret = 'example-credential-never-display'
function providers() {
  return workbench({
    'models.authStatus': () => ({
      providers: [
        {
          provider: 'studio',
          status: 'active',
          apiKey: { value: secret },
          profiles: [{ profileId: 'local', logoutSupported: true }],
        },
      ],
      providerCapabilities: [
        { provider: 'studio', loginOptions: [{ authChoice: 'external', label: 'Sign in online' }] },
      ],
    }),
    'models.authSetApiKey': () => ({ ok: true, message: secret }),
    'models.authOrderSet': () => ({ ok: true }),
    'models.authLogout': () => ({ ok: true }),
    'config.get': () => ({ hash: 'rev1', sourceConfig: config }),
    'config.patch': () => ({ hash: 'rev2' }),
  })
}
test('management views withhold secrets, bind controls and reviews to the exact grant and reject caller-supplied methods', async () => {
  const a = providers()
  const panel = await a.open('providers')
  assert.ok(!JSON.stringify(panel).includes(secret))
  const id = a.control(panel, 'Set API key')
  const query = { action: 'visit' as const, id, page: panel.id, profile, values: { key: secret } }
  await assert.rejects(a.service.run(query), /changed/)
  await assert.rejects(a.service.run({ ...query, action: 'review', profile: 'maple' }), /changed/)
  await assert.rejects(a.review(panel, 'Set API key', { method: 'commands.run', key: secret }), /form/)
  const review = await a.review(panel, 'Set API key', { key: secret })
  assert.ok(!JSON.stringify(review).includes(secret))
  assert.equal(a.sent('models.authSetApiKey').length, 0)
  a.state.approve = false
  await assert.rejects(a.confirm(panel, review.token), /cancelled/)
  assert.equal(a.sent('models.authSetApiKey').length, 0)
  await assert.rejects(a.confirm(panel, review.token), /changed/)
  a.state.approve = true
  const saved = await a.apply(panel, 'Set API key', { key: secret })
  assert.ok(!JSON.stringify(saved).includes(secret))
  assert.deepEqual(a.sent('models.authSetApiKey'), [{ provider: 'studio', apiKey: secret, agentId: profile }])
  const r = await a.review(saved, 'Sign out')
  a.state.epoch = 'another'
  await assert.rejects(a.confirm(saved, r.token), /changed/)
  assert.equal(a.sent('models.authLogout').length, 0)
  a.state.admin = false
  assert.equal(a.actions(await a.open('providers')).filter((c) => c.edit).length, 0)
  assert.equal(allowsRead('clawTool', { action: 'confirm' }), false)
  assert.equal(allowsRead('clawTool', { action: 'review' }), false)
})
test('model fallback edits preserve the main model, use authoritative hashes and reject stale changes', async () => {
  const a = providers()
  const panel = await a.open('providers')
  const current = await a.apply(panel, 'Edit default models', { fallbacks: 'studio/swatch' })
  const [req] = a.sent('config.patch')
  assert.equal(req.baseHash, 'rev1')
  assert.deepEqual(req.replacePaths, ['agents.defaults.model.fallbacks'])
  const defaults = JSON.parse(String(req.raw)).agents.defaults
  assert.deepEqual(defaults.model, { primary: 'studio/ink', fallbacks: ['studio/swatch'] })
  assert.equal(defaults.fastModeDefault, true)
  const review = await a.review(current, 'Edit default models', { primary: 'studio/draft', fallbacks: '' })
  a.methods['config.get'] = () => ({ hash: 'changed', sourceConfig: config })
  await assert.rejects(a.confirm(current, review.token), /configuration changed/)
  assert.equal(a.sent('config.patch').length, 1)
  await assert.rejects(a.review(current, 'Sign-in order', { order: 'unknown' }), /displayed IDs/)
})
test('login uses the gateway wizard session and keeps provider links in main', async () => {
  const a = providers()
  a.methods['models.authLogin'] = (q) => ({
    sessionId: q.sessionId,
    step: {
      id: 'authorize',
      type: 'text',
      sensitive: true,
      externalUrl: 'https://accounts.example.org/?token=' + secret,
    },
  })
  a.methods['wizard.next'] = (q) => ({ sessionId: q.sessionId, done: true })
  a.methods['wizard.cancel'] = () => ({ ok: true })
  const wizard = await a.apply(await a.open('providers'), 'Sign in · Sign in online')
  assert.ok(!JSON.stringify(wizard).includes(secret))
  const opened = await a.apply(wizard, 'Open sign-in page')
  assert.equal(a.state.opens[0], 'https://accounts.example.org/?token=' + secret)
  const next = await a.apply(opened, 'Continue setup', { value: secret })
  assert.ok(!JSON.stringify(next).includes(secret))
  assert.deepEqual(a.sent('wizard.next')[0], {
    sessionId: a.sent('models.authLogin')[0].sessionId,
    answer: { stepId: 'authorize', value: secret },
  })
})
test('live search sends provider and model together and never falls back from an unavailable managed route', async () => {
  const a = workbench({
    'webSearch.status': () => ({ route: { kind: 'plugin', testable: true }, testProvider: { id: 'studio' } }),
    'webSearch.test': () => ({ status: 'ok', results: [] }),
  })
  const result = await a.visit(await a.open('search'), 'Preview another model', { model: 'sample/ink' })
  const preview = await a.apply(result, 'Test search', { query: 'Blue' })
  assert.equal(preview.title, 'Search results')
  assert.deepEqual(a.sent('webSearch.test')[0], {
    query: 'Blue',
    modelProvider: 'sample',
    modelId: 'ink',
    agentId: profile,
    providerId: 'studio',
  })
  a.methods['webSearch.status'] = () => ({ route: { kind: 'managed', testable: false } })
  assert.ok(!a.actions(await a.open('search')).some((c) => c.label === 'Test search'))
})
test('execution policy preserves unknown fields, scopes allowlist changes and protects against stale approvals', async () => {
  const before = {
    version: 1,
    socket: { token: secret },
    defaults: { keep: true, ask: 'always' },
    agents: { maple: { allowlist: [{ pattern: 'prior' }] } },
  }
  const a = workbench({
    'exec.approvals.get': () => ({ hash: 'p1', file: before, exists: true }),
    'exec.approvals.set': () => ({ ok: true }),
    'exec.approval.list': () => ({
      items: [{ id: 'req1', allowedDecisions: ['deny', 'allow-once'], request: { command: 'print blue' } }],
    }),
    'approval.resolve': () => ({ applied: true }),
  })
  const panel = await a.open('approvals')
  assert.ok(!JSON.stringify(panel).includes(secret))
  await a.apply(panel, 'Add command rule', { pattern: 'print', argPattern: 'blue' })
  const [payload] = a.sent('exec.approvals.set')
  assert.deepEqual(payload, {
    baseHash: 'p1',
    file: {
      ...before,
      agents: { ...before.agents, main: { allowlist: [{ pattern: 'print', argPattern: 'blue' }] } },
    },
  })
  const pending = await a.open('decisions')
  assert.match(JSON.stringify(pending), /Respond in OpenClaw/)
  assert.equal(a.actions(pending).some(c=>/Allow|Deny/.test(c.label)), false)
  assert.equal(a.sent('approval.resolve').length, 0)
})
test('Participant grants cannot be approved as ordinary commands and empty decisions stay empty', async () => {
  const allowedDecisions = ['allow-once', 'allow-always', 'deny']
  const a = workbench({
    'plugin.approval.list': () => ({ items: [
      { id: 'grant', request: { title: 'Tool access', allowedDecisions,
        presentation: { scope: { kind: 'participant-session-grant' } } } },
      { id: 'blocked', allowedDecisions: [], request: { title: 'Blocked' } },
      { id: 'temporary', allowedDecisions, presentation: { allowAlways: false, title: 'Temporary' } },
    ] }),
    'approval.resolve': () => ({ applied: true }),
  })
  const page = await a.open('decisions')
  assert.match(JSON.stringify(page), /participant-session-grant/)
  assert.match(JSON.stringify(page), /Respond in OpenClaw/)
  assert.deepEqual(a.actions(page), [])
  assert.deepEqual(a.sent('approval.resolve'), [])
  a.service.clear()
})

test('Wake phrases and telemetry use the gateway limits and scrub protected values', () => {
  assert.deepEqual(wakePhrases('  \n'), [])
  assert.throws(() => wakePhrases('a'.repeat(65)))
  assert.throws(() => wakePhrases('hello\n'.repeat(33)))
  assert.deepEqual(wakePhrases('hey, studio\n okay'), ['hey, studio', 'okay'])
  const value = pretty({
    inputTokens: 42,
    user: { cookie: secret, accessToken: secret },
    link: 'https://example.org/test?bt=' + secret,
  })
  assert.ok(!value.includes(secret))
  assert.match(value, /42/)
})

test('Pending approvals respect nested restrictions and legacy plugin methods without broad grants',async()=>{
 const plugin={request:{id:'p',title:'Print',allowedDecisions:['deny','allow-once','allow-always']},presentation:{allowedDecisions:['deny']}}
 const a=workbench({
  'plugin.approval.list':()=>({pending:[plugin]}),
  'plugin.approval.resolve':()=>({ok:true}),
  'exec.approval.list':()=>({items:[{id:'expired',expiresAtMs:Date.now()-10000,request:{command:'sample'}}]}),
  'exec.approval.resolve':()=>({ok:true})
 })
 const page=await a.open('decisions')
 assert.match(JSON.stringify(page),/Respond in OpenClaw/)
 assert.deepEqual(a.actions(page),[])
 assert.deepEqual(a.sent('plugin.approval.resolve'),[])
 assert.deepEqual(a.sent('exec.approval.resolve'),[])
 a.service.clear()
})
