// Ported from Hermes Agent v1.1.0 (MIT), apps/desktop/electron/user-device/*.test.ts, with HQ's additions.
import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import nodeTest, { type TestContext } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { DEVICE_CANNOT_RUN, DEVICE_NOT_THIS, DEVICE_REFUSED, userDeviceAgentKey } from '../vendor/hermes/user-device'
import { GRANT_TTL_S, UserDeviceAuthority, type UserDeviceAuthorityDeps } from '../electron/userDevice/authority'
import { detectDeviceFacts, type DescriptorHost } from '../electron/userDevice/descriptor'
import { DEVICE_EXEC_CANCEL_EXIT, DEVICE_EXEC_TIMEOUT_EXIT, runDeviceExec, type DeviceExecSpec } from '../electron/userDevice/executor'
import { deviceExecEnv, findOnPath } from '../electron/userDevice/service'
import { readUserDeviceSettings, writeUserDeviceSettings } from '../electron/userDevice/settings'

// Only a Mac offers itself to a Bot elsewhere, and these run its shell.
const test = process.platform === 'win32' ? nodeTest.skip : nodeTest

const DEVICE = 'device-aaaa-1111'
const OTTO = { connectionId: 'studio', profile: 'otto' }
const IVY = { connectionId: 'cloud', profile: 'ivy' }
const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }
async function gone(pid: number) {
  for (let i = 0; i < 40 && alive(pid); i++) await wait(25)
  return !alive(pid)
}

function authority(overrides: Partial<UserDeviceAuthorityDeps> = {}) {
  let clock = 1_000_000
  const subject = new UserDeviceAuthority({
    deviceId: DEVICE, defaultMode: 'unset', now: () => clock, run: runDeviceExec, shell: () => '/bin/bash',
    execHost: () => ({ env: { PATH: process.env.PATH }, spawnCwd: process.cwd() }),
    agents: { [userDeviceAgentKey(OTTO)]: 'on' },
    ...overrides,
  })
  return { subject, advance: (ms: number) => { clock += ms } }
}
let next = 0
const ex = (grant: string, session_id = 's1', extra: Record<string, unknown> = {}) =>
  ({ command: 'echo ran', device_id: DEVICE, exec_id: 'x' + ++next, grant, session_id, ...extra })
const ask = (session_id = 's1') => ({ device_id: DEVICE, session_id, summary: 'ls', tool: 'terminal' })
function minted(subject: UserDeviceAuthority, session = 's1') {
  const answer = subject.authorize(ask(session), OTTO)
  if (!answer.ok || !answer.result.grant) throw Error('no grant minted')
  return answer.result.grant
}
const refused = (answer: { ok: boolean; code?: number }) => { assert.equal(answer.ok, false); assert.equal(answer.code, DEVICE_REFUSED) }

test('a command runs only with a grant minted for that Bot and chat', async () => {
  const { subject } = authority()
  const grant = minted(subject)
  assert.deepEqual(await subject.exec(ex(grant), OTTO), { ok: true, result: { exit_code: 0, output: 'ran\n', truncated: false } })
  refused(await subject.exec(ex(grant, 's2'), OTTO))
  refused(await subject.exec(ex('forged'), OTTO))
  refused(await subject.exec(ex(grant), { ...OTTO, profile: 'wren' }))
  refused(await subject.exec(ex(grant), { ...OTTO, connectionId: 'other' }))
  const other = await subject.exec({ ...ex(grant), device_id: 'someone-else' }, OTTO)
  assert.equal(!other.ok && other.code, DEVICE_NOT_THIS)
  assert.deepEqual(subject.release({ device_id: DEVICE, grant, session_id: 's2' }, OTTO), { ok: true, result: { released: false } })
  subject.release({ device_id: DEVICE, grant, session_id: 's1' }, OTTO)
  refused(await subject.exec(ex(grant), OTTO))
})

test('a Bot nobody answered for is refused by default', () => {
  const { subject } = authority({ agents: { [userDeviceAgentKey(IVY)]: 'off' } })
  assert.equal(subject.modeFor(OTTO), 'unset')
  assert.deepEqual(subject.authorize(ask(), OTTO), { ok: true, result: { denied: true, reason: 'not allowed yet' } })
  const allowed = subject.authorize(ask(), OTTO, true)
  assert.equal(allowed.ok && allowed.result.scope, 'session')
  assert.deepEqual(subject.authorize(ask(), IVY, true), { ok: true, result: { denied: true, reason: 'off' } }, 'Off wins over any claim')
})

test('grants end when they expire, when the Bot is turned off and when it is forgotten', async () => {
  const { subject, advance } = authority()
  let grant = minted(subject)
  advance(GRANT_TTL_S * 1000 + 1)
  refused(await subject.exec(ex(grant), OTTO))
  grant = minted(subject)
  subject.setMode(OTTO, 'off')
  refused(await subject.exec(ex(grant), OTTO))
  subject.setMode(OTTO, 'on')
  refused(await subject.exec(ex(grant), OTTO))
  grant = minted(subject)
  subject.replaceAgents({}, [userDeviceAgentKey(OTTO)])
  assert.equal(subject.modeFor(OTTO), 'unset')
  refused(await subject.exec(ex(grant), OTTO))
})

test('only the chat that started a command can cancel it, and a live id is never reused', async () => {
  const { subject } = authority()
  const grant = minted(subject)
  const pending = subject.exec(ex(grant, 's1', { command: 'sleep 30; echo never', exec_id: 'long' }), OTTO)
  refused(await subject.exec(ex(grant, 's1', { exec_id: 'long' }), OTTO))
  const cancel = (session_id: string) => subject.cancel({ device_id: DEVICE, exec_id: 'long', session_id }, OTTO)
  assert.deepEqual(cancel('s2'), { ok: true, result: { cancelled: false } })
  assert.deepEqual(cancel('s1'), { ok: true, result: { cancelled: true } })
  const answer = await pending
  assert.equal(answer.ok && answer.result.exit_code, DEVICE_EXEC_CANCEL_EXIT)
  assert.ok(answer.ok && !answer.result.output.includes('never'))
})

test('turning a Bot off kills the shell and its children, and leaves other Bots alone', async t => {
  const pids: number[] = []
  const { subject } = authority({ agents: { [userDeviceAgentKey(OTTO)]: 'on', [userDeviceAgentKey(IVY)]: 'on' } })
  t.after(() => subject.cancelAll())
  const dir = mkdtempSync(join(tmpdir(), 'hq-device-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const run = (agent: typeof OTTO, file: string) => {
    const answer = subject.authorize(ask(), agent)
    if (!answer.ok || !answer.result.grant) throw Error('no grant')
    return subject.exec(ex(answer.result.grant, 's1', { command: `sleep 30 & echo "$$ $!" > '${join(dir, file)}'; wait` }), agent)
  }
  const read = async (file: string) => {
    for (let i = 0; i < 80; i++) {
      try { const text = readFileSync(join(dir, file), 'utf8'); if (text.trim()) return text.trim().split(' ').map(Number) } catch { /* not yet */ }
      await wait(25)
    }
    throw Error('The command did not start.')
  }
  const mine = run(OTTO, 'otto'), other = run(IVY, 'ivy')
  const [shell, child] = await read('otto')
  pids.push(...await read('ivy'))
  subject.setMode(OTTO, 'off')
  const answer = await mine
  assert.equal(answer.ok && answer.result.exit_code, DEVICE_EXEC_CANCEL_EXIT)
  assert.ok(await gone(shell) && await gone(child))
  assert.ok(pids.every(alive))
  subject.cancelAll()
  await other
  for (const pid of pids) assert.ok(await gone(pid))
})

test('a job left in the background survives its command but not turning off or quitting', async t => {
  const { subject } = authority()
  t.after(() => subject.cancelAll())
  for (const stop of [() => subject.setMode(OTTO, 'off'), () => subject.cancelAll(), () => subject.suspendMachine('studio')]) {
    subject.setMode(OTTO, 'on')
    const answer = await subject.exec(ex(minted(subject), 's1', { command: 'sleep 30 & echo $!' }), OTTO)
    const pid = Number(answer.ok && answer.result.output)
    assert.ok(pid > 0 && alive(pid))
    stop()
    assert.ok(await gone(pid))
  }
})

test('read-only access revokes grants and keeps the answer', async () => {
  const { subject } = authority()
  const grant = minted(subject)
  subject.suspendMachine('cloud')
  assert.equal((await subject.exec(ex(grant), OTTO)).ok, true)
  subject.suspendMachine('studio')
  refused(await subject.exec(ex(grant), OTTO))
  assert.equal(subject.modeFor(OTTO), 'on')
})

test('time limits are bounded and a missing shell is reported', async () => {
  const limits: number[] = []
  const run = (spec: DeviceExecSpec) => {
    limits.push(spec.timeoutMs)
    return { done: Promise.resolve({ output: '', exit_code: 0, truncated: false }), cancel() {}, groupAlive: () => false, killGroup() {} }
  }
  const { subject } = authority({ run })
  const grant = minted(subject)
  for (const timeout_s of [undefined, 0, -5, 60, 1e9]) await subject.exec(ex(grant, 's1', { timeout_s }), OTTO)
  assert.deepEqual(limits, [180_000, 180_000, 1000, 60_000, 86_400_000])
  const bare = authority({ shell: () => null }).subject
  const answer = await bare.exec(ex(minted(bare)), OTTO)
  assert.equal(!answer.ok && answer.code, DEVICE_CANNOT_RUN)
})

const base = { env: { PATH: process.env.PATH }, login: false, shell: '/bin/bash', spawnCwd: process.cwd(), timeoutMs: 10_000 }
test('commands return combined output, exit code, input and folder', async () => {
  const mixed = await runDeviceExec({ ...base, command: 'echo out; echo err >&2; exit 3' }).done
  assert.equal(mixed.exit_code, 3)
  assert.match(mixed.output, /out\n/)
  assert.match(mixed.output, /err\n/)
  assert.deepEqual(await runDeviceExec({ ...base, command: 'pwd; cat', cwd: '/', stdin: 'hello\nworld' }).done,
    { exit_code: 0, output: '/\nhello\nworld', truncated: false })
  assert.equal((await runDeviceExec({ ...base, command: 'echo ran', cwd: "/missing/it's" }).done).exit_code, 126)
})
test('only the end of long output is kept', async () => {
  const { truncated, output } = await runDeviceExec({ ...base, command: 'seq 1 20000; echo END', outputCap: 1000 }).done
  assert.ok(truncated && Buffer.byteLength(output) <= 1000 && output.endsWith('20000\nEND\n'))
})
test('a timeout ends the whole tree', async () => {
  const started = Date.now()
  const outcome = await runDeviceExec({ ...base, command: '(sleep 5; echo leaked) & wait', timeoutMs: 300 }).done
  assert.equal(outcome.exit_code, DEVICE_EXEC_TIMEOUT_EXIT)
  assert.match(outcome.output, /timed out/)
  assert.ok(!outcome.output.includes('leaked') && Date.now() - started < 4000)
})

test('credentials and app settings never reach a command', async () => {
  const env = deviceExecEnv({
    PATH: '/usr/bin:/bin', HOME: '/Users/me', LANG: 'en_US.UTF-8', SAMPLE_API_KEY: 'x', AWS_ACCESS_KEY_ID: 'x', github_token: 'x', DB_PASSWORD: 'x',
    CLIENT_SECRET: 'x', KEY_PASSPHRASE: 'x', GOOGLE_APPLICATION_CREDENTIALS: 'x', HERMES_HOME: 'x', HQ_BOT_READ_ONLY: '1',
    npm_config_x: 'x', npm_package_name: 'x', ELECTRON_RUN_AS_NODE: '1',
  }, '/opt/tools/cua-driver')
  assert.deepEqual(env, { PATH: '/opt/tools:/usr/bin:/bin', HOME: '/Users/me', LANG: 'en_US.UTF-8' })
  process.env.HQ_TEST_ONLY_TOKEN = 'visible'
  try {
    const outcome = await runDeviceExec({ ...base, env: deviceExecEnv(process.env, null), command: 'env' }).done
    assert.ok(!outcome.output.includes('HQ_TEST_ONLY_TOKEN'))
  } finally { delete process.env.HQ_TEST_ONLY_TOKEN }
})

function host(overrides: Partial<DescriptorHost> = {}): DescriptorHost {
  return {
    appVersion: '2.0.0', arch: 'arm64', exists: file => file === '/bin/bash', findOnPath: () => null, hermesToolsDirs: [], home: '/Users/me',
    hostname: 'studio.example.com', readdir: () => [], release: '27.0.0', run: () => '27.1\n', tmpdir: '/tmp', username: 'me', ...overrides,
  }
}
test('the Mac is described from its own facts', () => {
  assert.deepEqual(detectDeviceFacts(host(), 'd'), {
    cuaDriver: null, shellExecutable: '/bin/bash',
    descriptor: { app_version: '2.0.0', arch: 'arm64', computer_use: false, cwd: '/Users/me', device_id: 'd', home: '/Users/me',
      hostname: 'studio.example.com', os: 'macos', os_version: 'macOS 27.1', shell: '/bin/bash', shell_available: true, temp_dir: '/tmp', username: 'me' },
  })
  assert.equal(detectDeviceFacts(host({ run: () => { throw Error('no') } }), 'd').descriptor.os_version, 'macOS (Darwin 27.0.0)')
  const bare = detectDeviceFacts(host({ exists: file => file === '/bin/sh' }), 'd')
  assert.equal(bare.shellExecutable, null)
  assert.equal(bare.descriptor.shell_available, false)
  assert.equal(detectDeviceFacts(host({ exists: () => false, findOnPath: name => name === 'bash' ? '/opt/bin/bash' : null }), 'd').shellExecutable, '/opt/bin/bash')
})
test('the newest driver Hermes installed wins over one on PATH', () => {
  const app = '/h/tools/cua-driver-0.52.0/CuaDriver.app/Contents/MacOS/cua-driver'
  const files = ['/bin/bash', '/h/tools/cua-driver-0.21.0/cua-driver', '/h/tools/cua-driver-0.52.0/cua-driver', app]
  const facts = detectDeviceFacts(host({
    exists: file => files.includes(file), findOnPath: () => '/Users/me/.local/bin/cua-driver', hermesToolsDirs: ['/missing', '/h/tools'],
    readdir: dir => { if (dir === '/missing') throw Error('no'); return ['cua-driver-0.21.0', 'cua-driver-0.52.0', 'git'] },
  }), 'd')
  assert.equal(facts.cuaDriver, app)
  assert.equal(facts.descriptor.computer_use, true)
  assert.equal(detectDeviceFacts(host({ findOnPath: name => name === 'cua-driver' ? '/opt/cua-driver' : null }), 'd').cuaDriver, '/opt/cua-driver')
  assert.equal(findOnPath('bash', '/missing:/bin'), '/bin/bash')
  assert.equal(findOnPath('bash', 'bin:.'), null)
})

function folder(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'hq-device-'))
  t.after(() => { chmodSync(dir, 0o700); rmSync(dir, { recursive: true, force: true }) })
  return { dir, file: join(dir, 'user-device.json') }
}
test('settings are private, whole and keep only real answers', t => {
  const { dir, file } = folder(t)
  const first = readUserDeviceSettings(file)
  assert.deepEqual(first.agents, {})
  assert.deepEqual(readdirSync(dir), [], 'Reading writes nothing')
  writeFileSync(file, '{}', { mode: 0o644 })
  const key = userDeviceAgentKey(OTTO)
  writeUserDeviceSettings(file, { ...first, agents: { [key]: 'on' }, targets: { studio: 'digest' } })
  assert.equal(statSync(file).mode & 0o777, 0o600)
  assert.deepEqual(readdirSync(dir), ['user-device.json'])
  assert.deepEqual(readUserDeviceSettings(file), { agents: { [key]: 'on' }, deviceId: first.deviceId, targets: { studio: 'digest' } })
  writeFileSync(file, JSON.stringify({ deviceId: first.deviceId, agents: {
    [key]: 'always', [userDeviceAgentKey(IVY)]: 'off', plain: 'on', '["studio",null]': 'on', '["studio", "wren"]': 'on', '["a","b","c"]': 'on',
  }, targets: [] }))
  assert.deepEqual(readUserDeviceSettings(file), { agents: { [userDeviceAgentKey(IVY)]: 'off' }, deviceId: first.deviceId, targets: {} })
  for (const broken of ['', '{"agents":', '[]', 'null']) {
    writeFileSync(file, broken)
    assert.deepEqual(readUserDeviceSettings(file).agents, {})
  }
  const before = readFileSync(file, 'utf8')
  chmodSync(dir, 0o500)
  assert.throws(() => writeUserDeviceSettings(file, first))
  assert.equal(readFileSync(file, 'utf8'), before, 'A failed write leaves the old file')
})
