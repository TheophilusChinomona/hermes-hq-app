import test from 'node:test'
import assert from 'node:assert/strict'
import { closestRegion, regionName } from '../src/shared/cloudRegions'
import { cloudLine, cloudStatusWord } from '../src/shared/cloudPrices'
import { agentAt, type CloudAgent } from '../src/shared/cloud'
import { agentsFrom, cloudForms, cloudSchema, describedChoices } from '../electron/cloudTools'
import { reviewCloud } from '../electron/cloudReview'
import { safePresence } from '../src/shared/gateways'
import { DirectoryReader } from '../electron/gatewayDirectory'
import { allowsRead } from '../src/shared/readOnly'
import { latencyStats } from '../src/shared/latency'
import { openClawOperations } from '../electron/openClawAccount'
import { workbench } from './support/claw-tools'

const agent = (extra: Partial<CloudAgent> = {}): CloudAgent => ({
  id: 'one',
  name: 'Otto',
  status: 'running',
  health: 'active',
  address: 'https://otto.agents.nousresearch.com',
  size: 'standard',
  diskChoices: [],
  env: [],
  ...extra,
})

test('regions are named and the nearest offered one follows the time zone, as on the iPhone', () => {
  assert.deepEqual(['iad', 'GRU', 'xyz'].map(regionName), ['Virginia, US', 'São Paulo', 'XYZ'])
  assert.equal(regionName('constructor'), 'CONSTRUCTOR')
  const all = ['iad', 'sjc', 'lhr', 'ams', 'nrt', 'sin', 'syd', 'gru']
  // Summer time must not move a place: Denver is -7 in winter and -6 in summer.
  for (const now of [new Date('2026-01-15T12:00:00Z'), new Date('2026-07-15T12:00:00Z')])
    assert.deepEqual(
      [
        'America/New_York',
        'America/Denver',
        'America/Los_Angeles',
        'Pacific/Honolulu',
        'America/Sao_Paulo',
        'Europe/Paris',
        'Asia/Kolkata',
        'Asia/Dubai',
        'Australia/Sydney',
        'UTC',
      ].map((zone) => closestRegion(all, zone, now)),
      ['iad', 'sjc', 'sjc', 'sjc', 'gru', 'lhr', 'nrt', 'lhr', 'syd', 'iad'],
    )
  assert.equal(closestRegion(['ams', 'iad'], 'Europe/London'), 'ams')
  assert.equal(closestRegion(['yyz'], 'Asia/Tokyo'), undefined)
  assert.equal(closestRegion(all, 'America/Nowhere'), undefined)
})

test('sizes and regions that Nous only describes still become choices, and the review names the place', () => {
  assert.deepEqual(describedChoices("Defaults to iad. One of 'iad' (Virginia) or 'lhr' (London)."), {
    choices: ['iad', 'lhr'],
    initial: 'iad',
  })
  assert.equal(describedChoices("e.g. 'iad' (default)"), undefined)
  const forms = cloudForms(
    cloudSchema({
      properties: {
        action: { enum: ['create'] },
        name: { type: 'string' },
        size: { type: 'string', description: "e.g. 'standard' (default, 2 GB) or 'pro' (4 GB)" },
        region: { type: 'string', enum: ['iad', 'lhr'], default: 'iad' },
      },
    }),
  )
  const size = forms[0].fields.find((field) => field.name === 'size')!
  assert.deepEqual([size.choices, size.initial], [['standard', 'pro', 'max'], 'standard'])
  const { review, args } = reviewCloud(
    { action: 'create', values: { name: 'Wren', region: 'lhr', size: 'pro' } },
    forms,
    [],
  )
  assert.ok(review.lines.includes('Region · London'))
  assert.equal(args.region, 'lhr')
})

test('a gateway finds its own hosted agent and says what it is doing and costs', () => {
  const other = agent({ id: 'two', address: 'https://ivy.agents.nousresearch.com' })
  assert.equal(agentAt([other, agent()], 'https://OTTO.agents.nousresearch.com/')?.id, 'one')
  assert.equal(agentAt([other], 'https://otto.agents.nousresearch.com'), undefined)
  assert.equal(agentAt([agent({ address: undefined })], undefined), undefined)
  assert.equal(cloudLine(agent()), 'Running · Standard · $0.60 a day')
  assert.equal(cloudLine(agent({ status: 'stopped' })), 'Stopped · Standard · $0.13 a day')
  assert.equal(cloudLine(agent({ status: 'sleeping', sleeping: true })), 'Asleep · Standard · $0.60 a day')
  assert.equal(cloudLine(agent({ size: 'huge' })), 'Running · Huge')
  assert.equal(cloudStatusWord(agent({ address: undefined, status: 'provisioning' })), 'Setting up')
})

test('a signed-out gateway is told apart from an unreachable one, and nothing else travels with it', async (t) => {
  const read = async (message: string) => {
    const reader = new DirectoryReader(
      () =>
        ({
          start() {},
          drain() {},
          kill() {},
          request: async () => {
            throw Error(message)
          },
        }) as never,
      undefined,
      undefined,
      () => false,
      { offline() {}, reconnected() {} },
    )
    t.after(() => reader.close())
    return reader.read(true)
  }
  assert.deepEqual(await read('Hermes refused the connection. Sign in again.'), {
    state: 'offline',
    bots: [],
    signedOut: true,
  })
  assert.deepEqual(await read('Couldn’t reach the gateway.'), { state: 'offline', bots: [] })
  assert.deepEqual(safePresence({ state: 'connecting', bots: [], signedOut: true }), {
    state: 'connecting',
    bots: [],
  })
  assert.deepEqual(safePresence({ state: 'offline', bots: [], signedOut: 'yes' } as never), {
    state: 'offline',
    bots: [],
  })
  assert.equal(allowsRead('gatewayReconnect', { id: 'x' }), true)
  assert.deepEqual(
    ['desktopSignOut', 'gatewayDesktop', 'desktop'].map((kind) => allowsRead('cloud', { kind })),
    [true, false, false],
  )
})

test('latency figures use the nearest rank', () => {
  assert.equal(latencyStats([]), undefined)
  assert.deepEqual(latencyStats([40, 10, 20, 30]), { latest: 30, average: 25, p50: 30, p95: 40, p99: 40 })
})

test('the OpenClaw status page formats the gateway’s own readings and never repeats a secret', async () => {
  const a = workbench({
    health: () => ({ ok: true, eventLoop: { delayP99Ms: 99 } }),
    status: () => ({
      runtimeVersion: '2026.12.1',
      sessions: { count: 1200, defaults: { model: 'maker/one' } },
      channelSummary: ['Slack: connected', 4],
      startupRecoveryWarning: 'Recovered the session index. token=private-value',
      degradedPlugins: [{ pluginId: 'art', state: 'failed' }, { state: 'lost' }],
      processMemory: { heapUsedBytes: 1 },
    }),
    'system.info': () => ({
      machineName: 'Studio',
      hostname: 'studio.example.com',
      platform: 'linux',
      arch: 'arm64',
      uptimeMs: 280_800_000,
      cpuCount: 8,
      loadAverage: [1.5],
      memoryTotalBytes: 16 * 1024 ** 3,
      memoryFreeBytes: 4 * 1024 ** 3,
      disks: [{ path: '/', totalBytes: 1000, availableBytes: 250 }],
      eventLoop: {
        delayP99Ms: 12.34,
        delayMaxMs: 40,
        meanMs: 3,
        utilization: 0.25,
        cpuCoreRatio: 0.124,
        cpuBreakdown: { hostUtilization: 0.5 },
      },
      processMemory: { heapUsedBytes: 200 * 1024 ** 2, rssBytes: 300 * 1024 ** 2 },
    }),
    'last-heartbeat': () => ({}),
  })
  const panel = await a.open('status')
  const group = (title: string) =>
    (panel.groups.find((g) => g.title === title)?.rows ?? []).map((r) => [r.title, r.detail])
  assert.deepEqual(group('Gateway activity'), [
    ['CPU gateway', '12% · Host 50%'],
    ['Memory heap', '200 MB · RSS 300 MB'],
    ['Delay p99', '12 ms · max 40 ms'],
  ])
  assert.deepEqual(group('Gateway host').slice(0, 2), [
    ['Studio', 'linux · arm64 · studio.example.com'],
    ['Up 3d 6h 0m', ''],
  ])
  assert.deepEqual(group('Warnings'), [
    ['Recovered the session index. token=[redacted]', 'Startup warning'],
    ['art: failed', 'Degraded plugin'],
  ])
  assert.deepEqual(
    group('Channel summary').map(([title]) => title),
    ['Slack: connected'],
  )
  const details = Object.fromEntries(group('Connection details'))
  assert.equal(details['Default model'], 'maker/one')
  assert.equal(details['Event loop'], 'mean 3.0 ms · p99 12.3 ms · 25% util')
  assert.equal(details['Process memory'], 'RSS 300 MB · Heap 200 MB')
  assert.doesNotMatch(JSON.stringify(panel), /private-value/)
  assert.equal(a.sent('system.info').length, 1)
  const again = (await a.service.run({ action: 'refresh', page: panel.id, profile: 'main' })).panel!
  assert.equal(again.groups.find((g) => g.title === 'Gateway activity')?.rows[0].chart?.points.length, 2)
  // A ping is one bounded read and opens no page.
  assert.ok((await a.service.run({ action: 'ping', profile: 'main' })).ping! > 0)
  delete a.methods['last-heartbeat']
  await assert.rejects(a.service.run({ action: 'ping', profile: 'main' }), /does not offer/)
})

test('a sleeping hosted agent can still be stopped, and a stopped one only started', () => {
  const forms = cloudForms(
    cloudSchema({ properties: { action: { enum: ['start', 'stop', 'restart'] }, id: { type: 'string' } } }),
  )
  const raw = {
    id: 'a',
    name: 'Otto',
    status: 'sleeping',
    size: 'standard',
    dashboardUrl: 'https://otto.agents.nousresearch.com',
  }
  const [asleep] = agentsFrom([{ ...raw, isSleeping: true }])
  const [stopped] = agentsFrom([{ ...raw, status: 'stopped' }])
  assert.equal(asleep.sleeping, true)
  assert.deepEqual(
    [cloudLine(asleep), cloudLine(stopped)],
    ['Asleep · Standard · $0.60 a day', 'Stopped · Standard · $0.13 a day'],
  )
  for (const action of ['stop', 'restart'] as const) {
    assert.equal(reviewCloud({ action, agent: 'a', values: {} }, forms, [asleep]).review.action, action)
    assert.throws(() => reviewCloud({ action, agent: 'a', values: {} }, forms, [stopped]), /already stopped/)
  }
})

test('an OpenClaw window can list this Mac’s browsers and reconnect gateways', () => {
  for (const op of ['linkBrowsers', 'external', 'gatewayReconnect', 'gatewayVersion'] as const) {
    assert.ok(openClawOperations.has(op), op)
    assert.ok(allowsRead(op, {}), op)
  }
})
