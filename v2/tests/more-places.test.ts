import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { readBuildNotes } from '../src/shared/buildNotes'
import { readBackup, writeBackup } from '../src/shared/backup'
import { startPlace } from '../src/shared/launchPlace'
import { artifactDetail, favoriteDetail, pinnedDetail, taskDetail } from '../src/shared/moreDetails'
import { placeOfPage, savedPage } from '../src/shared/pageIds'
import { isPluginPage, mergePages, pluginPageId, pluginRows } from '../src/shared/pluginPages'
import { createAction } from '../src/shared/quickActions'
import {
  inWindow,
  kanbanKey,
  nativeIds,
  pinChange,
  pinState,
  railAvailable,
  restorePins,
  saveRail,
  settingsPlaces,
  visibleRail,
} from '../src/shared/rail'
import type { HQTask } from '../src/shared/tasks'
import type { HostInfo } from '../src/shared/types'

const local = { gatewayName: 'test' } as HostInfo
const remote = { gatewayName: 'test', gatewayId: 'far' } as HostInfo
const claw = { ...local, engine: 'openclaw', nativeWorkspace: true } as HostInfo

test('setup pages open in this window on Hermes, with or without the companion app', () => {
  for (const id of Object.keys(settingsPlaces)) {
    assert.ok(nativeIds.includes(id), id)
    assert.ok(inWindow(id), id)
    assert.ok(railAvailable(id, local), id)
    assert.ok(railAvailable(id, remote), id)
    assert.equal(railAvailable(id, claw), false, id)
  }
  assert.deepEqual(visibleRail(saveRail({ order: ['bots', 'vault', 'webhooks'], hidden: [] }), local), [
    'bots',
    'vault',
    'webhooks',
  ])
  const phone = readBackup(
    JSON.stringify({ 'hqn.tabOrder': ['bots', 'page.passwords', 'page.shopping', 'more'] }),
    nativeIds,
  )
  assert.deepEqual(phone.destinations.nativePins, ['vault', 'shopping'])
})

test('plugin pages merge by name, keep their Bots in list order and leave GBrain to its own row', () => {
  const pages = pluginRows(
    mergePages(
      new Map(
        Object.entries({
          ivy: [
            { name: 'Wiki_Notes', label: 'Memory Wiki' },
            { name: 'hermes-hq-gbrain', label: 'GBrain' },
          ],
          otto: [
            { name: 'Wiki_Notes', label: 'Memory Wiki' },
            { name: 'charts', label: 'Charts' },
            { name: '../bad', label: 'Bad' },
          ],
          gone: [{ name: 'old', label: 'Old' }],
        }),
      ),
      ['otto', 'ivy'],
    ),
  )
  assert.deepEqual(pages, [
    { name: 'charts', label: 'Charts', profiles: ['otto'] },
    { name: 'Wiki_Notes', label: 'Memory Wiki', profiles: ['otto', 'ivy'] },
  ])
  const id = pluginPageId('Wiki_Notes')
  const host = { ...local, pluginPages: pages }
  const pins = saveRail({ order: ['bots', id, 'plugin-page.not/ok'], hidden: [] })
  assert.deepEqual(pins.nativePins, [id])
  assert.deepEqual(visibleRail(pins, host), ['bots', id])
  // The pin waits while its plugin is gone, and survives a backup with its exact spelling.
  assert.deepEqual(visibleRail(pins, local), ['bots'])
  assert.deepEqual(visibleRail(pins, { ...host, engine: 'openclaw' }), ['bots'])
  assert.deepEqual(readBackup(writeBackup(pins, nativeIds), nativeIds).destinations, pins)
  assert.equal(isPluginPage('plugin-page.'), false)
})

test('a page keeps the id iPhone saves, on Hermes and on OpenClaw', () => {
  for (const [page, place] of [
    ['kanban', 'board'],
    ['pinned', 'tiles'],
    ['passwords', 'vault'],
    ['usage', 'usage'],
    ['plugin-page.Wiki_Notes', 'plugin-page.Wiki_Notes'],
  ]) {
    assert.equal(placeOfPage(page, false), place)
    assert.equal(savedPage(place), page)
  }
  for (const [page, place] of [
    ['files', 'openclaw:files'],
    ['messaging', 'openclaw:channels'],
    ['command-center', 'openclaw:status'],
    ['openclaw-workboard', 'openclaw:workboard'],
  ]) {
    assert.equal(placeOfPage(page, true), place)
    assert.equal(savedPage(place), page)
  }
  assert.equal(placeOfPage('files', false), 'files')
  assert.equal(placeOfPage('board', false), 'board')
})

test('undoing a pin restores the exact order and leaves other preferences alone', () => {
  const before = {
    ...saveRail({ order: ['jobs', 'usage', 'bots', 'files'], hidden: ['files'] }),
    appearance: { [kanbanKey]: 'off', 'hqn.fileBrowser': true },
  }
  const state = pinState(before)
  for (const id of ['usage', 'files', 'webhooks', 'board']) {
    const changed = { ...before, ...pinChange(before, id) }
    assert.notDeepEqual(pinState(changed), state, id)
    const later = { ...changed, appearance: { ...changed.appearance, 'hqn.theme': 'paper' } }
    const undone = { ...later, ...restorePins(later, state) }
    assert.deepEqual(pinState(undone), state, id)
    assert.equal(undone.appearance?.['hqn.theme'], 'paper')
  }
})

test('More says how much is waiting, and nothing about an empty list', () => {
  const task = (due?: string, status = 'open') =>
    ({ id: 'a' + due + status, title: 'Proofs', status, due }) as HQTask
  const now = new Date('2026-05-04T23:30:00Z')
  assert.equal(
    taskDetail(
      [task('2026-05-05'), task('2026-05-04'), task('2026-05-05', 'done'), task()],
      'Europe/Paris',
      now,
    ),
    '1 due today',
  )
  assert.equal(taskDetail([task('2026-05-04'), task('2026-05-05')], 'UTC', now), '1 due today')
  assert.equal(taskDetail([task('2026-05-09'), task()], 'UTC', now), '2 open')
  assert.equal(taskDetail([task('2026-05-04', 'done')], 'UTC', now), undefined)
  const tiles = [
    createAction('memo', 'main', 'ivy'),
    createAction('section', 'main', ''),
    { ...createAction('talk', 'main', 'ivy'), gatewayId: 'far' },
  ]
  assert.equal(
    favoriteDetail(tiles, (a) => a.gatewayId !== 'far'),
    '1 saved',
  )
  assert.equal(
    favoriteDetail([tiles[1]], () => true),
    undefined,
  )
  assert.deepEqual(
    [pinnedDetail(0), pinnedDetail(3), artifactDetail(0), artifactDetail(1), artifactDetail(4)],
    [undefined, '3 pinned', undefined, '1 item', '4 items'],
  )
})

test('Last page reopens only a page HQ knows', () => {
  assert.equal(startPlace('last', 'board'), 'board')
  assert.equal(startPlace('last', 'sessions'), 'sessions')
  for (const value of ['skills', 'toString', 'nowhere', 4, undefined, null])
    assert.equal(startPlace('last', value), 'chat')
  assert.equal(startPlace('jobs', 'board'), 'jobs')
  assert.equal(startPlace('board', 'board'), 'chat')
  assert.equal(startPlace(undefined, 'board'), 'chat')
})

test('build notes are ordered by build, and a damaged one is left out', () => {
  const note = (build: string, extra: object = {}) => ({
    platform: 'mac',
    build,
    version: '2.0',
    summary: 'Sample',
    new: [{ title: 'One', detail: 'Two' }],
    test: ['Try it'],
    ...extra,
  })
  const notes = readBuildNotes([
    note('2.0.9'),
    note('2.0.10', { fixed: [{ title: 'Three' }, {}] }),
    note('2.0.11', { new: [] }),
    note('x'),
    note('2.1', { platform: 'ios' }),
    null,
  ])
  assert.deepEqual(
    notes.map((n) => n.build),
    ['2.0.10', '2.0.9'],
  )
  assert.deepEqual(
    notes[0].groups.map((g) => [g.name, g.changes.length]),
    [
      ['New features', 1],
      ['Fixed', 1],
    ],
  )
  assert.equal(readBuildNotes(Array.from({ length: 20 }, (_, i) => note(String(i + 1)))).length, 12)
  // Every Mac note in the repo must show up in the app.
  const files = readdirSync('release-notes').filter((name) => name.startsWith('mac-'))
  const raw = files.map((name) => JSON.parse(readFileSync('release-notes/' + name, 'utf8')))
  assert.equal(readBuildNotes(raw).length, Math.min(12, files.length))
})
