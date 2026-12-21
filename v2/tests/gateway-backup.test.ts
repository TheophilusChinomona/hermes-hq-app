import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  exportConfig,
  fingerprint,
  placeholder,
  planConfig,
  readGatewayFile,
} from '../electron/backupRecords'
import { gatewayBackup } from '../electron/gatewayBackup'
import { allowsRead } from '../src/shared/readOnly'
import { record } from '../src/shared/identity'

const source = () => ({
  model: { provider: 'fixture', default: 'draft', api_key: 'private-main', api_key_env: 'DEMO_API_KEY' },
  mcp_servers: {
    notes: {
      command: 'notes',
      env: { DEPLOYMENT: 'private-env', VIA: '${REF_NAME}' },
      headers: { Accept: 'application/json', 'X-Billing': 'private-header' },
      args: [
        '--token',
        'private-flag',
        '--key=private-inline',
        '--x-api-key=private-alt',
        '--header=private-hdr',
        '-p=private-short',
        '--passphrase=private-p',
        '--access_token=private-t',
        'Authorization: private-h',
        'https://private-user:private-pass@example.invalid',
        'http://example.invalid/?session_id=private-query',
        '81fab1fa8dfb91bcfbd8',
      ],
    },
  },
  approvals: { mode: 'manual' },
  toolsets: ['work', 'web'],
  limits: { max_tokens: 1440 },
  password: 'private-login',
  misc: 'Message sk-examplefake12345678',
  display: { theme: 'light' },
  fallback_providers: [
    { name: 'work', provider: 'fixture', model: 'review', api_key: 'private-backup' },
    { name: 'fun', provider: 'demo', model: 'draft' },
  ],
})
test('exports replace credentials, headers, arguments and URL secrets but keep non-secret names and environment references', () => {
  const cfg = source()
  const out = exportConfig(cfg)
  assert.doesNotMatch(out, /private-|81fab1|examplefake/)
  assert.match(out, /DEMO_API_KEY/)
  assert.match(out, /REF_NAME/)
  const file = readGatewayFile(Buffer.from(out))
  assert.ok(JSON.stringify(file).includes(placeholder))
  assert.equal(record(file.limits).max_tokens, 1440)
  assert.deepEqual(planConfig(cfg, file, 'import').changes, [])
  assert.throws(() => readGatewayFile(Buffer.from('{"constructor":{"value":1}}')))
  assert.throws(() => readGatewayFile(Buffer.from('[]')))
  assert.throws(() => readGatewayFile(Buffer.alloc(2 * 1024 * 1024 + 1)))
  assert.throws(() => planConfig(cfg, { format: 'hq-bot.preferences' }, 'import'))
})
test('a reordered provider list carries each masked secret by identity and ignores credential moves', () => {
  const cfg = source()
  const list = [
    { ...cfg.fallback_providers[1] },
    { name: 'work', provider: 'fixture', model: 'studio', api_key: 'replaced' },
  ]
  const plan = planConfig(
    cfg,
    {
      fallback_providers: list,
      model: { provider: 'external', api_key: 'new' },
      display: { theme: 'dark' },
      accounts: { id: 'new' },
    },
    'import',
  )
  assert.equal(plan.changes.length, 2)
  assert.deepEqual(plan.config.fallback_providers, [list[0], { ...list[1], api_key: 'private-backup' }])
  assert.ok(!('model' in plan.config))
  assert.ok(!('accounts' in plan.config))
  assert.doesNotMatch(JSON.stringify(plan.changes), /private-|replaced/)
  assert.deepEqual(planConfig(cfg, { fallback_providers: [list[0]] }, 'import').changes, [])
  assert.deepEqual(
    planConfig(
      cfg,
      { fallback_providers: [{ ...list[1], base_url: 'https://elsewhere.invalid' }, list[0]] },
      'import',
    ).changes,
    [],
  )
  assert.deepEqual(
    planConfig(
      cfg,
      { mcp_servers: { notes: { command: 'other', env: { DEPLOYMENT: 'different' } } } },
      'import',
    ).changes,
    [],
  )
})
test('reset preview contains sparse defaults, excludes stored secrets, and reports removed tools', () => {
  const cfg = source()
  const plan = planConfig(
    cfg,
    {
      toolsets: [],
      display: { theme: 'system' },
      password: '',
      model: { api_key: '', default: 'studio' },
      mcp_servers: {},
      limits: { max_tokens: 1440 },
    },
    'defaults',
  )
  assert.deepEqual(plan.config, { toolsets: [], display: { theme: 'system' }, model: { default: 'studio' } })
  assert.deepEqual(plan.removeTools, ['work', 'web'])
  assert.ok(plan.sensitive.includes('toolsets'))
  assert.ok(plan.skipped)
  assert.doesNotMatch(JSON.stringify(plan), /private-/)
  assert.equal(fingerprint({ b: 1, a: 2 }), fingerprint({ a: 2, b: 1 }))
  for (const action of ['import', 'defaults', 'apply']) assert.ok(!allowsRead('gatewayBackup', { action }))
  assert.ok(allowsRead('gatewayBackup', { action: 'export' }))
})
test('gateway backup uses native files and single-use owner-bound reviews with stale checks, cancellation and separate removal approval', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'hq-gateway-backup-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const file = join(root, 'settings.json')
  const path = join(root, 'in.json')
  const cfg = source()
  const profile = 'jasper'
  const preview = { profile, action: 'import' as const }
  let id = 'account',
    writes = 0
  const run = gatewayBackup(
    async (q) => {
      assert.equal(q.profile, profile)
      if (q.path === '/api/config/defaults') return { display: { theme: 'light' } }
      assert.equal(q.path, '/api/config')
      if (q.method === 'GET') return cfg
      assert.equal(q.method, 'PUT')
      writes++
      Object.assign(cfg, record(q.body).config)
      return { ok: true }
    },
    () => id,
    { save: async () => file, pick: async () => path },
  )
  await run({ profile, action: 'export' })
  assert.doesNotMatch(await readFile(file, 'utf8'), /private-/)
  await symlink(file, path)
  await assert.rejects(run(preview))
  await rm(path)
  await writeFile(path, JSON.stringify({ password: 'different', toolsets: [], display: { theme: 'dark' } }))
  const stage = async () => {
    const { review } = await run(preview)
    assert.ok(review)
    assert.doesNotMatch(JSON.stringify(review), /different|private-/)
    return {
      profile,
      action: 'apply' as const,
      token: review.token,
      confirmToolRemoval: true,
      acceptSensitive: true,
    }
  }
  const first = await stage()
  await run({ ...first, action: 'discard' })
  await assert.rejects(run(first), /expired/)
  const other = await stage()
  id = 'another owner'
  await assert.rejects(run(other), /expired/)
  const stale = await stage()
  cfg.limits.max_tokens = 720
  await assert.rejects(run(stale), /changed/)
  const next = await stage()
  await assert.rejects(run({ ...next, confirmToolRemoval: false }), /removed/)
  await assert.rejects(run({ ...next, acceptSensitive: false }), /access/)
  assert.equal(writes, 0)
  await run(next)
  await assert.rejects(run(next), /expired/)
  assert.equal(writes, 1)
  assert.equal(cfg.password, 'private-login')
  assert.equal(cfg.display.theme, 'dark')
  assert.deepEqual(cfg.toolsets, [])
})
test('local Mac preferences files redirect clearly and three-asterisk placeholders are treated as omitted', () => {
  assert.throws(
    () => readGatewayFile(Buffer.from(JSON.stringify({ format: 'hq-bot.preferences', version: 1, preferences: {} }))),
    /local Mac preferences backup/,
  )
  const current = { custom: { note: 'kept-value' }, display: { theme: 'light' } }
  const plan = planConfig(current, { custom: { note: '***' }, display: { theme: 'dark' } }, 'import')
  assert.deepEqual(plan.config, { display: { theme: 'dark' } })
  assert.equal(plan.skipped, 1)
})
