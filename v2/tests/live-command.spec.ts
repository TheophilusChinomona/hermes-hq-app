import { test, expect } from '@playwright/test'
import { execFile, spawn, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, realpath, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { strangers } from '../scripts/live-app'
import { contain, freePort, proveContained } from './support/contain'
import { close, liveGateway, remove, target, writes } from './support/live-gateway'

// The real command, `npm run test:live-chat`, through tsx, with a signed HQ.app
// from HQ_LIVE_APP. A sandbox leaves the fake gateway as its only destination,
// and is proven to before each launch.
const signed = process.env.HQ_LIVE_APP
test.skip(!signed, 'Set HQ_LIVE_APP to a signed HQ.app to test the real command.')
test.setTimeout(180000)

type Gateway = Awaited<ReturnType<typeof liveGateway>>
async function command(name: string, prepare: (gateway: Gateway) => void = () => {}, options: { broken?: boolean; onOutput?: (text: string) => void } = {}) {
  const gateway = await liveGateway('command-' + name)
  const { server, dir, port } = gateway
  const scratch = await realpath(await mkdtemp(join('/private/tmp', 'hq-command-')))
  try {
    const ports = [port, await freePort(), await freePort()]
    const sandbox = join(dir, 'sandbox.sb')
    await contain(sandbox, ports, [dir, scratch])
    const contained = await proveContained(sandbox, ports)
    expect(contained).toMatchObject({ fake: 'OPEN', leaks: [] })
    expect(contained.blocked).toBeGreaterThan(10)
    prepare(gateway)
    const env = { ...gateway.env, TMPDIR: scratch + '/', ELECTRON_DISABLE_SANDBOX: '1', HQ_LIVE_TEST_PORTS: ports.slice(1).join(','),
      NODE_OPTIONS: '--require ' + join(process.cwd(), 'tests/support/live-preload.cjs'), npm_config_cache: join(scratch, 'npm') } as Record<string, string>
    delete env.HQ_BOT_TEST_HOME
    if (options.broken) env.HQ_LIVE_TEST_BREAK = '1'
    const args = ['-f', sandbox, 'npm', 'run', 'test:live-chat', '--', '--app', signed!, ...Object.entries(target).map(([k, v]) => `--${k}=${v}`), '--owner-approved=' + target.session]
    let output = ''
    const code = await new Promise<number | null>((done) => {
      const child = spawn('/usr/bin/sandbox-exec', args, { env })
      for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => { output += data; options.onOutput?.(output) })
      child.on('close', done)
    })
    await writeFile(join(dir, 'output.txt'), output + `\nexit ${code}\n`)
    const { stdout: left } = await promisify(execFile)('/bin/ps', ['-axww', '-o', 'args='], { maxBuffer: 64_000_000 })
    expect(left).not.toContain(scratch)
    const sent = writes(server)
    await writeFile(join(dir, 'evidence.json'), JSON.stringify({ case: 'command-' + name, target, exit: code, contained, writes: sent, calls: server.calls }, null, 1))
    return { code, output, sent, calls: server.calls }
  } finally {
    close(server)
    console.log('Kept', dir)
  }
}
/** Runs `change` once the guard has fully proven the open chat. */
const afterOpen = (change: (gateway: Gateway) => void) => (gateway: Gateway) => {
  const answer = gateway.server.answer
  let done = false
  gateway.server.answer = (profile, method, params) => {
    const result = answer(profile, method, params)
    if (!done && profile === 'toast' && method === 'session.transcript' && params.limit === 1) {
      done = true
      change(gateway)
    }
    return result
  }
}

test('the command sends its three messages to the proven Bot only', async () => {
  const run = await command('allowed')
  expect(run.output).toContain('Live chat check passed.')
  expect(run.code).toBe(0)
  expect(run.output).toContain('Second HQ: none')
  expect(run.sent.map(({ profile, method, sid }) => [profile, method, sid])).toEqual(Array(3).fill(['toast', 'prompt.submit', 'toast-main']))
})
test('a missing Bot sends nothing', async () => {
  const run = await command('missing', ({ server }) => remove(server, 'toast'))
  expect(run.code).not.toBe(0)
  expect(run.output).toContain('STOPPED:')
  expect(run.sent).toEqual([])
})
test('a Bot deleted after its chat opened sends nothing', async () => {
  const run = await command('deleted', afterOpen(({ server }) => remove(server, 'toast')))
  expect(run.code).not.toBe(0)
  expect(run.output).toMatch(/STOPPED:.*missing/)
  expect(run.sent).toEqual([])
})
test('a conversation switched after its chat opened sends nothing', async () => {
  const run = await command('switched', afterOpen(({ server }) => {
    server.threads.set('toast-new', [...server.threads.get('toast-main')!])
    const answer = server.answer
    server.answer = (profile, method, params) => {
      const result = answer(profile, method, params) as any
      if (profile !== 'toast' || method !== 'session.list' || !params.title) return result
      return { ...result, sessions: result.sessions.map((s: object) => ({ ...s, id: 'toast-new', session_id: 'toast-new' })) }
    }
  }))
  expect(run.code).not.toBe(0)
  expect(run.output).toMatch(/STOPPED:.*conversation changed/)
  expect(run.sent).toEqual([])
})
test('an empty chat stops the run, as on real Hermes', async () => {
  const run = await command('empty', ({ server }) => { server.threads.set('toast-main', []) })
  expect(run.code).not.toBe(0)
  expect(run.output).toContain('STOPPED:')
  expect(run.sent).toEqual([])
})
test('when the guard cannot be installed, HQ closes and nothing is sent', async () => {
  const run = await command('not-installed', undefined, { broken: true })
  expect(run.code).toBe(3)
  expect(run.output).toMatch(/STOPPED: The guard was not installed, so HQ was closed:.*__name is not defined/)
  expect(run.output).toContain('the guard was never installed')
  expect(run.sent).toEqual([])
})
test('macOS reopening the test app starts nothing and fails the run', async () => {
  let copy = '', refused = false
  // Outside the sandbox, as macOS would. Only the refusing program can start.
  // The gateway waits here, so the reopen comes before the first message.
  const run = await command('reopened', afterOpen(() => {
    spawnSync('/usr/bin/open', ['-g', '-n', copy])
    for (let i = 0; i < 100 && !refused; i++) {
      refused = existsSync(join(copy, '../refused-launches.log'))
      spawnSync('/bin/sleep', ['0.05'])
    }
  }), { onOutput: (text) => { copy ||= text.match(/Test copy: (.*\.app)\n/)?.[1] ?? '' } })
  expect(refused).toBe(true)
  expect(run.code).toBe(3)
  const [, pid] = run.output.match(/Second HQ:.*macOS tried to reopen the test app and was refused: refused \S+ pid (\d+) parent 1/)!
  // If the process list caught it too, it was that same refusing program.
  for (const [, seen] of run.output.matchAll(/HQ process (\d+) was started outside/g)) expect(seen).toBe(pid)
  expect(run.output).not.toContain('Live chat check passed.')
  expect(run.sent).toEqual([])
})
test('a second process from the signed app is noticed', async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'hq-second-')))
  const original = join(dir, 'HQ.app'), program = join(original, 'Contents/MacOS/HQ')
  await mkdir(join(original, 'Contents/MacOS'), { recursive: true })
  await copyFile('/bin/sleep', program)
  await promisify(execFile)('/usr/bin/codesign', ['--force', '--sign', '-', program])
  const app = { original, bundle: join(dir, 'none.app'), refusals: join(dir, 'none.log') }
  expect(await strangers(app)).toEqual([])
  const other = spawn(program, ['30'])
  try {
    expect(await strangers(app, process.pid)).toEqual([])
    expect(await strangers(app, 1)).toEqual([expect.stringContaining(`HQ process ${other.pid} was started outside this run`)])
  } finally { other.kill() }
})