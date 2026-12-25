import test from 'node:test'
import assert from 'node:assert/strict'
import { remoteMessaging } from '../electron/remoteMessaging'
import { channelSetup } from '../electron/channelSetup'
import type { HttpRequest } from '../electron/gatewayHttp'
import {
  restartBusy,
  restartNote,
  restartPatience,
  restartStep,
  restartWords,
} from '../src/shared/gatewayRestart'

const status = (patch: object = {}) => ({ running: false, reason: '', lines: [] as string[], ...patch })
test('a restart is followed through a silent gateway to its real end', () => {
  assert.equal(restartStep(undefined, false, 0).kind, 'running')
  assert.equal(restartStep(status(), false, 0).kind, 'running')
  assert.equal(restartStep(status({ running: true }), true, 0).kind, 'running')
  assert.equal(restartStep(undefined, true, restartPatience + 1).kind, 'stalled')
  assert.equal(restartStep(status(), true, 0).kind, 'done')
  assert.equal(restartStep(status({ code: 0 }), false, 0).kind, 'done')
  assert.deepEqual(restartStep(status({ code: 1, lines: ['a', 'Port in use'] }), true, 0), {
    kind: 'failed',
    reason: 'Port in use',
  })
  assert.equal(restartStep(status({ reason: 'Not reported' }), true, 0).kind, 'untracked')
  const lost = status({ lost: true, reason: 'No longer identified' })
  assert.deepEqual([restartStep(lost, true, 0).kind, restartStep(lost, false, 0).kind], ['done', 'running'])
  assert.equal(restartBusy({ kind: 'stalled' }), true)
  assert.equal(restartWords({ kind: 'done' }), 'Gateway Restarted')
  assert.equal(
    restartNote('Slack needs a new process'),
    'Restart your gateway to use this change (Slack needs a new process).',
  )
})
test('messaging keeps the guide, why a plugin is blocked and why a change waits for a restart', async () => {
  let live: object | undefined = { applied: false, detail: 'Needs a new process' }
  let enabled = false
  const http = async (q: HttpRequest) => {
    if (q.path === '/api/webhooks') return { enabled: false, subscriptions: [] }
    if (q.path === '/api/webhooks/enable') return { ok: true, needs_restart: true, restart_started: false }
    if (q.method === 'PUT') {
      enabled = !enabled
      return { ok: true, live }
    }
    return {
      platforms: [
        { id: 'slack', name: 'Slack', enabled, env_vars: [], docs_url: 'https://example.com/slack' },
        { id: 'sms', env_vars: [], docs_url: 'javascript:alert(1)' },
      ],
      available: [
        {
          name: 'signal',
          blocked: 'lazy_installs_off',
          blocked_reason: 'Installs are off here.',
          install_command: 'hermes plugins install signal\nrm x',
        },
      ],
    }
  }
  const { agentChannels, agentWebhooks } = remoteMessaging(http, () => 'owner')
  const first = await agentChannels({ profile: 'otto' })
  assert.deepEqual(
    first.items.map((i) => i.guide),
    ['https://example.com/slack', undefined],
  )
  assert.deepEqual(first.optional[0], {
    name: 'signal',
    title: '',
    summary: '',
    disclosure: '',
    blocked: true,
    reason: 'Installs are off here.',
    command: 'hermes plugins install signal rm x',
  })
  const save = async (on: boolean) => {
    const { revision } = await agentChannels({ profile: 'otto' })
    return agentChannels({
      profile: 'otto',
      edit: { id: 'slack', confirm: 'slack', revision, enabled: on, changes: {}, remove: [] },
    })
  }
  const waits = await save(true)
  assert.deepEqual([waits.applied, waits.restartDetail], [false, 'Needs a new process'])
  live = { applied: true, detail: 'Connected' }
  const served = await save(false)
  assert.deepEqual([served.applied, served.restartDetail], [true, undefined])
  const hooks = await agentWebhooks({ profile: 'otto' })
  const on = await agentWebhooks({
    profile: 'otto',
    edit: { name: 'webhooks', confirm: 'webhooks', action: 'receiver', revision: hooks.revision },
  })
  assert.deepEqual([on.enabled, on.restart], [true, true])
})
test('Telegram setup reports only a restart that did not start by itself', async () => {
  for (const [started, expected] of [
    [true, false],
    [false, true],
  ]) {
    const run = channelSetup(async (q) =>
      q.path.endsWith('/start')
        ? {
            pairing_id: 'pair-1234',
            deep_link: 'https://t.me/x',
            qr_payload: 'https://t.me/x',
            expires_at: new Date(Date.now() + 60_000).toISOString(),
          }
        : q.path.endsWith('/apply')
          ? { ok: true, needs_restart: true, restart_started: started }
          : { status: 'ready', owner_user_id: '12', bot_username: 'otto' },
    )
    const pair = await run({ profile: 'otto', action: 'start', name: 'Otto' }).catch((e) => {
      throw e
    })
    await run({ profile: 'otto', action: 'status', ticket: pair.ticket! })
    assert.equal(
      (await run({ profile: 'otto', action: 'apply', ticket: pair.ticket!, users: ['12'] })).restart,
      expected,
    )
  }
})
