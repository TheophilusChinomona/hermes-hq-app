import { test } from 'node:test'
import assert from 'node:assert/strict'
import { workbench } from './support/claw-tools'
import { wallpaper, clearBackgrounds } from '../src/shared/wallpaper'

const profile = 'main'
function gateway(file: Record<string, unknown> | undefined, extra = {}) {
  const state = { file, hash: 'one' }
  const a = workbench({
    'exec.approvals.get': () => ({
      ...state,
      exists: !!state.file,
      resolvedDefaults: { ask: 'on-miss' },
      ...extra,
    }),
    'exec.approvals.set': (q) => {
      state.file = q.file as Record<string, unknown>
      return { ok: true }
    },
  })
  return { a, state }
}
test('the chat’s approvals row saves only when to ask and keeps the rest of the file', async () => {
  const file = {
    version: 2,
    socket: { token: 'kept-private' },
    defaults: { security: 'allowlist', ask: 'always', custom: 1 },
    agents: { main: { allowlist: [{ pattern: 'ls' }] } },
  }
  const { a } = gateway(file)
  assert.deepEqual(await a.service.ask({ profile, action: 'read' }), { mode: 'always', canEdit: true })
  assert.deepEqual(await a.service.ask({ profile, action: 'set', mode: 'off' }), {
    mode: 'off',
    canEdit: true,
  })
  assert.deepEqual(a.sent('exec.approvals.set'), [
    { file: { ...file, defaults: { security: 'allowlist', ask: 'off', custom: 1 } }, baseHash: 'one' },
  ])
  assert.equal(a.state.approvals, 1)
  await a.service.ask({ profile, action: 'set', mode: 'off' })
  assert.equal(a.sent('exec.approvals.set').length, 1)
  await assert.rejects(a.service.ask({ profile, action: 'set', mode: 'never' as 'off' }), /Choose Off/)
  a.service.clear()
})
test('the policy needs this Mac’s approval, the file that was read, and admin access', async () => {
  const { a, state } = gateway({ defaults: {} })
  assert.equal((await a.service.ask({ profile, action: 'read' }))?.mode, 'on-miss')
  a.state.approve = false
  await assert.rejects(a.service.ask({ profile, action: 'set', mode: 'always' }), /cancelled/)
  a.state.approve = true
  const read = a.methods['exec.approvals.get']
  let n = 0
  a.methods['exec.approvals.get'] = (q) => {
    if (++n === 2) state.file = { defaults: { security: 'full' } }
    return read(q)
  }
  await assert.rejects(a.service.ask({ profile, action: 'set', mode: 'always' }), /rules changed/)
  a.state.writable = false
  assert.equal((await a.service.ask({ profile, action: 'read' }))?.canEdit, false)
  await assert.rejects(a.service.ask({ profile, action: 'set', mode: 'always' }), /permission|management/)
  a.state.admin = false
  const seen = await a.service.ask({ profile, action: 'read' })
  assert.ok(!seen?.canEdit && /admin scope/.test(seen!.note!))
  assert.equal(a.sent('exec.approvals.set').length, 0)
  delete a.methods['exec.approvals.get']
  assert.equal(await a.service.ask({ profile, action: 'read' }), undefined)
  a.service.clear()
})
test('contour lines are on until turned off, and give way to a background', () => {
  const drawn = (prefs: Parameters<typeof wallpaper>[0]) => wallpaper(prefs, 'chat', true).kind === 'lines'
  assert.ok(drawn({}))
  assert.ok(!drawn({ wallpapers: { lookLines: false } }))
  assert.ok(!drawn({ chatStyle: { background: 'dots' } }))
  assert.ok(!drawn({ wallpapers: { chat: { photo: 'one' } } }))
  assert.equal(clearBackgrounds(false, { lookLines: false, cards: 'glass' }).lookLines, undefined)
})
