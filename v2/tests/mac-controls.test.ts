import assert from 'node:assert/strict'
import { test } from 'node:test'
import { migrateControls, publishControls, readControls } from '../src/shared/syncedControls'
import { adopt, outgoing } from '../src/sync'
import type { Preferences } from '../src/store'

function local(overrides: Partial<Preferences> = {}) {
  return {
    synced: ['settings'],
    theme: 'light',
    toolLayout: 'line',
    fileChanges: 'folded',
    appearance: { 'hqn.sessionStrip': false },
    memoOnRelease: true,
    keepSteps: true,
    skipIntroSplash: true,
    ...overrides,
  } as Preferences
}
test('legacy shortcut choices translate both ways, including Ask Every Time, clearing the project and archived destinations', () => {
  const before = local({
    newChatKey: { profile: 'summer', mode: 'session', project: 'studio', projectKey: '/Print' },
    askNewProject: false,
    hideChatIntro: true,
    hideChatTips: false,
  })
  const shared = publishControls(before)
  assert.deepEqual(shared, {
    'hqn.newChatAsksProject': false,
    'hqn.newChatKeyBot': 'summer',
    'hqn.newChatKeyMode': 'session',
    'hqn.newChatKeyProject': '/Print',
    'hqn.inAppTips': true,
    'hqn.introSplash': false,
  })
  assert.deepEqual(publishControls(local(readControls(shared))), shared)
  assert.deepEqual(
    readControls({
      'hqn.newChatKeyBot': 'ask',
      'hqn.newChatKeyMode': 'botChat',
      'hqn.newChatKeyProject': '',
    }),
    { newChatKey: { profile: '', mode: 'botChat' } },
  )
  assert.deepEqual(
    readControls({ 'hqn.newChatKeyBot': 'removed', 'hqn.newChatKeyProject': 'id:removed/gone' }),
    { newChatKey: { profile: 'removed', mode: 'session', projectKey: 'id:removed/gone' } },
  )
  assert.deepEqual(publishControls(local()), {})
  assert.deepEqual(outgoing(local({ ...before, synced: [] })), {})
})
test('incoming settings preserve local session tabs, launch, approvals and drafts and never overwrite concurrent edits', () => {
  const prefs = local({ hideChatIntro: false })
  const sent = outgoing(prefs)
  const other = local({
    newChatKey: { profile: 'archive', mode: 'session', projectKey: 'id:archive/a' },
    hideChatIntro: true,
    hideChatTips: true,
    askNewProject: true,
    appearance: {
      'hqn.fileBrowser': true,
      'hqn.theme.skin': 'portal',
      'hqn.sessionStrip': true,
      'hqn.attachmentLimitMb': 200,
      'hqn.shortcutDefaultBot': 'jasper',
    },
  })
  const remote = outgoing(other)
  assert.equal(Object.hasOwn(remote.settings!, 'hqn.sessionStrip'), false)
  assert.equal(Object.hasOwn(remote.settings!, 'hqn.attachmentLimitMb'), false)
  const changes = adopt(prefs, remote, sent)
  assert.equal(changes.hideChatIntro, true)
  assert.equal(changes.hideChatTips, true)
  assert.equal(changes.appearance?.['hqn.sessionStrip'], false)
  assert.equal(changes.appearance?.['hqn.fileBrowser'], true)
  for (const key of ['skipIntroSplash', 'approvalActions', 'openDraft', 'attachmentLimitMB'])
    assert.equal(Object.hasOwn(changes, key), false)
  assert.deepEqual(outgoing({ ...prefs, ...changes }), remote)
  assert.deepEqual(adopt({ ...prefs, hideChatTips: true }, remote, sent), {})
})
test('older v2 settings migrate once and prefer a newer explicit local choice', () => {
  const prefs = local({
    hideChatTips: true,
    appearance: {
      'hqn.inAppTips': true,
      'hqn.introSplash': false,
      'hqn.newChatKeyBot': 'jasper',
      'hqn.theme.chosen': 'picked',
    },
  })
  migrateControls(prefs)
  migrateControls(prefs)
  assert.equal(prefs.hideChatTips, true)
  assert.equal(prefs.hideChatIntro, true)
  assert.equal(prefs.newChatKey?.profile, 'jasper')
  assert.deepEqual(prefs.appearance, { 'hqn.theme.chosen': 'picked' })
})
