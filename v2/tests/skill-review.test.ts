import assert from 'node:assert/strict'
import test from 'node:test'
import { GatewayHttpError, gatewayHttp, type GatewayHttp, type HttpRequest } from '../electron/gatewayHttp'
import type { Hermes } from '../electron/gateway'
import { skillInstallError, skillPreview, skillReview, skillScan, withdrawnSkills } from '../electron/skillReview'
import { allowsRead } from '../src/shared/readOnly'
import { JsonRpcGatewayError } from '../vendor/hermes/json-rpc-channel'

const lamp = {
  name: 'lamp', identifier: 'studio/tools/lamp', description: 'Turn a lamp on', source: 'github', trust_level: 'community',
  repo: 'studio/tools', tags: ['home', 7], skill_md: '# Lamp\r\n\u202eUse\u200b it.\n', files: ['SKILL.md', 'run.sh'],
}
test('a preview keeps the instructions as plain text without hidden characters', () => {
  const view = skillPreview(lamp)
  assert.equal(view.instructions, '# Lamp\nUse it.')
  assert.deepEqual([view.trust, view.files, view.tags], ['community', ['SKILL.md', 'run.sh'], ['home']])
  assert.throws(() => skillPreview({ ...lamp, identifier: '' }), /unique skill/)
})
test('scan findings are ordered by severity and an unknown policy is never read as allowed', () => {
  const scan = skillScan({
    policy: 'block', policy_reason: 'Blocked (community source + dangerous verdict, 3 findings).', findings: [
      { severity: 'low', category: 'big_file', file: 'a.bin', line: 0, description: 'Large file' },
      { severity: 'odd', category: 'x', file: 'c', line: 1, description: 'Odd' },
      { severity: 'critical', category: 'remote_code', file: 'run.sh', line: 4, description: 'Downloads and runs a script' },
    ],
  })
  assert.deepEqual(scan.findings.map((f) => [f.severity, f.category, f.place]), [
    ['critical', 'remote code', 'run.sh:4'], ['low', 'big file', 'a.bin'], ['odd', 'x', 'c:1'],
  ])
  assert.throws(() => skillScan({ findings: [] }), /not readable/)
})
function service(answer: (q: HttpRequest) => Record<string, unknown> | Error) {
  const calls: HttpRequest[] = []
  const http: GatewayHttp = async (q) => {
    calls.push(q)
    const result = answer(q)
    if (result instanceof Error) throw result
    return result
  }
  return { calls, run: skillReview(http, async () => {}) }
}
test('preview and scan name the Bot and the full identifier, and wait long enough', async () => {
  const { calls, run } = service((q) => (q.path.endsWith('/preview') ? lamp : { policy: 'allow' }))
  assert.equal((await run({ profile: 'ivy', action: 'preview', identifier: lamp.identifier })).preview?.name, 'lamp')
  assert.equal((await run({ profile: 'ivy', action: 'scan', identifier: lamp.identifier })).scan?.policy, 'allow')
  assert.deepEqual(calls.map((q) => [q.profile, q.path, q.query, q.timeout]), [
    ['ivy', '/api/skills/hub/preview', { identifier: lamp.identifier }, 45000],
    ['ivy', '/api/skills/hub/scan', { identifier: lamp.identifier }, 45000],
  ])
  await assert.rejects(run({ profile: 'ivy', action: 'preview', identifier: 'a\nb' }), /Marketplace/)
})
test('a revoked skill shows the gateway’s reason, an older gateway falls back, other failures surface', async () => {
  const at = (status: number, reason?: string) =>
    service(() => Object.assign(new GatewayHttpError(status), reason ? { reason: { message: reason } } : {})).run({ profile: 'ivy', action: 'preview', identifier: 'lamp' })
  assert.deepEqual(await at(409, "'lamp' is on the revoked skills list."), { refused: "'lamp' is on the revoked skills list." })
  for (const status of [404, 405]) assert.deepEqual(await at(status, 'Not Found'), {})
  await assert.rejects(at(502), /unavailable/)
  await assert.rejects(at(409), /busy/)
})
test('only a caller that asks receives the gateway’s own reason', async () => {
  const http = gatewayHttp({ client: () => ({}) } as unknown as Hermes, async () => Response.json({ detail: 'Withdrawn on purpose' }, { status: 409 }))
  const reason = async (explain: boolean) =>
    http({ profile: 'ivy', path: '/api/skills/hub/preview', explain }).then(() => assert.fail(), (e: GatewayHttpError) => [e.status, e.reason?.message])
  assert.deepEqual(await reason(true), [409, 'Withdrawn on purpose'])
  assert.deepEqual(await reason(false), [409, undefined])
})
const rows = [
  { name: 'lamp', enabled: false, provenance: 'hub', revoked: 'Revoked skill lamp. Remove it.' },
  { name: 'desk', enabled: false, provenance: 'agent', revoked: 'Revoked skill desk. Delete its folder.' },
  { name: 'calendar', enabled: true, provenance: 'hub' },
]
test('withdrawn skills are read only where the gateway reports them', () => {
  assert.deepEqual(withdrawnSkills({ items: rows }).map((s) => [s.name, s.hub]), [['lamp', true], ['desk', false]])
  assert.deepEqual(withdrawnSkills({ items: rows.map(({ revoked, ...row }) => row) }), [])
})
test('only a withdrawn hub skill is uninstalled here, and its result is awaited', async () => {
  let polls = 0
  let code = 0
  const { calls, run } = service((q) =>
    q.method === 'POST' ? { name: 'skills-uninstall' }
      : q.path === '/api/skills' ? { items: rows }
        : ++polls < 2 ? { running: true } : { running: false, exit_code: code, lines: ['folder is locked'] })
  assert.deepEqual(await run({ profile: 'ivy', action: 'remove', name: 'lamp' }), {})
  assert.equal(polls, 2)
  assert.deepEqual(calls.find((q) => q.method === 'POST')?.body, { name: 'lamp' })
  for (const name of ['desk', 'calendar'])
    await assert.rejects(run({ profile: 'ivy', action: 'remove', name }), /cannot be uninstalled/)
  code = 1
  await assert.rejects(run({ profile: 'ivy', action: 'remove', name: 'lamp' }), /folder is locked/)
  assert.equal(allowsRead('skillReview', { action: 'remove' }), false)
  assert.equal(allowsRead('skillReview', { action: 'scan' }), true)
})
test('a failed install keeps the installer’s last lines and masks keys', () => {
  const error = new JsonRpcGatewayError('see log', { code: 5031, data: { log: 'Scanning lamp\nNot installed: token=abc123\nUse a reviewed skill.' } } as never)
  assert.equal((skillInstallError(error) as Error).message, 'Scanning lamp\nNot installed: token=[redacted]\nUse a reviewed skill.')
  const plain = Error('offline')
  assert.equal(skillInstallError(plain), plain)
})
