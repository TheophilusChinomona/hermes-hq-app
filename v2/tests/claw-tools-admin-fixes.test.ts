import assert from 'node:assert/strict'
import test from 'node:test'
import { ClawAnalytics } from '../electron/claw/analytics'
import { schedule } from '../electron/claw/cron'
import { pretty, sensitive, sensitiveEnv, type Data } from '../electron/claw/fields'
import type { ClawWire } from '../electron/claw/page'
import { parseEnvironment, secretBody } from '../electron/claw/secrets'
import { OpenClawError } from '../src/shared/openClaw'
import { workbench } from './support/claw-tools'

const ok = () => ({ ok: true })

test('H-18: shared secret classifier protects non-suffix token/pat/cert/jwt/webhook keys without false positives', async () => {
  for (const key of [
    'API_TOKEN_V2',
    'GITHUB_TOKEN_OLD',
    'TOKEN_BACKUP',
    'TOKENBACKUP',
    'GITHUB_PAT',
    'NPM_PAT',
    'githubPat',
    'signingKey',
    'SIGNING_KEY',
    'clientCert',
    'jwt',
    'MY_JWT',
    'accessKey',
    'webhookUrl',
    'DB_PASS',
  ]) {
    assert.equal(sensitive(key), true, `expected sensitive(${key})`)
    assert.equal(sensitiveEnv(key), true, `expected sensitiveEnv(${key})`)
  }
  for (const key of [
    'SSH_KEY',
    'AUTH_URL',
    'OAUTH_CLIENT',
    'TLS_CERT',
    'SSL_CERTIFICATE',
    'PRIVATE_URL',
    'SIGNING_ID',
    'WEBHOOK_ENDPOINT',
  ]) {
    assert.equal(sensitiveEnv(key), true, `expected sensitiveEnv(${key})`)
  }
  for (const key of [
    'PATH',
    'PATCH',
    'PATTERN',
    'LOG_PATTERN',
    'COMPAT_MODE',
    'DISPATCH_URL',
    'BYPASS_CACHE',
    'BYPASS',
    'AUTHOR',
    'inputTokens',
    'outputTokens',
    'COLOR',
  ]) {
    assert.equal(sensitive(key), false, `unexpected sensitive(${key})`)
    assert.equal(sensitiveEnv(key), false, `unexpected sensitiveEnv(${key})`)
  }

  const scrubbed = pretty({
    API_TOKEN_V2: 'opaque-v2',
    GITHUB_PAT: 'opaque-pat',
    signingKey: 'opaque-sign',
    clientCert: 'opaque-cert',
    jwt: 'opaque-jwt',
    accessKey: 'opaque-access',
    webhookUrl: 'https://example.com/hook/opaque',
    PATH: '/usr/local/bin',
    BYPASS_CACHE: 'true',
    inputTokens: 42,
  })
  assert.doesNotMatch(scrubbed, /opaque-/)
  assert.match(scrubbed, /\/usr\/local\/bin/)
  assert.match(scrubbed, /42/)

  const revealed: string[] = []
  const a = workbench(
    {
      'config.get': () => ({
        hash: 'h1',
        sourceConfig: {
          env: {
            API_TOKEN_V2: 'opaque-token-v2',
            GITHUB_TOKEN_OLD: 'opaque-old',
            TOKEN_BACKUP: 'opaque-backup',
            GITHUB_PAT: 'opaque-gh-pat',
            NPM_PAT: 'opaque-npm-pat',
            signingKey: 'opaque-sign',
            clientCert: 'opaque-cert',
            jwt: 'opaque-jwt',
            accessKey: 'opaque-access',
            webhookUrl: 'https://example.com/opaque-hook',
            PATH: '/Users/me/bin',
            BYPASS_CACHE: '1',
            LOG_PATTERN: 'info',
          },
        },
      }),
    },
    {
      reveal: async (label, value) => {
        revealed.push(`${label}=${value}`)
      },
    },
  )
  const panel = await a.open('configuration')
  const actionLabels = a.actions(panel).map((x) => x.label)
  for (const blocked of [
    'API_TOKEN_V2',
    'GITHUB_TOKEN_OLD',
    'TOKEN_BACKUP',
    'GITHUB_PAT',
    'NPM_PAT',
    'signingKey',
    'clientCert',
    'jwt',
    'accessKey',
    'webhookUrl',
  ]) {
    assert.equal(actionLabels.includes('Show ' + blocked), false, `should not offer Show ${blocked}`)
  }
  assert.ok(actionLabels.includes('Show PATH'))
  assert.ok(actionLabels.includes('Show BYPASS_CACHE'))
  assert.ok(actionLabels.includes('Show LOG_PATTERN'))
  assert.doesNotMatch(JSON.stringify(panel), /opaque-/)
  await a.apply(panel, 'Show PATH')
  assert.deepEqual(revealed, ['PATH=/Users/me/bin'])
})

test('H-19: plugins.list items fallback works in change() guard and catalog detail()', async () => {
  let enabled = false
  const a = workbench({
    'plugins.list': () => ({
      items: [{ id: 'herald-plugin', name: 'Herald', catalogId: 'herald-cat', installed: true, enabled }],
    }),
    'plugins.setEnabled': (params) => {
      enabled = Boolean(params.enabled)
      return ok()
    },
    'plugins.catalog.browse': () => ({
      items: [
        {
          id: 'herald-cat',
          catalog: { name: 'Herald', latestVersion: '1.0.0' },
          local: { install: { pluginId: 'herald-plugin' } },
        },
      ],
    }),
    'plugins.catalog.categories': () => ({ categories: [] }),
    'plugins.catalog.get': () => ({ detail: { author: 'Example' } }),
    'plugins.inspect': () => ({ plugin: { id: 'herald-plugin' } }),
    'plugins.install': ok,
  })
  const manager = await a.open('pluginManager')
  const managed = await a.visit(manager, 'Manage Herald')
  await a.apply(managed, 'Enable plugin')
  assert.equal(enabled, true)
  assert.equal(a.sent('plugins.setEnabled').length, 1)

  const catalog = await a.visit(await a.open('pluginManager'), 'Browse catalog')
  const detail = await a.visit(catalog, 'Inspect Herald')
  assert.match(JSON.stringify(detail), /Installed/)
  assert.equal(a.actions(detail).some((x) => x.label === 'Install plugin'), false)
})

test('M-31: usageReport unions unpriced days, merges all daily sources, preserves activity, reads alias totals, and rejects agentScope all', async () => {
  const a = workbench({
    'sessions.usage': () => ({
      totals: { inputTokens: 120, outputTokens: 80, cost: 1.5 },
      aggregates: {
        daily: [
          { date: '2026-01-01', messages: 4, input: 100, output: 50 },
          { date: '2026-01-02', messages: 6, input: 20, output: 30 },
        ],
        costDaily: [
          { date: '2026-01-01', cost: 0.4 },
          { date: '2026-01-02', totalCost: 0.5 },
        ],
      },
    }),
    'usage.cost': () => ({
      totals: { cost: 2.25 },
      daily: [{ date: '2026-01-02', messages: 0, input: 999, totalCost: 0.75 }],
    }),
  })
  const page = await a.open('usageReport')
  const rows = page.groups.flatMap((g) => g.rows)
  assert.equal(rows.find((r) => r.title === 'Input and output')?.detail, '120 in · 80 out')
  assert.match(rows.find((r) => r.title === 'Estimated cost')?.detail ?? '', /2\.25/)
  assert.deepEqual(rows.find((r) => r.title === 'Daily totals')?.table?.rows, [
    ['2026-01-02', '50', '6', '$0.75'],
    ['2026-01-01', '150', '4', '$0.40'],
  ])

  // Empty usage.cost.daily must not suppress aggregates.costDaily prices.
  a.methods['usage.cost'] = () => ({ totals: { cost: 0.9 }, daily: [] })
  const emptyCostDaily = await a.open('usageReport')
  assert.deepEqual(
    emptyCostDaily.groups.flatMap((g) => g.rows).find((r) => r.title === 'Daily totals')?.table?.rows,
    [
      ['2026-01-02', '50', '6', '$0.50'],
      ['2026-01-01', '150', '4', '$0.40'],
    ],
  )

  a.methods['usage.cost'] = () => ({ agentScope: 'all', totals: { totalCost: 99 } })
  const scoped = await a.open('usageReport')
  const scopedRows = scoped.groups.flatMap((g) => g.rows)
  assert.match(JSON.stringify(scoped.groups), /different agent/)
  assert.equal(scopedRows.find((r) => r.title === 'Estimated cost')?.detail, '$1.50')
  assert.doesNotMatch(JSON.stringify(scoped.groups), /\$99\b/)
})

test('M-32 & M-33: analytics preserves non-prefixed session labels, lets usage.cost aliases override, and ignores fractional counters', async () => {
  const api = new ClawAnalytics()
  const wire: ClawWire = {
    epoch: 'first',
    valid: () => true,
    allows: (grant) => grant === 'read',
    supports: () => true,
    request: async (method) => {
      if (method === 'sessions.usage') {
        return {
          totals: { totalCost: 1.0, totalTokens: 100, input: 60, output: 40 },
          aggregates: {
            daily: [{ date: '2026-02-01', totalCost: 1.0, totalTokens: 100, input: 60, output: 40 }],
          },
          sessions: [
            { key: 'discord:channel:12345', agentId: 'otto', usage: { totalTokens: 50 } },
            { key: 'agent:otto:studio', agentId: 'otto', usage: { totalTokens: 50 } },
          ],
        }
      }
      if (method === 'usage.cost') {
        return {
          totals: { cost: 0.5, tokens: 120, inputTokens: 70, outputTokens: 50 },
          daily: [{ date: '2026-02-01', cost: 0.5, tokens: 120, inputTokens: 70, outputTokens: 50 }],
        }
      }
      return {}
    },
  }
  const report = await api.read(wire, {
    profile: 'otto',
    range: '30d',
    allAgents: false,
    utc: true,
    historical: false,
  })
  assert.deepEqual(
    report.sessions.map((s) => s.label),
    ['discord:channel:12345', 'studio'],
  )
  assert.equal(report.totals.cost, 0.5)
  assert.equal(report.totals.tokens, 120)
  assert.equal(report.totals.input, 70)
  assert.equal(report.totals.output, 50)
  assert.equal(report.daily[0].cost, 0.5)
  assert.equal(report.daily[0].tokens, 120)
  assert.equal(report.daily[0].input, 70)
  assert.equal(report.daily[0].output, 50)

  // Fractional integer counters in usage.cost must not overwrite valid integer counts.
  const fractionalWire: ClawWire = {
    epoch: 'second',
    valid: () => true,
    allows: (grant) => grant === 'read',
    supports: () => true,
    request: async (method) => {
      if (method === 'sessions.usage') {
        return {
          totals: { totalCost: 1.0, totalTokens: 100, input: 60, output: 40 },
          aggregates: {
            daily: [{ date: '2026-02-01', totalCost: 1.0, totalTokens: 100, input: 60, output: 40, messages: 4 }],
          },
        }
      }
      if (method === 'usage.cost') {
        return {
          totals: { cost: 0.4, tokens: 0.5, inputTokens: 12.2, outputTokens: 3.9 },
          daily: [{ date: '2026-02-01', cost: 0.4, tokens: 0.5, inputTokens: 12.2, outputTokens: 3.9, messages: 1.5 }],
        }
      }
      return {}
    },
  }
  const guarded = await api.read(fractionalWire, {
    profile: 'otto',
    range: '30d',
    allAgents: false,
    utc: true,
    historical: false,
  })
  assert.equal(guarded.totals.cost, 0.4)
  assert.equal(guarded.totals.tokens, 100)
  assert.equal(guarded.totals.input, 60)
  assert.equal(guarded.totals.output, 40)
  assert.equal(guarded.daily[0].cost, 0.4)
  assert.equal(guarded.daily[0].tokens, 100)
  assert.equal(guarded.daily[0].input, 60)
  assert.equal(guarded.daily[0].output, 40)
  assert.equal(guarded.daily[0].messages, 4)
})

test('M-34: library disables editing for non-utf8 and non-string/omitted support files while keeping genuine empty utf8 files editable', async () => {
  const entry = { skillId: 'ivy-skill', slug: 'ivy-skill', revision: 'v1', canEdit: true }
  const a = workbench({
    'skills.library.list': () => ({ entries: [entry] }),
    'skills.library.read': () => ({
      entry,
      content: 'Instructions',
      files: [
        { path: 'assets/logo.png', content: 'iVBORw0KGgo=', encoding: 'base64' },
        { path: 'refs/omitted.md', encoding: 'utf8' },
        { path: 'refs/null.md', content: null, encoding: 'utf8' },
        { path: 'refs/empty.md', content: '', encoding: 'utf8' },
        { path: 'refs/note.md', content: 'Plain note', encoding: 'utf8' },
      ],
    }),
    'skills.library.save': ok,
  })
  const page = await a.visit(await a.open('skillLibrary'), 'Open ivy-skill')
  const support = page.groups.find((g) => g.title === 'Support files')!.rows
  const binaryRow = support.find((r) => r.title.includes('logo.png'))!
  const omittedRow = support.find((r) => r.title.includes('omitted.md'))!
  const nullRow = support.find((r) => r.title.includes('null.md'))!
  const emptyRow = support.find((r) => r.title.includes('empty.md'))!
  const textRow = support.find((r) => r.title.includes('note.md'))!
  assert.match(binaryRow.title, /Non-text file \(base64\)/)
  assert.equal(binaryRow.body, 'Non-text content cannot be edited here.')
  assert.equal(binaryRow.actions?.some((x) => x.label === 'Edit file'), false)
  assert.match(omittedRow.title, /Content unavailable/)
  assert.equal(omittedRow.body, 'File content is unavailable and cannot be edited here.')
  assert.equal(omittedRow.actions?.some((x) => x.label === 'Edit file'), false)
  assert.match(nullRow.title, /Content unavailable/)
  assert.equal(nullRow.actions?.some((x) => x.label === 'Edit file'), false)
  assert.equal(emptyRow.body, 'Empty file')
  assert.equal(emptyRow.actions?.some((x) => x.label === 'Edit file'), true)
  assert.equal(textRow.actions?.some((x) => x.label === 'Edit file'), true)
})

test('M-35: mcp rejects dots in new server names, hides arg controls on dotted keys, and allows editing dotted command servers without args', async () => {
  const a = workbench({
    'config.get': () => ({
      hash: 'v1',
      sourceConfig: {
        mcp: {
          servers: {
            'legacy.server': { command: 'legacy-mcp', args: ['--serve'] },
            'plain.dotted': { command: 'plain-mcp' },
            clean: { command: 'clean-mcp', args: ['--serve'] },
          },
        },
      },
    }),
    'config.patch': ok,
  })
  const panel = await a.open('mcp')
  await assert.rejects(
    a.review(panel, 'Add command server', { name: 'my.server', target: 'mcp-bin' }),
    /letters, numbers, hyphens or underscores/,
  )
  const configured = panel.groups.find((g) => g.title === 'Configured servers')!.rows
  const dottedWithArgs = configured.find((r) => r.title === 'legacy.server')!
  assert.equal(dottedWithArgs.actions?.some((x) => x.label === 'Remove server'), false)
  assert.equal(dottedWithArgs.actions?.some((x) => x.label === 'Switch to HTTP'), false)
  assert.equal(dottedWithArgs.actions?.some((x) => x.label === 'Disable server'), true)
  const dottedEditFields = dottedWithArgs.actions!.find((x) => x.label === 'Edit server')!.fields
  assert.equal(dottedEditFields.some((f) => f.key === 'args' || f.key === 'mode'), false)
  await assert.rejects(
    a.review(panel, 'Edit server', { target: 'legacy-mcp-v2' }, 0),
    /dots cannot change command/,
  )

  const dottedNoArgs = configured.find((r) => r.title === 'plain.dotted')!
  assert.equal(
    dottedNoArgs.actions!.find((x) => x.label === 'Edit server')!.fields.some((f) => f.key === 'args' || f.key === 'mode'),
    false,
  )
  const updated = await a.apply(panel, 'Edit server', { target: 'plain-mcp-v2' }, 1)
  assert.deepEqual(JSON.parse(String(a.sent('config.patch')[0].raw)), {
    mcp: { servers: { 'plain.dotted': { command: 'plain-mcp-v2' } } },
  })
  assert.equal(a.sent('config.patch')[0].replacePaths, undefined)

  await a.apply(updated, 'Disable server', {}, 0)
  assert.deepEqual(JSON.parse(String(a.sent('config.patch')[1].raw)), {
    mcp: { servers: { 'legacy.server': { enabled: false } } },
  })
})

test('M-36 & L-18: cron clears tz explicitly on update and rejects impossible rolled-over dates', () => {
  assert.deepEqual(
    schedule({ schedule: '0 9 * * *', tz: '' }, { kind: 'cron', expr: '0 9 * * *', tz: 'America/Chicago' }),
    { kind: 'cron', expr: '0 9 * * *', tz: null },
  )
  assert.deepEqual(schedule({ schedule: '0 9 * * *', tz: '' }), { kind: 'cron', expr: '0 9 * * *' })
  assert.deepEqual(schedule({ schedule: '2028-02-29T09:00:00Z' }), {
    kind: 'at',
    at: '2028-02-29T09:00:00Z',
  })
  for (const invalid of ['2026-02-30T09:00:00Z', '2026-04-31T12:00:00Z', '2026-02-29T09:00:00+02:00']) {
    assert.throws(() => schedule({ schedule: invalid }))
  }
})

test('M-37: secrets allows non-secret PAT/PASS substrings and skills preserves .env case and empty/placeholder values', async () => {
  for (const name of ['PATH', 'COMPAT_MODE', 'LOG_PATTERN', 'DISPATCH_URL', 'BYPASS_CACHE']) {
    assert.equal(secretBody({ name, kind: 'env', value: 'ok' }).kind, 'env')
  }
  for (const name of ['GITHUB_PAT', 'NPM_PAT', 'DB_PASS']) {
    assert.throws(() => secretBody({ name, kind: 'env', value: 'secret-value' }), /protected/)
  }
  assert.deepEqual(
    parseEnvironment('PATH=/Users/me/bin\nBYPASS_CACHE=1\nGITHUB_PAT=ghp-example').map((e) => [e.name, e.kind]),
    [
      ['PATH', 'env'],
      ['BYPASS_CACHE', 'env'],
      ['GITHUB_PAT', 'secret'],
    ],
  )

  const revealed: string[] = []
  const sec = workbench(
    {
      'secrets.store.list': () => ({
        entries: [{ name: 'PATH', kind: 'env', value: '/Users/me/bin' }],
      }),
    },
    { reveal: async (k, v) => { revealed.push(`${k}=${v}`) } },
  )
  const secPanel = await sec.open('secrets')
  await sec.apply(secPanel, 'Show value')
  assert.deepEqual(revealed, ['PATH=/Users/me/bin'])

  // Simulate OpenClaw skills.update env merge behavior (trimmed empty deletes key).
  const storedEnv: Record<string, string> = { LOG_PATTERN: 'debug', KEEP: 'yes' }
  const skills = workbench({
    'skills.status': () => ({ skills: [{ name: 'Wren', skillKey: 'wren' }] }),
    'skills.update': (params) => {
      if (params.env && typeof params.env === 'object') {
        for (const [k, rawVal] of Object.entries(params.env as Record<string, string>)) {
          const name = k.trim()
          if (!name) continue
          const val = rawVal.trim()
          if (!val) delete storedEnv[name]
          else storedEnv[name] = val
        }
      }
      return ok()
    },
  })
  const detail = await skills.visit(await skills.open('skillManager'), 'Manage Wren')
  const env = 'http_proxy=http://proxy.example.com:8080\nno_proxy=localhost\nLOG_PATTERN=\nCOMPAT=changeme'
  await assert.rejects(skills.review(detail, 'Set environment', { env }), /remove saved variables/)
  await assert.rejects(
    skills.review(detail, 'Set environment', { env: 'LOG_PATTERN="   "' }),
    /remove saved variables/,
  )
  assert.equal(skills.sent('skills.update').length, 0)
  const review = await skills.review(detail, 'Set environment', { env, allowRemove: 'true' })
  assert.deepEqual(review.items.slice(1), [
    ['Remove variables with empty values', 'On'],
    ['http_proxy', 'Provided privately'],
    ['no_proxy', 'Provided privately'],
    ['LOG_PATTERN', 'Remove saved variable'],
    ['COMPAT', 'Provided privately'],
  ])
  await skills.confirm(detail, review.token)
  assert.deepEqual(skills.sent('skills.update')[0], {
    skillKey: 'wren',
    env: {
      http_proxy: 'http://proxy.example.com:8080',
      no_proxy: 'localhost',
      LOG_PATTERN: '',
      COMPAT: 'changeme',
    },
  })
  assert.deepEqual(storedEnv, {
    KEEP: 'yes',
    http_proxy: 'http://proxy.example.com:8080',
    no_proxy: 'localhost',
    COMPAT: 'changeme',
  })
})

test('M-38: profiles handles malformed pending GitHub sign-in without hiding recovery actions', async () => {
  const a = workbench({
    'users.self': () => ({ profile: { id: 'juno', displayName: 'Juno' } }),
    'users.github.status': () => ({
      personal: {
        state: 'connected',
        account: { login: 'juno-demo' },
        pending: { requestId: 'req-stale', userCode: 'bad!' },
      },
    }),
    'users.github.authorize.start': ok,
    'users.github.authorize.cancel': ok,
    'users.github.disconnect': ok,
  })
  const panel = await a.open('profile')
  const section = panel.groups.find((g) => g.title === 'GitHub · Personal account')
  assert.ok(section)
  const labels = section.rows[0].actions?.map((x) => x.label) ?? []
  assert.ok(labels.includes('Connect GitHub'))
  assert.ok(labels.includes('Cancel sign-in'))
  assert.ok(labels.includes('Disconnect GitHub'))
  assert.equal(labels.includes('Resume sign-in'), false)
  await a.apply(panel, 'Cancel sign-in')
  assert.deepEqual(a.sent('users.github.authorize.cancel'), [{ requestId: 'req-stale' }])
})

test('L-19: diagnostics live log tail resets file, cursor, and lines on wire epoch change', async () => {
  let step = 0
  const a = workbench({
    'logs.tail': () => {
      step++
      return {
        file: 'gateway.log',
        cursor: step * 10,
        lines: ['Entry ' + step],
      }
    },
  })
  const live = await a.visit(await a.open('diagnostics'), 'Follow logs')
  assert.equal(a.sent('logs.tail')[0].cursor, undefined)
  assert.match(JSON.stringify(live), /Entry 1/)
  const two = (await a.service.run({ action: 'refresh', page: live.id, profile: a.profile })).panel!
  assert.equal(a.sent('logs.tail')[1].cursor, 10)
  assert.match(JSON.stringify(two), /Entry 1/)
  assert.match(JSON.stringify(two), /Entry 2/)

  a.state.epoch = 'second'
  const three = (await a.service.run({ action: 'refresh', page: two.id, profile: a.profile })).panel!
  assert.equal(a.sent('logs.tail')[2].cursor, undefined)
  assert.match(JSON.stringify(three), /Entry 3/)
  assert.doesNotMatch(JSON.stringify(three), /Entry 1|Entry 2/)
})

test('L-20: audit fallback to audit.list reflects dropped message kind filter and hides unsupported option', async () => {
  const { audit } = await import('../electron/claw/audit')
  const { Page } = await import('../electron/claw/page')
  const makePage = (calls: Array<{ method: string; params: Data }>, advertiseActivity = true) =>
    new Page(
      'otto',
      {
        epoch: 'e1',
        valid: () => true,
        allows: () => true,
        supports: (m) => m === 'audit.list' || (advertiseActivity && m === 'audit.activity.list'),
        request: async (method, params) => {
          calls.push({ method, params })
          if (method === 'audit.activity.list') {
            throw Object.assign(Error('Unknown method'), { code: 'UNKNOWN_METHOD' })
          }
          return { items: [{ id: 'ev1', kind: 'tool_action', status: 'succeeded' }] }
        },
      },
      { approve: async () => {}, open: async () => {} },
      () => true,
    )

  const initialCalls: Array<{ method: string; params: Data }> = []
  const initialPage = makePage(initialCalls, false)
  await audit().draw(initialPage)
  const initialFilterRow = initialPage.groups.find((g) => g.title === 'Audit')!.rows[0]
  assert.equal(
    initialFilterRow.actions?.[0]?.fields?.[0]?.options?.some(([id]) => id === 'message'),
    false,
  )

  const advertisedUnavailableCalls: Array<{ method: string; params: Data }> = []
  const advertisedUnavailablePage = makePage(advertisedUnavailableCalls, true)
  await audit().draw(advertisedUnavailablePage)
  const advertisedFilterRow = advertisedUnavailablePage.groups.find((g) => g.title === 'Audit')!.rows[0]
  assert.equal(
    advertisedFilterRow.actions?.[0]?.fields?.[0]?.options?.some(([id]) => id === 'message'),
    false,
  )

  const calls: Array<{ method: string; params: Data }> = []
  const page = makePage(calls, true)
  await audit({ kind: 'message', status: 'succeeded' }).draw(page)
  const sentList = calls.find((c) => c.method === 'audit.list')!
  assert.equal('kind' in sentList.params, false)
  assert.equal(sentList.params.status, 'succeeded')
  const filterRow = page.groups.find((g) => g.title === 'Audit')!.rows[0]
  assert.equal(filterRow.detail, 'All kinds · succeeded · Message filtering requires audit.activity.list')
  assert.equal(filterRow.actions?.[0]?.fields?.[0]?.initial, 'all')
  assert.equal(
    filterRow.actions?.[0]?.fields?.[0]?.options?.some(([id]) => id === 'message'),
    false,
  )
})

test('skills.curator.status ignores retired INVALID_REQUEST/UNKNOWN_METHOD and still reports other failures', async () => {
  for (const code of ['INVALID_REQUEST', 'UNKNOWN_METHOD'] as const) {
    const a = workbench({
      'skills.status': () => ({ skills: [{ name: 'Wren', skillKey: 'wren' }] }),
      'skills.curator.status': () => {
        throw new OpenClawError(code, 'Skill curator methods are retired.')
      },
    })
    const panel = await a.open('skillManager')
    assert.equal(panel.groups.some((g) => g.title === 'Needs attention'), false, code)
    assert.equal(panel.groups.some((g) => g.title === 'Curator'), false, code)
    assert.equal(
      panel.groups.find((g) => g.title === 'Installed skills')?.rows.some((r) => r.title === 'Wren'),
      true,
      code,
    )
  }

  for (const code of ['REQUEST_FAILED', 'UNAUTHORIZED'] as const) {
    const a = workbench({
      'skills.status': () => ({ skills: [{ name: 'Wren', skillKey: 'wren' }] }),
      'skills.curator.status': () => {
        throw new OpenClawError(code, 'Curator failed.')
      },
    })
    const panel = await a.open('skillManager')
    const errors = panel.groups.find((g) => g.title === 'Needs attention')?.rows ?? []
    assert.equal(errors.some((r) => r.title.startsWith('Curator ·')), true, code)
  }
})
