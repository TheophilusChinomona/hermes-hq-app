import assert from 'node:assert/strict'
import test from 'node:test'
import { backupDefaults, backupLimit, chooseBackup, readBackup, writeBackup } from '../src/shared/backup'
import { clawPlaces } from '../src/shared/clawSections'

const native = ['quick-actions', 'artifacts', 'terminal']
function doc(preferences: unknown) {
  return JSON.stringify({ format: 'hq-bot.preferences', version: 1, preferences })
}

test('local settings export is allowlisted and reset excludes personal and account data', () => {
  const source = {
    ...backupDefaults,
    theme: 'dark' as const,
    keepSteps: false,
    toolLayout: 'bubbles' as const,
    compact: true,
    sidebarWidth: 333,
    pinned: ['hidden-bot'],
    last: 'private-profile',
    displayName: 'private-name',
    microphone: 'secret-device',
    draft: 'private-draft',
    snippets: [{ text: 'personal-prompt' }],
    key: 'private-api-key',
    tilePreviews: ['private-file'],
    inboxAlerts: { private: 123 },
    notifications: true,
    hardware: false,
  }
  const text = writeBackup(source, native)
  assert.doesNotMatch(text, /hidden-bot|private|secret|personal|notifications|hardware|snippets/)
  const preview = readBackup(text, native)
  assert.deepEqual(chooseBackup(source, preview, ['appearance']), {
    theme: 'dark',
    accent: 'bot',
    openLinksIn:'system',
    linkPreviews:true,
    showSteps: true,
    keepSteps: false,
    richCards: true,
    fileChanges: 'folded',
    readableThoughts: false,
    toolLayout: 'bubbles',
  })
  const restored = chooseBackup(source, readBackup(writeBackup(backupDefaults, native), native), [
    'appearance',
    'layout',
    'destinations',
  ])
  assert.deepEqual(restored, backupDefaults)
  assert.equal({ ...source, ...restored }.draft, 'private-draft')
})
test('old suggestion preferences are ignored without losing appearance or destinations', () => {
  const legacy = { ...backupDefaults, showSuggestions: true, workspacePins: ['jobs'] as const }
  const preview = readBackup(doc(legacy), native)
  assert.equal(preview.ignored, 1)
  assert.equal(preview.appearance.theme, 'system')
  assert.deepEqual(preview.destinations.workspacePins, ['jobs'])
  assert.ok(!Object.hasOwn(preview.appearance, 'showSuggestions'))
  assert.ok(!writeBackup({ ...legacy, workspacePins: ['jobs'] }, native).includes('showSuggestions'))
})
test('legacy Apple and Windows pins migrate in order while unknown IDs remain inert', () => {
  const input = JSON.stringify({
    pinnedDestinations: [
      'pinned',
      'tiles',
      'kanban',
      'board',
      'favorites',
      'quick-actions',
      'workspace',
      'future-tool',
      'jobs',
    ],
    workspace: 'artifacts',
  })
  const preview = readBackup(input, native)
  assert.deepEqual(preview.destinations, {
    workspacePins: ['tiles', 'board','quick-actions', 'jobs'],
    nativePins: ['artifacts'],
    railLayout:{order:['bots','tiles','board','quick-actions','artifacts','jobs'],hidden:[]},
    unavailablePins: ['future-tool'],
  })
  const selected = chooseBackup({ unavailablePins: ['earlier-tool'] }, preview, ['destinations'])
  const saved = readBackup(writeBackup({ ...backupDefaults, ...selected }, native), [
    ...native,
    'future-tool',
  ])
  assert.deepEqual(saved.destinations.unavailablePins, ['earlier-tool', 'future-tool'])
  assert(!saved.destinations.nativePins?.includes('future-tool'))
  assert.deepEqual(readBackup('["workspace","Tiles","Favorites"]', native).destinations, {
    workspacePins: ['board', 'tiles','quick-actions'],
  })
  assert.deepEqual(readBackup('["future-place"]', native).destinations, { unavailablePins: ['future-place'] })
  assert.deepEqual(readBackup('[]', native).destinations, { workspacePins: [] })
})
test('invalid backups cannot set permissions, arbitrary paths, unknown routes or malformed layouts', () => {
  for (const text of [
    'broken',
    'null',
    '{"pinned":["bot"]}',
    doc({ notifications: true }),
    doc({ theme: 'purple' }),
    doc({ toolLayout: 'arbitrary' }),
    doc({ keepSteps: 'yes' }),
    doc({ richCards: 'yes' }),
    doc({ readableThoughts: 'yes' }),
    doc({ fileChanges: 'upload' }),
    doc({ accent: 'url(secret)' }),
    doc({ sidebarWidth: 3000 }),
    doc({ compact: 1 }),
    doc({ workspacePins: ['../../../private'] }),
    doc({ nativePins: ['sk-fixture'] }),
    doc({ theme: 'light' }).replace('"version":1', '"version":4'),
    'a'.repeat(backupLimit + 1),
  ])
    assert.throws(() => readBackup(text, native))
  const preview = readBackup(
    doc({
      notifications: true,
      theme: 'dark',
      showBody: true,
      commandSend: true,
      avatar: 'data:example',
      hardware: false,
    }),
    native,
  )
  assert.equal(preview.ignored, 5)
  assert.deepEqual(chooseBackup({}, preview, ['appearance', 'layout', 'destinations']), { theme: 'dark' })
})
test('all OpenClaw iOS page IDs map to openclaw:* pins and gateway config files redirect cleanly', () => {
  const clawKeys = Object.keys(clawPlaces).filter((k) => k.startsWith('openclaw:'))
  assert.ok(clawKeys.length >= 24)
  const iosPins = clawKeys.map((k) => 'page.openclaw-' + k.slice(9))
  const preview = readBackup(JSON.stringify({ 'hqn.tabOrder': iosPins }), clawKeys)
  assert.deepEqual(preview.destinations.nativePins, clawKeys)
  assert.equal(preview.destinations.unavailablePins, undefined)
  assert.throws(
    () => readBackup(JSON.stringify({ model: { default: 'demo' }, approvals: { mode: 'manual' } }), native),
    /Gateway settings backup/,
  )
})
