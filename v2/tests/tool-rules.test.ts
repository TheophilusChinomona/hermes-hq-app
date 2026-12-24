import assert from 'node:assert/strict'
import test from 'node:test'
import { safetyRules } from '../electron/safetyRules'
import { GatewayHttpError, type HttpRequest } from '../electron/gatewayHttp'
import { composeRule, ruleVerb, validRule, type RuleVerb } from '../src/shared/toolRules'
import { canOpenAgent } from '../src/shared/availability'
import { fieldLabel } from '../src/shared/agent'
import { allowsRead } from '../src/shared/readOnly'

type Row = Record<string, unknown>
const profile = 'ivy'
const defaults = { approvals: { tools: {}, shared_chat_always: true }, cron: { proactive: true }, privacy: { private_account_usage: false } }
function merge(into: Row, from: Row): Row {
  const out = { ...into }
  for (const [key, value] of Object.entries(from))
    out[key] = value && typeof value === 'object' && out[key] && typeof out[key] === 'object' ? merge(out[key] as Row, value as Row) : value
  return out
}
function fixture(tools: unknown = {}, known: Row | GatewayHttpError = defaults, keeps = true) {
  const state = { config: { approvals: { mode: 'manual', tools }, cron: { proactive: false } } as Row }
  const writes: HttpRequest[] = []
  const run = safetyRules(async (q) => {
    assert.equal(q.profile, profile)
    assert.equal(q.includeDefaultProfile, true)
    if (q.path === '/api/config/defaults') { if (known instanceof Error) throw known; return known }
    assert.equal(q.path, '/api/config')
    if (!q.method) return structuredClone(state.config)
    writes.push(q)
    if (keeps) state.config = merge(state.config, (q.body as { config: Row }).config)
    return { ok: true }
  }, () => 'mac')
  return { run, state, writes, read: () => run({ profile, action: 'read' }) }
}

test('the rule grammar matches Hermes', () => {
  for (const good of ['send_message', 'mcp_gmail_*', ' Send ', 'send_message(target=telegram:*)', 'mail(to=a (b) c)', 'x(y=)'])
    assert.equal(validRule(good), true, good)
  for (const bad of ['', '  ', 'send_message(', 'send_message()', 'send(target)', 'send(2x=a)', '(a=b)', ' (a=b)', 'a=b(c=d)', 'send(a=b) x', 'a)b'])
    assert.equal(validRule(bad), false, bad)
  assert.deepEqual([' Deny ', 'ASK', 'allow', 'block', true, null].map(ruleVerb), ['deny', 'ask', 'allow', undefined, undefined, undefined])
})
test('a new rule is checked before it can block every tool', () => {
  assert.equal(composeRule(' send_message '), 'send_message')
  assert.equal(composeRule('send_message', 'target', 'telegram:*'), 'send_message(target=telegram:*)')
  for (const [tool, arg, value] of [['', '', ''], ['two words', '', ''], ['send(', '', ''], ['send', 'target', ''], ['send', '', 'x'], ['send', '2x', 'x'], ['send', 'a', 'x\ny']])
    assert.throws(() => composeRule(tool, arg, value))
  assert(validRule(composeRule('mail', 'to', 'a (b)')))
})
test('saving sends only the changed rule and keeps the others', async () => {
  const { run, read, state, writes } = fixture({ 'mcp.mail.*': 'ask' })
  const { revision } = await read()
  const after = await run({ profile, action: 'rule', add: true, revision, key: 'mcp.mail.send', verb: 'deny' })
  assert.deepEqual([writes[0].method, writes[0].path, writes[0].body], ['PUT', '/api/config', { config: { approvals: { tools: { 'mcp.mail.send': 'deny' } } } }])
  assert.deepEqual(after.rules, [{ key: 'mcp.mail.*', verb: 'ask' }, { key: 'mcp.mail.send', verb: 'deny' }])
  assert.equal((state.config.approvals as Row).mode, 'manual')
})
test('a change elsewhere, a repeated rule and an unknown rule are not saved', async () => {
  const { run, read, state, writes } = fixture({ send_message: 'ask' })
  const { revision } = await read()
  await assert.rejects(run({ profile, action: 'rule', add: true, revision, key: 'Send_Message ', verb: 'allow' }), /already exists/)
  await assert.rejects(run({ profile, action: 'rule', revision, key: 'terminal', verb: 'allow' }), /changed/)
  await assert.rejects(run({ profile, action: 'rule', add: true, revision, key: 'terminal(', verb: 'deny' }), /Check the rule/)
  await assert.rejects(run({ profile, action: 'rule', revision, key: 'send_message', verb: 'off' as RuleVerb }), /Check the rule/)
  state.config = merge(state.config, { approvals: { tools: { send_message: 'deny' } } })
  await assert.rejects(run({ profile, action: 'rule', revision, key: 'send_message', verb: 'allow' }), /changed/)
  assert.equal(writes.length, 0)
})
test('a save Hermes did not keep is reported', async () => {
  const { run, read } = fixture({}, defaults, false)
  await assert.rejects(run({ profile, action: 'rule', add: true, revision: (await read()).revision, key: 'terminal', verb: 'deny' }), /did not confirm/)
})
test('unreadable rules are marked, and only a wrong verb can be fixed here', async () => {
  const { run, read } = fixture({ terminal: 'block', 'send(': 'deny' })
  const view = await read()
  assert.deepEqual(view.rules, [{ key: 'terminal', problem: 'verb' }, { key: 'send(', verb: 'deny', problem: 'rule' }])
  const fixed = await run({ profile, action: 'rule', revision: view.revision, key: 'terminal', verb: 'ask' })
  assert.equal(fixed.rules?.[0].problem, undefined)
  await assert.rejects(run({ profile, action: 'rule', revision: fixed.revision, key: 'send(', verb: 'allow' }), /Check the rule/)
  for (const tools of ['deny', ['terminal']]) {
    const list = fixture(tools)
    const bad = await list.read()
    assert.equal(bad.unreadable, true)
    await assert.rejects(list.run({ profile, action: 'rule', add: true, revision: bad.revision, key: 'terminal', verb: 'deny' }), /cannot save/)
    assert.equal(list.writes.length, 0)
  }
})
test('an older gateway offers no tool rules', async () => {
  for (const known of [{ approvals: { mode: 'manual' } }, new GatewayHttpError(404)]) {
    const { run, read, writes } = fixture({ terminal: 'deny' }, known)
    const view = await read()
    assert.equal(view.rules, undefined)
    assert.deepEqual(view.settings, {})
    await assert.rejects(run({ profile, action: 'rule', add: true, revision: view.revision, key: 'send', verb: 'deny' }), /cannot save/)
    await assert.rejects(run({ profile, action: 'setting', revision: view.revision, name: 'proactive', value: true }), /does not offer/)
    assert.equal(writes.length, 0)
  }
  await assert.rejects(fixture({}, new GatewayHttpError(0)).read())
})
test('sharing settings read their defaults and save one key', async () => {
  const { run, read, writes } = fixture()
  const view = await read()
  assert.deepEqual(view.settings, { proactive: false, sharedAlways: true, privateUsage: false, recall: 'shared' })
  const next = await run({ profile, action: 'setting', revision: view.revision, name: 'recall', value: 'sender' })
  assert.equal(next.settings.recall, 'sender')
  assert.deepEqual(writes[0].body, { config: { group_sessions: { recall_scope: 'sender' } } })
  await assert.rejects(run({ profile, action: 'setting', revision: next.revision, name: 'proactive', value: 'yes' as unknown as boolean }), /does not offer/)
})
test('the page opens for a remote Hermes and stays read-only when the gateway is', () => {
  const host = { platform: 'darwin', gatewayName: 'Studio' } as Parameters<typeof canOpenAgent>[0]
  assert.equal(canOpenAgent(host, 'system', 'safety'), true)
  assert.equal(allowsRead('safetyRules', { profile, action: 'read' }), true)
  assert.equal(allowsRead('safetyRules', { profile, action: 'rule' }), false)
  assert.equal(allowsRead('jobExtras', { profile, action: 'undo' }), false)
  assert.equal(fieldLabel('cron.proactive'), 'Suggest scheduled jobs')
})
