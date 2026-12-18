import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import test from 'node:test'
import { PreferenceSync, reconcile } from '../electron/sync'
import { adopt, outgoing } from '../src/sync'
import { readQuickBoard } from '../src/shared/quickActions'
import { syncNames, syncPrefix } from '../src/shared/sync'
import type { Preferences } from '../src/store'
import type { GatewayClient } from '../vendor/hermes/node/gateway-client'

test('two independent clients converge across all shared libraries, relaunch, concurrent edits and removal', async (t) => {
  const cipher = {
    isEncryptionAvailable: () => true,
    encryptString: (v: string) => Buffer.from(v).reverse(),
    decryptString: (v: Buffer) => Buffer.from(v).reverse().toString(),
  }
  const meta: Record<string, any> = {},
    revisions: Record<string, number> = {}
  let writes = 0
  const gateway = {
    request: async (method: string, q: Record<string, any>) => {
      if (method === 'profiles.list')
        return structuredClone({
          profiles: [{ name: 'default', ui_meta: meta, ui_meta_revisions: revisions }],
        })
      assert.equal(method, 'profiles.configure')
      assert.equal(q.name, 'default')
      const [key] = Object.keys(q.ui_meta)
      const rev = revisions[key] ?? 0
      if (q.ui_meta_expected_revisions[key] !== rev)
        return { applied: { ui_meta_conflicts: { [key]: true } } }
      revisions[key] = rev + 1
      meta[key] = structuredClone(q.ui_meta[key])
      writes++
      return { applied: { ui_meta: true } }
    },
  } as unknown as GatewayClient
  function client(local: string) {
    const dir = mkdtempSync(join(tmpdir(), 'hq-client-'))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    const prefs = {
      synced: syncNames,
      theme: 'system',
      pinned: [],
      rowOrder: [],
      hiddenArtifacts: [],
      appearance: {},
      snippets: [],
      wordFixes: [],
      sessionPrefs: {},
      quickBoard: readQuickBoard(undefined),
      providerPrefs: {},
      toolLayout: 'line',
      fileChanges: 'folded',
      keepSteps: false,
      displayName: local,
      checkPlugins: local === 'North',
      draft: 'local draft',
      approvalActions: local === 'North',
      microphone: 'mic ' + local,
    } as unknown as Preferences
    const sync = async () => {
      const outgoingCopy = structuredClone(outgoing(prefs))
      const fresh = new PreferenceSync(
        dir,
        cipher,
        () => 'Fixture account',
        () => gateway,
      )
      const result = await fresh.perform({ data: outgoingCopy })
      Object.assign(prefs, adopt(prefs, result.data, outgoingCopy))
    }
    return { prefs, sync }
  }
  const a = client('North'),
    b = client('South')
  const id = 'aa300d7a-1c04-4444-a18c-a42ffdbce435'
  a.prefs.snippets = [
    { id, title: 'Summary', text: 'Three sentences', favorite: true, updated: 1735689600000 },
  ]
  a.prefs.wordFixes = [{ heard: 'Kerning', meant: 'Kern' }]
  a.prefs.theme = 'dark'
  a.prefs.pinned = ['jasper', 'atlas']
  a.prefs.appearance = { 'hqn.workingRing': true, 'hqn.thinkingDrive': 'calm' }
  a.prefs.hiddenArtifacts = [JSON.stringify(['jasper', '/example.pdf'])]
  a.prefs.sessionPrefs = { projectBots: { paper: 'jasper' }, sortBy: 'date' }
  a.prefs.quickBoard.pages.push({ id: 'paper', name: 'Paper' })
  a.prefs.providerPrefs = { hidden: ['local-model'] }
  await a.sync()
  await b.sync()
  assert.equal(b.prefs.snippets[0].text, 'Three sentences')
  assert.ok(!b.prefs.snippets[0].favorite)
  assert.equal(b.prefs.snippets[0].updated, a.prefs.snippets[0].updated)
  assert.deepEqual(outgoing(a.prefs), outgoing(b.prefs))
  assert.equal(b.prefs.checkPlugins, false)
  assert.equal(b.prefs.approvalActions, false)
  assert.equal(b.prefs.microphone, 'mic South')
  assert.doesNotMatch(
    JSON.stringify(meta),
    /North|South|local draft|approvalActions|favorite":true|checkPlugins/,
  )
  assert.deepEqual(Object.keys(meta).sort(), syncNames.map((n) => syncPrefix + n).sort())
  const snapshots = writes
  await a.sync()
  await b.sync()
  assert.equal(writes, snapshots)
  a.prefs.sessionPrefs = { ...a.prefs.sessionPrefs, projectBots: { paper: 'jasper', ink: 'atlas' } }
  b.prefs.sessionPrefs = { ...b.prefs.sessionPrefs, projectBots: { paper: 'atlas' } }
  b.prefs.appearance = { ...b.prefs.appearance, 'hqn.thinkingDrive': 'afterburner' }
  a.prefs.theme = 'light'
  a.prefs.wordFixes = []
  b.prefs.snippets[0].text = 'One sentence'
  await Promise.all([a.sync(), b.sync()])
  await a.sync()
  await b.sync()
  assert.deepEqual(outgoing(a.prefs), outgoing(b.prefs))
  assert.deepEqual(a.prefs.sessionPrefs.projectBots, { paper: 'atlas', ink: 'atlas' })
  assert.deepEqual(b.prefs.wordFixes, [])
  assert.equal(b.prefs.theme, 'light')
  assert.equal(a.prefs.appearance['hqn.thinkingDrive'], 'afterburner')
  assert.equal(a.prefs.snippets[0].text, 'One sentence')
  assert.equal(a.prefs.snippets[0].favorite, true)
})
test('removing a supported field drops only that field and preserves data from newer clients', () => {
  const prior = { sortBy: 'title', recentPreview: true }
  const remote = { v: 1, at: 3, data: { ...prior, futureLayout: 'timeline' } }
  const result = reconcile('sessions', { recentPreview: true }, prior, remote, 4)
  assert.deepEqual(result.update?.data, { recentPreview: true, futureLayout: 'timeline' })
  const next = reconcile('sessions', result.merged, result.merged, result.update, 5)
  assert.deepEqual(next.merged, result.merged)
  assert.equal(next.update, undefined)
})
