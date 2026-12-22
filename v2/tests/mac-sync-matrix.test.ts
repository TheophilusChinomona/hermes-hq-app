import assert from 'node:assert/strict'
import test from 'node:test'
import { reconcile, safePayload } from '../electron/sync'
import { adopt, outgoing } from '../src/sync'
import { accountKeys, hqSettingKeys, libraryKeys, type SyncData } from '../src/shared/sync'
import { migrateControls } from '../src/shared/syncedControls'
import { mappedPreferences, newClient } from './support/mapped-preferences'
import { commandKey, commandStars } from '../src/shared/commandFavorites'
import { modelKeys } from '../src/shared/modelPreferences'

for (const upgraded of [false, true]) {
  test(
    'QA20 round-trips every Mac preference, preserves iPhone and device-only values on ' +
      (upgraded ? 'upgrade' : 'first sync'),
    () => {
      const first = mappedPreferences(upgraded)
      migrateControls(first)
      const sent = outgoing(first)
      const settings = Object.keys(sent.settings!)
      assert.equal(settings.length, 59)
      const exact = new Set(settings.filter((k) => hqSettingKeys.has(k)))
      assert.deepEqual(
        [...hqSettingKeys].filter((k) => !exact.has(k)),
        ['hqn.theme.topEdge'],
      )
      for (const key of accountKeys) assert.equal(settings.filter((k) => k.startsWith(key)).length, 1, key)
      assert.deepEqual(new Set(Object.keys(sent.library!)), libraryKeys)
      const serialized = JSON.stringify(sent)
      assert.doesNotMatch(
        serialized,
        /attachmentLimit|sessionStrip|approvalActions|gatewaySpeech|my note|this Mac|favorite":true/,
      )
      const phone = { v: { s: 'iphone' }, at: 1 }
      const unknown = { v: { a: [{ s: 'future' }] }, at: 1 }
      const old = { v: 1, at: 1, data: { 'hqn.theme.topEdge': phone, 'hqn.future': unknown } }
      const reply: SyncData = {}
      for (const name of ['settings', 'library'] as const) {
        const { update } = reconcile(name, sent[name]!, undefined, name === 'settings' ? old : undefined, 10)
        assert.ok(update)
        const wire = update.data as Record<string, { v: Record<string, unknown> }>
        if (name === 'settings') {
          assert.deepEqual(wire['hqn.theme.topEdge'], phone)
          assert.deepEqual(wire['hqn.future'], unknown)
          for (const key of [modelKeys.presets, modelKeys.stars, modelKeys.recent, 'hqn.head.style'])
            assert.ok(wire[key].v.d, key)
          assert.ok(wire[commandKey].v.a)
          assert.ok(wire[modelKeys.folded].v.a)
        } else for (const key of libraryKeys) assert.ok(wire[key].v.d)
        reply[name] = safePayload(name, update.data, true)
      }
      const second = newClient()
      Object.assign(second, adopt(second, reply, outgoing(second)))
      assert.deepEqual(outgoing(second), reply)
      assert.equal(second.appearance['hqn.attachmentLimitMb'], undefined)
      assert.equal(second.appearance['hqn.sessionStrip'], false)
      assert.equal(second.appearance['hqn.usageBars'], 'used')
      assert.equal(second.approvalActions, false)
      assert.equal(second.gatewaySpeech, false)
      assert.deepEqual(commandStars(second.appearance[commandKey]), ['/status', '/model'])
      assert.deepEqual(outgoing(first), outgoing(mappedPreferences(false)))
      assert.equal(second.snippets[0].favorite, undefined)
      second.wordFixes = []
      second.appearance['hq.voice.memoSpeed'] = 0.75
      delete second.appearance['hqn.theme.highContrast']
      Object.assign(first, adopt(first, outgoing(second), sent))
      assert.deepEqual(outgoing(first), outgoing(second))
      assert.equal(first.snippets[0].favorite, true)
      assert.equal(first.appearance['hqn.attachmentLimitMb'], 17)
      assert.equal(first.appearance['hqn.sessionStrip'], true)
      assert.equal(first.appearance['hqn.theme.highContrast'], undefined)
      first.synced = []
      assert.deepEqual(outgoing(first), {})
      assert.deepEqual(adopt(first, reply, {}), {})
    },
  )
}

test('QA20 a native reset clears explicit Mac choices to their factory values, including a legacy hidden file list', () => {
  const before = mappedPreferences(false)
  const sent = outgoing(before)
  const reset = { ...before, ...adopt(before, { settings: {} }, sent) }
  assert.equal(reset.theme, 'system')
  assert.equal(reset.fileChanges, 'folded')
  assert.equal(reset.toolLayout, 'line')
  assert.equal(reset.keepSteps, true)
  assert.equal(reset.memoOnRelease, true)
  assert.equal(reset.newChatKey, undefined)
  assert.equal(reset.appearance['hqn.sessionStrip'], true)
  const hidden = {
    ...reset,
    ...adopt(reset, { settings: { 'hq.chat.showFileChanges': false } }, outgoing(reset)),
  }
  assert.equal(hidden.fileChanges, 'hidden')
  const shown = adopt(hidden, { settings: { 'hq.chat.showFileChanges': true } }, outgoing(hidden))
  assert.equal(shown.fileChanges, 'folded')
})
