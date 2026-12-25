import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { AppDiagnostics } from '../electron/diagnostics'
import { GatewayHttpError } from '../electron/gatewayHttp'
import { performanceEvent, PerformanceLog } from '../electron/performanceLog'
import { logPath, logTag, tagIds } from '../src/shared/logTags'

const folder = (t: TestContext) => {
  const dir = mkdtempSync(join(tmpdir(), 'hq-timings-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
const waiting = (dir: string) => readdirSync(dir).filter((name) => name.endsWith('.jsonl'))
const settle = () => new Promise((resolve) => setImmediate(resolve))

test('an event keeps to the add-on’s short fields', () => {
  assert.deepEqual(JSON.parse(performanceEvent('mark', 5.4, { by: 'user', n: 2 })!), {
    t: 5,
    k: 'mark',
    s: 'n',
    by: 'user',
    n: 2,
  })
  const split = JSON.parse(
    performanceEvent('note.http', 1, { m: 'a'.repeat(120) + '😀'.repeat(120) + 'end\nnext' })!,
  )
  assert.deepEqual([split.m.length, Array.from(split.m2).length, split.m3], [120, 120, 'end ⏎ next'])
  assert(Object.keys(JSON.parse(performanceEvent('x', 1, { m: 'b'.repeat(5000) }) ?? '{}')).length <= 19)
})

test('each gateway only ever gets its own lines, in the shape the add-on keeps', async (t) => {
  const dir = folder(t)
  let now = 1_800_000_000_000
  const log = new PerformanceLog(dir, 'HQ Bot Mac 2.0', true, () => now)
  const sent: Record<string, Record<string, unknown>[]> = { one: [], two: [] }
  log.connect('one', async (body) => {
    sent.one.push(body)
  })
  log.connect('two', async (body) => {
    sent.two.push(body)
  })
  // The lists come first on a new connection. Only a marked moment goes at once.
  log.note('two', 'call', 'early')
  await log.kick('two', 'signed-in')
  assert.equal(sent.two.length, 0)
  now += 16_000
  log.note('one', 'Net!', 'gateway #abc online')
  log.note('two', 'call', 'sessions ok in 20 ms')
  log.mark('one')
  await log.kick('two', 'signed-in')
  await settle()
  const kinds = (bodies: Record<string, unknown>[]) =>
    bodies.flatMap((body) => (body.lines as string[]).map((line) => JSON.parse(line).k))
  assert.deepEqual(
    [kinds(sent.one).filter((kind) => kind !== 'note.net'), kinds(sent.two)],
    [['mark'], ['note.call', 'note.call']],
  )
  assert.match(String(sent.one[0].device), /^HQN_Mac_\w+-[0-9a-f]{8}$/)
  assert.deepEqual(
    [sent.two[0].app, sent.two[0].reason, sent.two[0].lost],
    ['HQ Bot Mac 2.0', 'signed-in', false],
  )
  assert.equal(sent.two[0].device, sent.one[0].device)
  log.note('one', 'call', 'later')
  log.flushAll()
  log.forget('one')
  await log.kick('two', 'again')
  assert.equal(kinds(sent.two).length, 2)
  assert.deepEqual(waiting(dir), [])
})

test('a failed send waits, a refused one is let go, and a missing add-on is left alone', async (t) => {
  const dir = folder(t)
  let now = 1_800_000_000_000
  let status = 503
  let tries = 0
  const log = new PerformanceLog(dir, 'HQ', true, () => now)
  log.connect('one', async () => {
    tries++
    if (status) throw new GatewayHttpError(status)
  })
  const again = async (ms: number) => {
    now += ms
    await log.kick('one', 'test')
  }
  log.record('one', 'note.a', { m: 'x' })
  await settle()
  tries = 0
  let writable = false
  log.connect(
    'one',
    async () => {
      tries++
      if (status) throw new GatewayHttpError(status)
    },
    () => writable,
  )
  await again(31_000)
  assert.equal(tries, 0, 'a read-only gateway is sent nothing')
  writable = true
  await again(0)
  assert.equal(tries, 1)
  await again(1000)
  assert.equal(tries, 1, 'the second try waits longer')
  status = 404
  await again(3_600_000)
  await again(3_600_000)
  assert.equal(tries, 2, 'no add-on: not asked again for six hours')
  assert.equal(waiting(dir).length, 1)
  status = 422
  await again(6 * 3_600_000)
  assert.deepEqual([tries, waiting(dir)], [3, []])
})

test('turning it off deletes what was waiting and records nothing more', async (t) => {
  const dir = folder(t)
  const log = new PerformanceLog(dir, 'HQ', true, () => 1)
  log.note('one', 'call', 'sessions ok')
  log.flushAll()
  assert.equal(waiting(dir).length, 1)
  log.setEnabled(false)
  log.note('one', 'call', 'sessions ok')
  log.flushAll()
  assert.deepEqual(waiting(dir), [])
})

test('ids become the same short tags as on iPhone and paths lose their queries', () => {
  assert.equal(logTag('jasper-main'), logTag('jasper-main'))
  assert.match(logTag('jasper-main'), /^#[0-9a-f]{6}$/)
  assert.equal(logTag(''), '#-')
  const id = '20261027_101010_ab12cd'
  assert.equal(
    tagIds('session ' + id + ' opened with gpt-4o in 1200 ms'),
    'session ' + logTag(id) + ' opened with gpt-4o in 1200 ms',
  )
  assert.equal(
    logPath('/api/sessions/' + id + '/messages?q=private#x'),
    '/api/sessions/' + logTag(id) + '/messages',
  )
  assert.equal(logPath('/api/plugins/hermes-hq-browser/health'), '/api/plugins/hermes-hq-browser/health')
  assert.equal(logPath('/api/profiles/ivy-lee/memory'), '/api/profiles/' + logTag('ivy-lee') + '/memory')
  assert.equal(logPath('/api/skills/content?name=x'), '/api/skills/content')
  assert.equal(logPath('/api/files/My%20Notes'), '/api/files/' + logTag('My Notes'))
})

test('Detailed Logging adds request lines, and an error’s own words never leave with them', (t) => {
  const dir = folder(t)
  const app = new AppDiagnostics(dir, '2.0', 1, () => 1_800_000_000_000)
  const lines: [string, string, string?][] = []
  app.onLine = (...line) => {
    lines.push(line)
  }
  app.start()
  assert.deepEqual(app.settings(), { detailed: true, performance: false })
  const read = () => {
    app.files()
    return readFileSync(app.log, 'utf8')
  }
  app.trace('call', () => 'sessions ok in 12 ms', 'g1')
  app.error('send', Error('Could not post "dinner with Ivy at eight" token=fictional'), 'g1')
  assert.match(
    read(),
    /\[call\] sessions ok in 12 ms\n.*\[error\] send: Could not post "\[redacted\]" token=/,
  )
  assert(!read().includes('dinner'))
  assert.deepEqual(lines.slice(-2), [
    ['call', 'sessions ok in 12 ms', 'g1'],
    ['error', 'send failed', 'g1'],
  ])
  app.crash('Window crashed', 'oom while showing "dinner with Ivy"', 5)
  assert.deepEqual(lines.at(-1), ['crash', 'Window crashed · 2.0 · exit 5', undefined])
  app.saveSettings({ detailed: false, performance: false })
  let built = false
  app.trace('call', () => {
    built = true
    return 'never'
  })
  assert(!built && !read().includes('never'))
  const next = new AppDiagnostics(dir, '2.0')
  assert.deepEqual(next.settings(), { detailed: false, performance: false })
  assert(
    existsSync(join(dir, 'settings.json')) && !next.files().some((path) => path.endsWith('settings.json')),
  )
})

test('nothing is recorded for a gateway that has nowhere to keep it', (t) => {
  const dir = folder(t)
  const log = new PerformanceLog(dir, 'HQ', true, () => 1)
  log.note('claw', 'call', 'sessions ok')
  log.flushAll()
  log.exclude('claw')
  log.note('claw', 'call', 'sessions ok')
  log.flushAll()
  assert.deepEqual(waiting(dir), [])
})
