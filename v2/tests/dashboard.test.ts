import assert from 'node:assert/strict'
import test from 'node:test'
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { mkdtemp, readFile, realpath, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dashboardFile, legacyMetrics, parseDashboard } from '../src/shared/dashboard'
import { tileDesign } from '../electron/tile-versions'
import { ManagedTiles } from '../electron/managedTiles'
import { build } from 'esbuild'

const metric = { kind: 'metric', title: 'Deals', value: 10 }
const decode = (v: unknown) => parseDashboard(JSON.stringify(v))
test('dashboard format validates bounded series and never carries executable properties', () => {
  for (const bad of [
    '',
    null,
    { cards: [] },
    { cards: Array(13).fill(metric) },
    { ...metric, value: {} },
    { ...metric, tone: 'link' },
    { ...metric, seconds: 1 },
    { kind: 'progress', title: 'Goal', value: 0, max: 0 },
    { kind: 'chart', title: 'Test', points: [1, 2], labels: ['Mon'] },
    { kind: 'trend', value: 0, title: 'Stats', points: Array(121).fill(5) },
    { live: 'shell' },
    { live: 'jobs', cards: [metric] },
    { kind: 'status', title: 'Builds', items: [{ label: 'PR', value: null }] },
  ])
    assert.throws(() => decode(bad), /Invalid tile data/)
  const data = decode({
    ...metric,
    value: '</script><img src="oops">',
    command: 'must never run',
    seconds: 0,
  })
  const file = dashboardFile(data, '</title>')
  assert.throws(() =>
    dashboardFile(
      decode({ cards: Array(4).fill({ kind: 'text', title: 'Title', text: '<'.repeat(3000) }) }),
      'Title',
    ),
  )
  const version = (changes: object) => tileDesign(dashboardFile(decode({ ...metric, ...changes }), 'Deals'))
  assert.equal(version({}), version({ value: 15 }))
  assert.notEqual(version({}), version({ kind: 'trend', points: [1, 2] }))
  assert(!file.includes('<img'))
  assert(!file.includes('command'))
  assert.equal(data.seconds, 0)
  assert.equal(legacyMetrics({ count: 2 }, 'Stats')?.kind, 'metric')
  assert.equal(legacyMetrics({ config: { secret: 1 } }, 'Stats'), undefined)
})
test('managed documents stay inside their folder, preserve newer versions and validate refreshes', async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'hq-tile-doc-')))
  t.after(() => rm(root, { recursive: true, force: true }))
  const store = new ManagedTiles(root)
  const created = await store.create(decode(metric), 'Deals')
  await assert.rejects(store.get('../other'))
  await assert.rejects(
    store.update(created.id, created.revision, decode({ ...metric, title: 'Changed' }), true),
  )
  const next = await store.update(created.id, created.revision, decode({ ...metric, value: 12 }), true)
  assert.notEqual(next.revision, created.revision)
  await assert.rejects(store.update(created.id, created.revision, decode(metric)), /again/)
  await symlink(next.path, join(root, '00000000-0000-0000-0000-000000000000.html'))
  assert.equal((await store.list()).length, 1)
  assert.equal((await store.get(created.id)).revision, next.revision)
  assert.match(await readFile(next.path, 'utf8'), /"value":"12"/)
  const results = await Promise.allSettled(
    [13, 14].map((value) => store.update(created.id, next.revision, decode({ ...metric, value }))),
  )
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
})
test('stdio tool server creates and reads native data without access to arbitrary files or pins', async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'hq-tile-tools-')))
  t.after(() => rm(root, { recursive: true, force: true }))
  const outfile = join(root, 'tiles.cjs')
  await build({ entryPoints: ['electron/tile-tools.ts'], outfile, platform: 'node', bundle: true })
  const result = await new Promise<string>((resolve, reject) => {
    const child = execFile(process.execPath, [outfile, root], { timeout: 6000 }, (error, out) =>
      error ? reject(error) : resolve(out),
    )
    const messages = [
      { method: 'initialize' },
      { method: 'tools/list' },
      { method: 'tools/call', params: { name: 'tiles_create', arguments: { dashboard: metric } } },
      { method: 'tools/call', params: { name: 'tiles_list' } },
      { method: 'tools/call', params: { name: 'tiles_get', arguments: { id: '/unknown.html' } } },
    ]
    child.stdin!.end(messages.map((m, id) => JSON.stringify({ jsonrpc: '2.0', id, ...m })).join('\n') + '\n')
  })
  const responses = result
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line).result)
  assert.equal(responses[1].tools.length, 5)
  assert.equal(JSON.parse(responses[2].content[0].text).id, JSON.parse(responses[3].content[0].text)[0].id)
  assert(responses[4].isError)
})
