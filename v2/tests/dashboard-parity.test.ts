import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import {
  dashboardFile,
  emailDraft,
  parseDashboard,
  nativeFormats,
  tileInstructions,
  liveTileSource,
  type NativeFormat,
} from '../src/shared/dashboard'
import { tileOperations } from '../electron/tiles'
import { tileTones } from '../src/icons/catalog'
import { Files } from '../electron/files'
import type { RemoteFiles } from '../electron/remoteFiles'
import type { GatewayClient } from '../vendor/hermes/node/gateway-client'

test('the iOS app bundle accepts the desktop formats and rejects unsafe documents', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'hq-dashboard-contract-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const output = join(folder, 'bridge.txt')
  await promisify(execFile)(process.execPath, ['scripts/dashboard-ios.mjs', output])
  const bridge = runInNewContext((await readFile(output, 'utf8')) + ';HQDashboard', {})
  assert.deepEqual(JSON.parse(bridge.formats()), Object.entries(nativeFormats))
  for (const format of Object.keys(nativeFormats) as NativeFormat[])
    assert.equal(bridge.tileInstructions(format), tileInstructions(format))
  const items = [{ label: 'Sent', value: 3, tone: 'good' }]
  const raw = JSON.stringify({
    cards: [
      { kind: 'metric', value: 3 },
      { kind: 'trend', value: 5, points: [2, 3, 5] },
      { kind: 'progress', value: 3, max: 5, shape: 'ring' },
      { kind: 'list', items },
      {
        kind: 'list',
        selection: 'email',
        mailbox: 'studio@example.com',
        items: [{ id: 'id-42', label: 'Print shop', value: 'Receipt' }],
      },
      { kind: 'status', items },
      { kind: 'metrics', items },
      { kind: 'chart', points: [3, 2, -1], style: 'line' },
      { kind: 'text', text: '</script><script>throw Error()</script>' },
    ].map((c) => ({ ...c, title: c.kind })),
    seconds: 60,
  })
  const doc = parseDashboard(raw)
  const canonical = JSON.parse(JSON.stringify(doc))
  const html = dashboardFile(doc, 'Test')
  for (const [file, json] of [
    [raw, true],
    [html, false],
  ]) {
    const value = bridge.read(file, json, 'Test')
    assert.deepEqual(JSON.parse(value), canonical)
    const report = bridge.report(value)
    assert.match(report, /Print shop/)
    assert.doesNotMatch(report, /id-42|<input|<button/)
    const index = doc.cards.findIndex((c) => 'selection' in c)
    for (const action of ['trash', 'file'] as const) {
      assert.equal(
        bridge.emailDraft(value, index, ['id-42'], action, 'Receipts'),
        emailDraft(doc.cards[index], ['id-42'], action, 'Receipts'),
      )
    }
    assert.throws(() => bridge.emailDraft(value, index, ['missing'], 'trash', ''))
    assert.ok(!report.includes('<script>'))
    for (const card of doc.cards) {
      assert.ok(report.includes(`data-kind="${card.kind}" data-hq-tone="${tileTones[card.kind]}"`))
    }
  }
  for (const input of ['{}', '{"live":"jobs"}', '{"kind":"metric","title":"Orders","value":true}'])
    assert.throws(() => bridge.read(input, true, ''))
  assert.equal(
    bridge.read('<button>Action</button><script type="application/json">{"count":1}</script>', false, ''),
    '',
  )
})

test('desktop rereads a portable iOS live pin through its own gateway for the original Bot', async () => {
  const profile = 'studio',
    key = 'hermes-hq-sync.pins'
  const value = 'hq-live://usage/ab020203-bb11-4021-aadd-000000000010.tile.json'
  const pin = {
    kind: 'file',
    value,
    id: profile + '\u001f' + value,
    profile,
    label: 'Token usage',
    pinnedAt: 20,
    sessionId: '',
    sessionTitle: '',
  }
  const board = { v: 1, at: 100, data: { pages: [{ id: 'main', name: 'Main' }], pins: [pin] } }
  const client = {
    request: async () => ({ profiles: [{ name: 'default', ui_meta: { [key]: board } }, { name: profile }] }),
  } as unknown as GatewayClient
  const ops = tileOperations(
    { client: () => client },
    new Files(''),
    undefined,
    undefined,
    {} as RemoteFiles,
    undefined,
    async (q) => {
      assert.equal(q.profile, profile)
      assert.equal(q.path, '/api/analytics/usage')
      assert.deepEqual(q.query, { days: '7' })
      return {
        totals: { total_sessions: 5, total_input: 14, total_output: 10 },
        daily: [{ input_tokens: 10, output_tokens: 6 }],
      }
    },
  )
  await ops.tiles({ action: 'list' })
  await assert.rejects(ops.tilePreview({ profile: 'other', id: pin.id }))
  const preview = await ops.tilePreview({ profile, id: pin.id })
  assert('usage' in preview)
  assert.equal(preview.usage.total.input, 14)
  assert.equal(liveTileSource(value), 'usage')
  assert.equal(liveTileSource('/shared/usage.tile.json'), undefined)
})
