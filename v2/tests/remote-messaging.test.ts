import assert from 'node:assert/strict'
import test from 'node:test'
import { remoteMessaging } from '../electron/remoteMessaging'
import { allowsRead } from '../src/shared/readOnly'
import { validDestination } from '../src/shared/delivery'

test('remote channel edits require the same Bot, advertised credentials and a matching revision', async () => {
  const profile = 'jasper'
  let owner = 'studio',
    signature = 1,
    enabled = false,
    writes = 0
  const { agentChannels } = remoteMessaging(
    async (q) => {
      assert.equal(q.includeDefaultProfile, true)
      assert.equal(q.profile, profile)
      if (q.method === 'PUT') {
        assert.equal(q.path, '/api/messaging/platforms/slack')
        assert.deepEqual(q.body, {
          profile,
          enabled: true,
          env: { SLACK_BOT_TOKEN: 'fixture' },
          clear_env: [],
        })
        enabled = true
        writes++
        return { ok: true, hot_served: true, live: writes === 2 ? { state: 'not_configured', applied: false } : undefined }
      }
      return {
        signature,
        platforms: [
          {
            id: 'slack',
            enabled,
            configured: enabled,
            env_vars: [
              { key: 'SLACK_BOT_TOKEN', required: true, is_set: enabled, value: 'unredacted' },
              { key: 'HOME', is_set: true },
            ],
          },
        ],
      }
    },
    () => owner,
  )
  const initial = await agentChannels({ profile })
  assert.equal(initial.items[0].fields.length, 1)
  assert.doesNotMatch(JSON.stringify(initial), /unredacted/)
  const edit = {
    id: 'slack',
    confirm: 'slack',
    revision: initial.revision,
    changes: { SLACK_BOT_TOKEN: 'fixture' },
    enabled: true,
    remove: [],
  }
  assert.equal(allowsRead('agentChannels', { profile, edit }), false)
  assert.equal(allowsRead('agentDelivery', { profile }), false)
  await assert.rejects(agentChannels({ profile, edit: { ...edit, changes: { HOME: 'foo' } } }))
  await assert.rejects(agentChannels({ profile, edit: { ...edit, changes: {} } }))
  owner = 'another'
  await assert.rejects(agentChannels({ profile, edit }))
  owner = 'studio'
  signature++
  await assert.rejects(agentChannels({ profile, edit }))
  assert.equal(writes, 0)
  const response = await agentChannels({
    profile,
    edit: { ...edit, revision: (await agentChannels({ profile })).revision },
  })
  assert.equal(response.applied, true)
  assert.equal(writes, 1)
  const accepted = await agentChannels({ profile, edit: { ...edit, revision: response.revision } })
  assert.equal(accepted.needsCredentials, true)
  assert.equal(accepted.applied, false)
})

test('pairing never forwards approval tokens to the renderer or a different Bot', async () => {
  let approved = false
  const { agentPairing } = remoteMessaging(
    async (q) => {
      const account = { user_id: '123', user_name: 'Jay', platform: 'telegram' }
      if (q.method === 'POST') {
        assert.equal(q.path, '/api/pairing/' + (approved ? 'revoke' : 'approve'))
        assert.deepEqual(q.body, {
          platform: 'telegram',
          profile: 'default',
          ...(approved ? { user_id: '123' } : { request_id: 'private' }),
        })
        approved = !approved
        return { ok: true }
      }
      return {
        approved: approved ? [account] : [],
        pending: approved ? [] : [{ ...account, request_id: 'private' }],
      }
    },
    () => 'studio',
  )
  const profile = 'default'
  const a = await agentPairing({ profile })
  assert.doesNotMatch(JSON.stringify(a), /private/)
  const edit = { id: a.items[0].id, confirm: '123', action: 'approve' as const }
  await assert.rejects(agentPairing({ profile: 'other', edit }))
  const b = await agentPairing({ profile, edit })
  assert.equal(b.items[0].pending, false)
  await assert.rejects(agentPairing({ profile, edit }))
  await agentPairing({ profile, edit: { ...edit, id: b.items[0].id, action: 'revoke' } })
  assert.equal(approved, false)
})

test('remote activation requires explicit consent and a fixed, compatible destination', async () => {
  assert.equal(validDestination('github_comment', 'studio/demo#84'), true)
  for (const bad of ['foo', 'a/b#0', 'a/..#1', 'a/b#1?token=x'])
    assert.equal(validDestination('github_comment', bad), false)
  let writes = 0
  const { agentWebhooks } = remoteMessaging(
    async (q) => {
      if (q.method) writes++
      return { enabled: true, subscriptions: [] }
    },
    () => 'studio',
  )
  const profile = 'default'
  const { revision } = await agentWebhooks({ profile })
  const edit = {
    revision,
    name: 'new',
    confirm: 'new',
    action: 'create' as const,
    secret: 'example',
    signature: 'github',
    deliver: 'email',
    destination: 'user@fixture.invalid',
    skills: [],
    prompt: 'Hello',
    events: [],
  }
  await assert.rejects(agentWebhooks({ profile, edit }))
  for (const change of [
    { deliver: 'github_comment', destination: 'demo/test#10' },
    { destination: '{payload}' },
    { direct: true, skills: ['run'] },
    { secret: '' },
  ]) {
    await assert.rejects(agentWebhooks({ profile, edit: { ...edit, ...change, activate: true } }))
  }
  assert.equal(writes, 0)
})

test('remote catalog installation binds review to disclosure, profile and names, and checks resulting channels', async () => {
  const profile = 'ivy'
  let installed = false, disclosure = 'Access email'
  const { agentChannels } = remoteMessaging(async q => {
    if (q.method) {
      assert.equal(q.profile, profile)
      assert.equal(q.path, '/api/messaging/catalog/sample/install')
      assert.equal(q.method, 'POST')
      installed = true
      return { ok: true, plugin_name: 'sample', platforms: ['inbox'] }
    }
    return { available: [{ name: 'sample', disclosure }, { name: '../unsafe' }, { name: 'locked', blocked: 'off' }],
      platforms: installed ? [{ id: 'inbox' }] : [] }
  }, () => 'studio')
  const before = await agentChannels({ profile })
  assert.deepEqual(before.optional.map(p => p.name), ['sample', 'locked'])
  const edit = { install: true, id: 'sample', confirm: 'sample', revision: before.revision, changes: {}, remove: [] }
  await assert.rejects(agentChannels({ profile, edit: { ...edit, id: 'locked', confirm: 'locked' } }))
  disclosure = 'Access files'
  await assert.rejects(agentChannels({ profile, edit }))
  assert.equal(installed, false)
  edit.revision = (await agentChannels({ profile })).revision
  assert.equal((await agentChannels({ profile, edit })).items[0].id, 'inbox')
})

test('webhook receiver requires an exact write review and live verification', async () => {
  let enabled = false
  const profile = 'ivy'
  const { agentWebhooks } = remoteMessaging(async q => {
    if (q.method) {
      assert.equal(q.path, '/api/webhooks/enable')
      assert.equal(q.profile, profile)
      enabled = true
      return { ok: true }
    }
    return { enabled, subscriptions: [] }
  }, () => 'studio')
  const { revision } = await agentWebhooks({ profile })
  const edit = { revision, action: 'receiver', name: 'webhooks', confirm: 'webhooks' } as const
  assert(!allowsRead('agentWebhooks', { profile, edit }))
  await assert.rejects(agentWebhooks({ profile, edit: { ...edit, confirm: '' } }))
  assert.equal((await agentWebhooks({ profile, edit })).enabled, true)
  await assert.rejects(agentWebhooks({ profile, edit }))
})

test('one-click receiver activation cannot expose a previously enabled unsigned route', async () => {
  let writes = 0
  const { agentWebhooks } = remoteMessaging(async q => {
    if (q.method) writes++
    return { enabled: false, subscriptions: [{ name: 'inbox', enabled: true, secret_set: false }] }
  }, () => 'studio')
  const profile = 'ivy'
  const { revision } = await agentWebhooks({ profile })
  await assert.rejects(agentWebhooks({ profile, edit: { revision, action: 'receiver', name: 'webhooks', confirm: 'webhooks' } }))
  assert.equal(writes, 0)
})
