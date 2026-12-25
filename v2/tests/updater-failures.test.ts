import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { updaterFailure, writeUpdaterFailure, updaterLogLimit } from '../electron/updaterFailures'

const secret = 'fictional-feed-token'
const url = `https://updates.example.com/${secret}/2.0.5?key=fictional#fragment`

test('failure records keep time, version, phase and only redacted error details', () => {
  const cause = Object.assign(new Error(`Download ${url} to /Users/me/Applications/HQ.app or C:\\Users\\me\\Downloads\\HQ.exe`), {
    domain: 'NSURLErrorDomain', code: -1005,
  })
  const error = Object.assign(new Error(`Failed ${url}`), {
    domain: 'SQRLUpdaterErrorDomain', code: 3, cause,
    underlyingError: new Error('file:///home/me/private/cache'),
    userInfo: { NSUnderlyingError: cause, secret: url },
    stack: url,
  })
  const record = updaterFailure('2.0.5', 'downloading', error, undefined, new Date('2026-01-02T03:04:05Z'))
  assert.equal(record.at, '2026-01-02T03:04:05.000Z')
  assert.equal(record.version, '2.0.5')
  assert.equal(record.phase, 'downloading')
  assert.equal(record.error.domain, 'SQRLUpdaterErrorDomain')
  assert.equal(record.error.code, 3)
  assert.equal(record.error.cause?.code, -1005)
  assert.equal(record.error.underlyingError?.message, '[url]')
  assert.equal(record.error.NSUnderlyingError?.domain, 'NSURLErrorDomain')
  const text = JSON.stringify(record)
  for (const value of [secret, 'key=fictional', 'fragment', '/Users/me', '/home/me', 'Downloads', 'stack', 'userInfo']) {
    assert.ok(!text.includes(value), value)
  }
})

test('message-only errors, unknown fields and cyclic underlying errors stay bounded', () => {
  const error: any = { domain: url, code: url, message: 'x'.repeat(10000) + url }
  error.cause = error
  const record = updaterFailure('2.0.5', 'checking', error, `fallback ${url}`)
  assert.equal(record.error.domain, '[url]')
  assert.equal(record.error.code, '[url]')
  assert.ok(JSON.stringify(record).length < 20000)
  assert.equal(updaterFailure('2', 'checking', undefined, 'message only').error.message, 'message only')
  assert.equal(updaterFailure('2', 'checking', 'thrown string').error.message, 'thrown string')
  assert.equal(updaterFailure('2', 'checking', new Error('ordinary')).error.domain, null)
  assert.equal(updaterFailure('2', 'checking', new Error('ordinary')).error.code, null)
})

test('local log is capped, private, parseable and unavailable logging never throws', () => {
  const directory = mkdtempSync(join(tmpdir(), 'hq-updater-log-'))
  const file = join(directory, 'updater-errors.jsonl')
  try {
    const record = updaterFailure('2.0.5', 'checking', new Error(`Failed ${url}`))
    for (let i = 0; i < 1000; i++) writeUpdaterFailure(directory, record)
    assert.ok(statSync(file).size <= updaterLogLimit)
    if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600)
    const lines = readFileSync(file, 'utf8').trim().split('\n').map(line => JSON.parse(line))
    assert.ok(lines.length > 1 && lines.length < 1000)
    assert.deepEqual(lines.at(-1), record)
    assert.ok(!readFileSync(file, 'utf8').includes(secret))
    writeFileSync(file, 'x'.repeat(updaterLogLimit + 1))
    writeUpdaterFailure(directory, record)
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), record)
    assert.doesNotThrow(() => writeUpdaterFailure(file, record))
    const huge = (depth: number): any => ({
      domain: String.fromCharCode(1).repeat(5000), code: String.fromCharCode(2).repeat(5000), message: String.fromCharCode(3).repeat(5000),
      ...(depth ? { cause: huge(depth - 1), underlyingError: huge(depth - 1) } : {}),
    })
    const bounded = updaterFailure('2.0.5', 'downloading', huge(4))
    assert.ok(Buffer.byteLength(JSON.stringify(bounded)) < updaterLogLimit)
    writeUpdaterFailure(directory, bounded)
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8').trim().split('\n').at(-1)!), bounded)
  } finally { rmSync(directory, { recursive: true, force: true }) }
})
