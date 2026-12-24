import assert from 'node:assert/strict'
import test from 'node:test'
import type { Hermes } from '../electron/gateway'
import { extensionOperations } from '../electron/extensions'
import { pluginRefusal } from '../electron/pluginRefusal'
import { pluginManager } from '../electron/plugins'
import type { PluginsManageParams } from '../vendor/hermes/gateway-contract.generated'
import { JsonRpcGatewayError } from '../vendor/hermes/json-rpc-channel'

const profile = 'ivy'
const refuse = (message: string, code = 5026) => new JsonRpcGatewayError(message, { code })
const elsewhere = (action: string, which = "profile 'wren'") =>
  refuse(`Cannot ${action} plugin 'lamp' while it is running ${which} elsewhere. Turn it off for ${which} first, or pass --force.`)
const row = { key: 'lamp', name: 'lamp', version: '1', status: 'enabled', source: 'user', update_available: true, catalog_version: '2' }
function setup(answer: (q: PluginsManageParams) => unknown) {
  const calls: PluginsManageParams[] = []
  const hermes = {
    client: () => ({
      request: async (_: string, q: PluginsManageParams) => {
        if (q.action === 'list') return { plugins: [row] }
        calls.push(q)
        return answer(q)
      },
    }),
  } as unknown as Hermes
  const manage = pluginManager(hermes)
  const change = async (kind: 'remove' | 'update') =>
    confirm((await manage({ profile, action: 'prepare', key: 'lamp', change: kind })).token)
  const confirm = (token?: string) => manage({ profile, action: 'confirm', token: token! })
  return { calls, change, confirm, toggle: extensionOperations(hermes).pluginAction }
}
test('only the running-elsewhere refusal can be overridden, with the reason but not the command option', () => {
  assert.deepEqual(pluginRefusal(elsewhere('disable')), {
    elsewhere: true,
    reason: "Cannot disable plugin 'lamp' while it is running profile 'wren' elsewhere. Turn it off for profile 'wren' first.",
  })
  for (const which of ["profiles 'otto', 'wren'", "profile(s) 'wren'"])
    assert.equal(pluginRefusal(elsewhere('remove', which))?.elsewhere, true)
  assert.equal(pluginRefusal(refuse('This plugin is bundled.'))?.elsewhere, false)
  assert.equal(pluginRefusal(refuse('failed with token=abc123'))?.reason, 'failed with token=[redacted]')
  assert.equal(pluginRefusal(refuse('x'.repeat(900)))?.reason.length, 500)
  assert.equal(pluginRefusal(refuse('busy', 5000)), undefined)
  assert.equal(pluginRefusal(Error('closed')), undefined)
})
test('turning a plugin off sends force only after its refusal, and never to turn it on', async () => {
  const { calls, toggle } = setup((q) => {
    if (!q.enable && !q.force) throw elsewhere('disable')
    return { ok: true, plugin: { ...row, status: q.enable ? 'enabled' : 'disabled' } }
  })
  const { plugin } = await toggle({ profile, key: 'lamp' })
  const change = { action: 'toggle' as const, enable: false, revision: plugin.revision }
  const first = await toggle({ profile, key: 'lamp', change })
  assert.equal(first.refused?.elsewhere, true)
  assert.equal(first.plugin.enabled, true)
  const second = await toggle({ profile, key: 'lamp', change: { ...change, force: true } })
  assert.deepEqual([second.refused, second.plugin.enabled], [undefined, false])
  await toggle({ profile, key: 'lamp', change: { ...change, enable: true, force: true } })
  assert.deepEqual(calls.map((q) => q.force), [undefined, true, undefined])
})
test('a lost connection keeps the general message', async () => {
  const { toggle, change } = setup(() => { throw Error('closed by host.example.com') })
  const { plugin } = await toggle({ profile, key: 'lamp' })
  await assert.rejects(toggle({ profile, key: 'lamp', change: { action: 'toggle', enable: false, revision: plugin.revision } }), /did not confirm/)
  await assert.rejects(change('remove'), /could not confirm/)
})
test('uninstalling a plugin that runs elsewhere needs a second confirmation', async () => {
  const { calls, change, confirm } = setup((q) => {
    if (!q.force) throw elsewhere('remove')
    return { ok: true }
  })
  const refused = await change('remove')
  assert.deepEqual([refused.outcome, refused.confirm], ['review', 'Uninstall Anyway'])
  assert.match(refused.description, /'wren' elsewhere/)
  assert.equal((await confirm(refused.token)).outcome, 'done')
  assert.deepEqual(calls.map((q) => q.force), [undefined, true])
  await assert.rejects(confirm(refused.token), /Review/)
})
test('another refusal is explained and offers nothing further', async () => {
  const { change } = setup(() => { throw refuse('Bundled plugins stay installed.') })
  const report = await change('remove')
  assert.deepEqual([report.outcome, report.description, report.token], ['blocked', 'Bundled plugins stay installed.', undefined])
})
test('a caution scan can be overridden after its findings, a dangerous or unnamed verdict cannot', async () => {
  const blocked = (verdict?: string) => ({
    ok: false, scan_blocked: true, scan_verdict: verdict, scan_findings: [{ severity: 'medium', description: 'Reads the clipboard' }],
  })
  const caution = setup((q) => (q.force ? { ok: true } : blocked('caution')))
  const review = await caution.change('update')
  assert.deepEqual([review.confirm, review.lines], ['Update Anyway', ['medium · Reads the clipboard']])
  assert.equal((await caution.confirm(review.token)).outcome, 'done')
  assert.deepEqual(caution.calls.map((q) => q.force), [undefined, true])
  for (const verdict of ['dangerous', undefined]) {
    const report = await setup(() => blocked(verdict)).change('update')
    assert.deepEqual([report.outcome, report.token], ['blocked', undefined])
  }
  const still = setup(() => blocked('caution'))
  assert.equal((await still.confirm((await still.change('update')).token)).outcome, 'blocked')
})
