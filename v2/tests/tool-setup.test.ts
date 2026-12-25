import test from 'node:test'
import assert from 'node:assert/strict'
import { computerUse, grantComputerUse, startToolSetup, toolJob, toolModels, toolOptions, toolSetupStatus } from '../electron/serviceSettings'
import { GatewayHttpError, type GatewayHttp, type HttpRequest } from '../electron/gatewayHttp'
import { allowsRead } from '../src/shared/readOnly'

const q = { profile: 'otto', name: 'video_gen' }
const provider = {
  name: 'FAL', is_active: true, badge: 'paid', tag: 'Many models', status: 'needs_setup', post_setup: 'fal',
  env_vars: [
    { key: 'FAL_KEY', prompt: 'FAL API key', url: 'https://keys.example.com/', is_set: false },
    { key: 'OTHER_KEY', url: 'http://keys.example.com/', is_set: true },
    { key: 'THIRD_KEY', url: 'javascript:alert(1)' },
  ],
}

test('a provider explains itself, and only secure key pages can open', async () => {
  const { providers: [full, old] } = await toolOptions(async () => ({ name: q.name, providers: [provider, { name: 'Local' }] }), q)
  assert.deepEqual([full.badge, full.tag, full.status, full.setup], ['paid', 'Many models', 'needs_setup', 'fal'])
  assert.deepEqual(full.keys.map((k) => [k.name, k.prompt, k.url]), [['FAL_KEY', 'FAL API key', 'https://keys.example.com/'], ['OTHER_KEY', '', ''], ['THIRD_KEY', '', '']])
  assert.deepEqual([old.badge, old.tag, old.setup, old.nous, old.keys], ['', '', '', false, []])
})

test('models carry speed, strengths, price and the default when Hermes sends them', async () => {
  const { models, standard } = await toolModels(async () => ({
    provider: 'FAL', current: 'a', default: 'b',
    models: [{ id: 'a', display: 'Sample A', speed: '40 s', strengths: 'Motion', price: '$0.10/s' }, { id: 'b' }],
  }), { ...q, provider: 'FAL' })
  assert.equal(standard, 'b')
  assert.deepEqual(models, [{ id: 'a', name: 'Sample A', about: '40 s · Motion · $0.10/s' }, { id: 'b', name: 'b', about: '' }])
})

test('installing sends the step Hermes named and follows only that run', async () => {
  const calls: HttpRequest[] = []
  let status: Record<string, unknown> = { running: true, pid: 7, lines: ['old', '=== tools-post-setup started now ===', 'Fetching'] }
  const http: GatewayHttp = async (r) => {
    calls.push(r)
    if (r.path.endsWith('/config')) return { name: q.name, providers: [provider, { name: 'Local' }] }
    return r.method === 'POST' ? { name: 'tools-post-setup', pid: 7 } : status
  }
  const setup = { ...q, provider: 'FAL', setup: 'fal' }
  const follow = async () => toolSetupStatus(http, { profile: 'otto', ...(await startToolSetup(http, setup)) })
  const first = await startToolSetup(http, setup)
  assert.deepEqual(calls.at(-1)?.body, { key: 'fal' })
  assert.deepEqual(await toolSetupStatus(http, { profile: 'otto', ...first }), { running: true, done: false, line: 'Fetching' })
  await assert.rejects(toolSetupStatus(http, { profile: 'ivy', ...first }), /Open this toolset again/)
  status = { running: false, exit_code: 1, pid: 7, lines: ['=== tools-post-setup started now ===', 'No space left'] }
  assert.deepEqual(await toolSetupStatus(http, { profile: 'otto', ...first }), { running: false, done: false, line: 'No space left' })
  status = { running: true, pid: 9 }
  await assert.rejects(follow(), /Another setup/)
  await assert.rejects(startToolSetup(http, { ...q, provider: 'Local', setup: 'fal' }), /changed/)
  assert.equal(allowsRead('startToolSetup', setup), false)
  assert.equal(allowsRead('grantComputerUse', { profile: 'otto' }), false)
})

test('computer use readiness is shown when reported and skipped on an older gateway', async () => {
  const mac = { platform: 'darwin', platform_supported: true, installed: true, version: 'driver 1.0', ready: false, can_grant: true,
    accessibility: true, screen_recording: false, checks: [{ label: 'Daemon', status: 'fail', message: 'Not running' }, { label: 'Binary', status: 'ok' }] }
  const posts: string[] = []
  const http = (value: object): GatewayHttp => async (r) => {
    if (r.method === 'POST') { posts.push(r.path); return { name: 'computer-use-grant', pid: 3 } }
    return { ...value }
  }
  const status = await computerUse(http(mac), { profile: 'otto' })
  assert.deepEqual([status?.accessibility, status?.screenRecording, status?.canGrant], [true, false, true])
  assert.deepEqual(status?.problems, ['Daemon: Not running'])
  const job = await grantComputerUse(http(mac), { profile: 'otto' })
  assert.deepEqual(job, { job: 'computer-use-grant', pid: 3 })
  assert.deepEqual(await toolJob(http({ running: true, pid: 3, lines: ['old', '=== computer-use-grant started now ===', 'Waiting'] }), { profile: 'otto', ...job }),
    { running: true, ok: false, line: 'Waiting' })
  await assert.rejects(toolJob(http({ running: true, pid: 4 }), { profile: 'otto', ...job }), /Another setup/)
  await assert.rejects(grantComputerUse(http({ ...mac, installed: false }), { profile: 'otto' }))
  await assert.rejects(grantComputerUse(http({ ...mac, platform: 'linux', can_grant: false }), { profile: 'otto' }))
  assert.equal(posts.length, 1)
  const old: GatewayHttp = async () => { throw new GatewayHttpError(404) }
  assert.equal(await computerUse(old, { profile: 'otto' }), undefined)
})
