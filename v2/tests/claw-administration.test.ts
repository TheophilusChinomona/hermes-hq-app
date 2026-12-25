import assert from 'node:assert/strict'
import test from 'node:test'
import { workbench } from './support/claw-tools'
import { parseEnvironment, secretBody } from '../electron/claw/secrets'
import { labState, jsonValue } from '../electron/claw/configEditor'
import type { Data } from '../electron/claw/fields'
const ok = () => ({ ok: true })
test('private fields, sensitive names, placeholder secrets, host limits and partial .env imports', async () => {
  assert.throws(() => parseEnvironment('A=1\na=2'), /more than once/)
  assert.throws(() => parseEnvironment('API_KEY=***'), /real value/)
  assert.throws(() => secretBody({ name: 'token', kind: 'env', value: 'test' }), /protected/)
  assert.throws(
    () => secretBody({ name: 'token', kind: 'secret', hosts: 'https://studio.test', value: 'test' }),
    /hostnames/,
  )
  assert.deepEqual(
    secretBody({ name: 'ink', kind: 'secret', value: 'private', hosts: 'ink.example, INK.example' })
      .allowedHosts,
    ['ink.example'],
  )
  const entries: Data[] = [{ name: 'STUDIO_KEY', value: 'never-display', kind: 'secret' }]
  let attempts = 0
  const a = workbench({
    'secrets.store.list': () => ({ entries }),
    'secrets.store.set': (input) => {
      attempts++
      if (attempts === 2) throw Error('network')
      entries.push(input)
      return ok()
    },
    'secrets.store.delete': ok,
  })
  const panel = await a.open('secrets')
  const input = { value: 'export SIZE="large"\nPAPER_TOKEN=never-display\nTEXT=cream # trim' }
  const t = await a.review(panel, 'Import environment file', input)
  assert.doesNotMatch(JSON.stringify([panel, t]), /never-display|cream|large/)
  assert.deepEqual(t.items.slice(1), [
    ['SIZE', 'Plain environment variable'],
    ['PAPER_TOKEN', 'Protected'],
    ['TEXT', 'Plain environment variable'],
  ])
  const follow = (await a.confirm(panel, t.token)).panel!
  assert.match(follow.notice!, /1 of 3/)
  await a.apply(follow, 'Retry remaining entries')
  assert.deepEqual(
    entries.map((e) => e.name),
    ['STUDIO_KEY', 'SIZE', 'PAPER_TOKEN', 'TEXT'],
  )
  assert.equal(entries[3].value, 'cream')
  assert.equal(a.state.approvals, 2)
  const current = await a.open('secrets')
  const review = await a.review(current, 'Delete entry')
  entries[0].updatedAtMs = 123
  await assert.rejects(a.confirm(current, review.token), /changed/)
  assert.equal(a.sent('secrets.store.delete').length, 0)
})
test('config edits preserve hashes, disallow secret replacement and restore Labs overrides', async () => {
  const sourceConfig = { tools: { toolSearch: true }, gateway: { token: 'do-not-display' } }
  assert.deepEqual(labState(sourceConfig, 'tools.toolSearch.enabled').restore(), {
    tools: { toolSearch: null },
  })
  assert.deepEqual(labState({}, 'tools.codeMode.enabled').enabled, true)
  assert.equal(labState({ desktop: { host: { enabled: true } } }, 'desktop.host.enabled').reset, false)
  for (const json of ['{"__proto__":true}', '{"token":"abc"}', '1e400', '"__OPENCLAW_REDACTED__"'])
    assert.throws(() => jsonValue(json))
  const a = workbench({
    'config.get': () => ({ hash: 'v1', sourceConfig }),
    'config.patch': ok,
    'config.set': ok,
    'config.apply': ok,
    'config.schema.lookup': () => ({ field: 'display' }),
  })
  const panel = await a.open('configuration')
  assert.doesNotMatch(JSON.stringify(panel), /do-not-display|Save to disk|Save and apply/)
  await assert.rejects(a.review(panel, 'Set a field', { path: 'tools.apiKey', value: '"no"' }), /public/)
  await a.apply(panel, 'Set a field', { path: 'tools.display', value: 'false' })
  assert.deepEqual(JSON.parse(String(a.sent('config.patch')[0].raw)), { tools: { display: false } })
  const labs = await a.open('labs')
  await a.apply(labs, 'Disable Tool search')
  assert.deepEqual(JSON.parse(String(a.sent('config.patch')[1].raw)), {
    tools: { toolSearch: { enabled: false } },
  })
  a.methods['config.get'] = () => ({ hash: 'v2', sourceConfig: { display: true } })
  const publicPanel = await a.open('configuration')
  await a.apply(publicPanel, 'Save to disk', { raw: '{"display":false}' })
  assert.deepEqual(a.sent('config.set'), [{ raw: '{"display":false}', baseHash: 'v2' }])
})
test('pair requests bind scope, preserve this Mac, coalesce nodes and only remove stale offline records', async () => {
  let state = false
  const pending = { requestId: 'req', displayName: 'Screen', scopes: ['operator.read'] }
  const a = workbench(
    {
      'device.pair.list': () => ({
        pending: [pending],
        paired: [
          {
            deviceId: 'mac',
            displayName: 'This computer',
            tokens: [{ role: 'operator', token: 'private-operator' }],
          },
          {
            deviceId: 'studio',
            displayName: 'Studio',
            approvedAtMs: 500,
            connected: true,
            roles: ['operator'],
          },
          {
            deviceId: 'old',
            displayName: 'Studio',
            approvedAtMs: 100,
            connected: state,
            approvedVia: 'silent',
            roles: ['operator'],
          },
          { deviceId: 'manual', displayName: 'Studio', approvedAtMs: 200, approvedVia: 'manual' },
        ],
      }),
      'device.pair.approve': ok,
      'device.pair.remove': ok,
      'node.list': () => ({
        nodes: [{ nodeId: 'studio', displayName: 'Studio', connected: true, paired: true }],
      }),
      'node.pair.remove': ok,
      'device.token.rotate': ok,
      'device.token.revoke': ok,
    },
    { deviceId: () => 'mac' },
  )
  const panel = await a.open('pairing')
  const permission = await a.review(panel, 'Approve')
  pending.scopes.push('operator.admin')
  await assert.rejects(a.confirm(panel, permission.token), /changed/)
  assert.deepEqual(a.sent('device.pair.approve'), [])
  const stale = await a.review(panel, 'Remove older pairings')
  assert.deepEqual(stale.items, [['Studio', 'old · Device']])
  state = true
  await assert.rejects(a.confirm(panel, stale.token), /changed/)
  assert.equal(a.sent('device.pair.remove').length, 0)
  state = false
  const latest = await a.apply(panel, 'Remove older pairings')
  assert.deepEqual(a.sent('device.pair.remove'), [{ deviceId: 'old' }])
  const own = await a.visit(latest, 'View This computer')
  assert.doesNotMatch(JSON.stringify(own), /Remove pairing|Revoke token|private-operator/)
  await a.apply(own, 'Rotate token')
  assert.deepEqual(a.sent('device.token.rotate'), [{ deviceId: 'mac', role: 'operator' }])
})
test('pair invitations require device approval, only show in native UI and refresh without replay', async () => {
  const revealed: string[] = []
  const a = workbench(
    {
      'device.pair.setupCode': () => ({
        setupId: 'abc',
        setupCode: 'private-code',
        joinUrl: 'https://hq.test/private-code',
      }),
      'device.pair.setupStatus': () => ({}),
    },
    {
      reveal: async (_, code) => {
        revealed.push(code)
      },
    },
  )
  const panel = await a.open('pairing')
  const next = await a.apply(panel, 'Pair a new device', { access: 'node', link: 'true' })
  assert.deepEqual(a.sent('device.pair.setupCode'), [
    { includeQr: true, joinUrl: true, preferRemoteUrl: false, bootstrapProfile: 'node' },
  ])
  assert.equal(a.state.approvals, 1)
  assert.doesNotMatch(JSON.stringify(next), /private-code/)
  assert.deepEqual(revealed, ['https://hq.test/private-code'])
  assert.ok(next.refreshAfter)
  a.methods['device.pair.setupStatus'] = () => ({ completion: { deviceName: 'Desk' } })
  const done = await a.service.run({ action: 'refresh', page: next.id, profile: a.profile })
  assert.match(JSON.stringify(done), /Desk/)
  assert.equal(done.panel?.refreshAfter, undefined)
  assert.equal(a.sent('device.pair.setupCode').length, 1)
})
test('profile, per-agent instructions and GitHub tool settings preserve identities and private avatars', async () => {
  let hash = 'start'
  const a = workbench(
    {
      'users.self': () => ({ profile: { id: 'alex', displayName: 'Alex' } }),
      'users.personalFile.get': () => ({ content: 'Brief', hash }),
      'users.personalFile.set': ok,
      'users.setAvatar': ok,
      'users.setDisplayName': ok,
      'users.prefs.get': () => ({ entries: {} }),
      'users.prefs.set': ok,
      'users.listModelAccounts': () => ({ accounts: [{ provider: 'ink', authProfileId: 'paper' }] }),
      'users.selectModelAccount': ok,
      'users.github.status': () => ({ personal: { state: 'none' } }),
      'tools.github.status': () => ({}),
      'tools.github.configure': ok,
      'users.github.authorize.start': () => ({
        userCode: 'INK-PRINT',
        requestId: 'req',
        verificationUri: 'https://github.com/login/device',
      }),
      'users.github.authorize.poll': () => ({ status: 'success' }),
      'users.github.authorize.cancel': ok,
    },
    { avatar: async () => 'base64-private' },
  )
  let panel = await a.open('profile')
  const t = await a.review(panel, 'Edit instructions', { content: 'New brief' })
  hash = 'new'
  await assert.rejects(a.confirm(panel, t.token), /instructions changed/)
  panel = await a.apply(panel, 'Edit instructions', { content: 'New brief', overwrite: 'true' })
  assert.deepEqual(a.sent('users.personalFile.set'), [
    { agentId: 'main', content: 'New brief', expectedHash: 'new' },
  ])
  panel = await a.apply(panel, 'Choose photo')
  assert.doesNotMatch(JSON.stringify(panel), /base64-private/)
  assert.deepEqual(a.sent('users.setAvatar'), [
    { profileId: 'alex', avatarBase64: 'base64-private', mime: 'image/jpeg' },
  ])
  panel = await a.apply(panel, 'Use account')
  assert.deepEqual(a.sent('users.selectModelAccount'), [{ profileId: 'alex', authProfileId: 'paper' }])
  panel = await a.apply(panel, 'Use stored token', { name: 'INK_KEY', author: 'Alex' })
  assert.deepEqual(a.sent('tools.github.configure'), [
    { agentId: 'main', scope: 'agent', mode: 'managed', secretName: 'INK_KEY', gitAuthor: { name: 'Alex' } },
  ])
  panel = await a.apply(panel, 'Connect GitHub')
  panel = await a.apply(panel, 'Open GitHub')
  assert.deepEqual(a.state.opens, ['https://github.com/login/device'])
  await a.apply(panel, 'Cancel sign-in')
  assert.deepEqual(a.sent('users.github.authorize.cancel'), [{ requestId: 'req' }])
})
test('single-user gateways offer Agent files while stale profiles and unrelated errors stay visible', async () => {
  const a = workbench({
    'users.self': () => ({ profile: { id: 'alex' } }),
    'users.personalFile.get': () => {
      throw Object.assign(Error('denied'), { code: 'FORBIDDEN' })
    },
    'users.personalFile.set': ok,
    'agents.files.list': () => ({ files: [{ name: 'USER.md' }] }),
  })
  const panel = await a.open('profile')
  assert.doesNotMatch(JSON.stringify(panel), /Needs attention|Edit instructions/)
  assert.match(JSON.stringify(panel), /single-user/)
  assert.match(JSON.stringify(await a.visit(panel, 'Agent files')), /USER.md/)
  a.methods['users.personalFile.get'] = () => ({ agentId: 'other', content: 'private-data' })
  const stale = JSON.stringify(await a.open('profile'))
  assert.match(stale, /profile or agent changed/)
  assert.doesNotMatch(stale, /private-data/)
  a.methods['users.personalFile.get'] = () => {
    throw Error('Gateway offline')
  }
  assert.match(JSON.stringify(await a.open('profile')), /Gateway offline/)
})
test('user merge checks the source and target, and channel identities retain all parts', async () => {
  const profiles = [
    { id: 'a', displayName: 'Alex' },
    { id: 'b', displayName: 'Ben' },
  ]
  const identity = { channelId: 'telegram', accountId: 'print', senderId: 'sender' }
  const a = workbench({
    'users.list': () => ({ profiles }),
    'users.merge': ok,
    'users.listChannelIdentities': () => ({ links: [{ identity }] }),
    'users.unlinkChannelIdentity': ok,
  })
  let panel = await a.visit(await a.open('members'), 'Manage Alex')
  panel = await a.apply(panel, 'Unlink sender')
  assert.deepEqual(a.sent('users.unlinkChannelIdentity'), [{ profileId: 'a', identity }])
  const r = await a.review(panel, 'Merge profile')
  profiles.pop()
  await assert.rejects(a.confirm(panel, r.token), /changed/)
  assert.equal(a.sent('users.merge').length, 0)
})
test('More only reads supported updates and discards results after a gateway change', async () => {
  const a = workbench({
    'update.status': () => ({ updateAvailable: { latestVersion: '2.0' } }),
    'plugins.list': () => ({
      plugins: [
        { id: 'studio', name: 'Studio', installed: true, updateAvailable: true },
        { id: 'suggested', installed: false, updateAvailable: true },
        { id: 'current', installed: true, updateAvailable: false },
      ],
    }),
  })
  const read = () => a.service.updateNotices(a.profile)
  assert.deepEqual(await read(), { gateway: true, plugins: ['Studio'] })
  assert.deepEqual(a.calls, [
    { method: 'update.status', params: {} },
    { method: 'plugins.list', params: {} },
  ])
  a.state.admin = false
  assert.deepEqual(await read(), { gateway: false, plugins: ['Studio'] })
  a.state.admin = true
  a.state.writable = false
  await read()
  assert.equal(a.sent('update.status').length, 1)
  a.state.writable = true
  a.methods['plugins.list'] = () => { throw Error('Unavailable') }
  assert.deepEqual(await read(), { gateway: true, plugins: [] })
  a.methods['update.status'] = () => {
    a.state.epoch = 'second'
    return { updateAvailable: true }
  }
  await assert.rejects(read(), /gateway, account or selection changed/)
})

test('More lists what waits for a person and discards the list after a gateway change', async () => {
  const a = workbench({
    'question.list': () => ({ questions: [{ id: 'q1', status: 'pending', questions: [{ question: 'Which paper?' }] }] }),
    'channels.status': () => ({ channelLabels: { chat: 'Studio chat' }, statusIssues: [{ channel: 'chat', message: 'Signed out' }] }),
  })
  assert.deepEqual(await a.service.attention(a.profile), [
    { title: 'Question to answer', detail: 'Which paper?', open: 'questions', tone: 'wait' },
    { title: 'Studio chat isn’t working', detail: 'Signed out', open: 'channelManager', tone: 'bad' },
  ])
  a.methods['question.list'] = () => ({ questions: ['q1', 'q2'].map((id) => ({ id, status: 'pending', questions: [{ question: 'Which paper?' }] })) })
  assert.deepEqual((await a.service.attention(a.profile))[0],
    { title: '2 questions to answer', detail: 'Which paper?', open: 'questions', tone: 'wait', count: 2 })
  a.methods['question.list'] = () => {
    a.state.epoch = 'second'
    return { questions: [] }
  }
  await assert.rejects(a.service.attention(a.profile), /gateway, account or selection changed/)
})

test('updates are pinned to the reviewed checkout, failure reports require the latest run and an exact preview', async () => {
  let sha = 'abc',
    latest = 'one',
    description = 'Public diagnostic summary'
  const a = workbench({
    'update.status': () => ({
      schedule: { install: { kind: 'git' }, campaign: { state: 'countdown' } },
      updateAvailable: { upstreamRef: 'refs/heads/main', upstreamSha: sha, latestVersion: '1.3' },
    }),
    'update.run': ok,
    'update.hold': () => ({}),
    'update.runs.list': () => ({ runs: [{ runId: latest, status: 'failed' }] }),
    'update.runs.get': () => ({
      run: { runId: latest, status: 'failed', steps: [{ step: 'check', status: 'failed' }] },
    }),
    'update.report': ({ action }) =>
      action === 'preview' ? { previewDigest: '1'.repeat(64), body: description } : { status: 'submitted' },
  })
  let view = await a.open('updates')
  const stale = await a.review(view, 'Run update')
  sha = 'def'
  await assert.rejects(a.confirm(view, stale.token), /target changed/)
  assert.equal(a.sent('update.run').length, 0)
  await assert.rejects(a.apply(view, 'Hold update'), /confirm the hold/)
  view = await a.apply(await a.open('updates'), 'Run update')
  assert.deepEqual(a.sent('update.run'), [
    { target: { kind: 'git', upstreamRef: 'refs/heads/main', upstreamSha: 'def' } },
  ])
  view = await a.visit(view, 'Inspect run')
  const report = await a.apply(view, 'Preview failure report')
  const ticket = await a.review(report, 'Submit report')
  assert.equal(ticket.items[0][1], description)
  latest = 'two'
  await assert.rejects(a.confirm(report, ticket.token), /latest run/)
  assert.equal(a.sent('update.report').length, 1)
  latest = 'one'
  await a.apply(report, 'Submit report')
  assert.deepEqual(a.sent('update.report')[1], {
    action: 'submit',
    attemptId: 'one',
    previewDigest: '1'.repeat(64),
  })
  description = 'password: confidential'
  view = await a.apply(await a.open('updates'), 'Preview failure report')
  assert.doesNotMatch(JSON.stringify(view), /confidential|Submit report/)
})
test('live diagnostics redact logs, keep cursor position and reset at rotation', async () => {
  let cursor = 0
  const a = workbench({
    health: () => ({ ok: false, status: 'under maintenance' }),
    'logs.tail': () => {
      cursor++
      return {
        cursor,
        file: cursor === 3 ? 'new' : 'old',
        lines:
          cursor === 1 ? ['{"token":"credential","level":"warn","message":"Reprint"}'] : ['Page ' + cursor],
      }
    },
  })
  const panel = await a.open('diagnostics')
  assert.match(JSON.stringify(panel), /under maintenance/)
  const live = await a.visit(panel, 'Follow logs')
  assert.doesNotMatch(JSON.stringify(live), /credential/)
  const refresh = (page: string) => a.service.run({ action: 'refresh', page, profile: a.profile })
  const two = await refresh(live.id)
  assert.match(JSON.stringify(two), /Reprint/)
  const three = await refresh(two.panel!.id)
  assert.doesNotMatch(JSON.stringify(three), /Reprint|Page 2/)
  assert.equal(a.sent('logs.tail')[2].cursor, 2)
})
test('themes respect the gateway scope and never request unavailable palettes on import', async () => {
  let scope = 'user'
  const a = workbench({
    'themes.list': () => ({ current: { id: 'studio', mode: 'light', scope }, themes: [{ id: 'studio' }] }),
    'themes.import': ok,
    'themes.set': ok,
  })
  const panel = await a.open('themes')
  await a.apply(panel, 'Import theme', {
    id: 'Test',
    json: '{"dark":{"bg":"#000"}}',
    mode: 'light',
    apply: 'true',
  })
  assert.deepEqual(a.sent('themes.import'), [
    { id: 'test', definition: { dark: { bg: '#000' } }, apply: true },
  ])
  scope = 'gateway'
  assert.equal(a.actions(await a.open('themes')).filter((action) => action.edit).length, 0)
})
