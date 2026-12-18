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
        return { ok: true, hot_served: true }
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
