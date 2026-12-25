import { test } from 'node:test'
import assert from 'node:assert/strict'
import { gatewayStatus } from '../electron/favoriteStatus'
import { gatewayLogs } from '../electron/gatewayLogs'
import { platformDown, platformName, platformUp, platformWords } from '../src/shared/gatewayStatus'
import { lineLevel } from '../src/shared/gatewayLogs'
import { canOpenAgent } from '../src/shared/availability'
import { allowsRead } from '../src/shared/readOnly'
import type { HttpRequest } from '../electron/gatewayHttp'
import type { HostInfo } from '../src/shared/types'

test('gateway status keeps healthy apps and masks what an error says', () => {
  const report = gatewayStatus({
    version: '0.23.0',
    gateway_running: true,
    active_sessions: 3,
    secret: 'private',
    gateway_platforms: {
      telegram: { state: 'connected' },
      api_server: 'starting',
      'otto:slack': { state: 'connected', error_message: 'token=fictional expired' },
    },
  })
  assert.deepEqual(report, {
    version: '0.23.0',
    running: true,
    active: 3,
    platforms: [
      { id: 'telegram', state: 'connected', error: '' },
      { id: 'api_server', state: 'starting', error: '' },
      { id: 'otto:slack', state: 'error', error: 'token=[redacted] expired' },
    ],
  })
  assert.deepEqual(gatewayStatus({}), { version: '', running: undefined, active: undefined, platforms: [] })
  const [telegram, server, slack] = report.platforms
  assert.deepEqual(
    [telegram, server, slack].map((p) => [
      platformName(p.id),
      platformWords(p.state),
      platformUp(p),
      platformDown(p),
    ]),
    [
      ['Telegram', 'Connected', true, false],
      ['API Server', 'Connecting…', false, false],
      ['Slack · @otto', 'Error', false, true],
    ],
  )
  assert.equal(platformName('google_chat'), 'Google Chat')
  assert.equal(platformWords('unknown'), '—')
})

test('remote logs ask for the last 200 lines, newest first, and hide secrets', async () => {
  const calls: HttpRequest[] = []
  const http = async (q: HttpRequest) => {
    calls.push(q)
    return {
      lines: ['2026-12-01 09:00:00,1 INFO one\n', 7, '2026-12-01 09:00:02,1 ERROR password=fictional'],
    }
  }
  const lines = await gatewayLogs(http, { profile: 'otto', level: 'errors' })
  assert.deepEqual(lines, [
    '2026-12-01 09:00:02,1 ERROR password=[redacted]',
    '2026-12-01 09:00:00,1 INFO one',
  ])
  assert.deepEqual(calls[0], {
    profile: 'otto',
    path: '/api/logs',
    query: { file: 'agent', lines: '200', level: 'ERROR' },
    timeout: 30000,
  })
  await gatewayLogs(http, { profile: 'otto', level: 'all' })
  assert.deepEqual(calls[1].query, { file: 'agent', lines: '200' })
  await assert.rejects(gatewayLogs(http, { profile: 'otto', level: 'constructor' as 'all' }), /log level/)
  assert.deepEqual(lines.map(lineLevel), ['error', undefined])
  assert.equal(lineLevel('2026-12-01 09:00 [WARN] slow'), 'warning')
  assert.equal(lineLevel('2026-12-01 09:00:00 INFO chat: she wrote ERROR'), undefined)
  const remote = { gatewayName: 'Studio' } as HostInfo
  assert.ok(canOpenAgent(remote, 'system', 'logs'))
  assert.equal(canOpenAgent({ ...remote, engine: 'openclaw' } as HostInfo, 'system', 'constructor'), false)
  assert.ok(allowsRead('gatewayLogs', { profile: 'otto', level: 'all' }))
  assert.equal(allowsRead('gatewayWake', { id: 'x' }), false)
})
