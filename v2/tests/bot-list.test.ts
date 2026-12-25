import assert from 'node:assert/strict'
import test from 'node:test'
import { editParams } from '../electron/profiles'
import { OpenClawProfiles } from '../electron/openClawProfiles'
import { AppGroups } from '../electron/appGroups'
import { SpringHold, springDelay } from '../src/shared/springHold'
import { pinnedTiles } from '../src/hq/pinned-model'
import { movedBlock, movedRows } from '../src/shared/botMoves'
import { chatLine, chatLines, chatLineTint, linePartsFor, lineStatus } from '../src/shared/chatLines'
import { toBot } from '../src/shared/identity'
import type { Bot } from '../src/shared/types'

const hub = 'hermes-bots'
const row = (name: string, meta: Record<string, unknown> = {}) =>
  ({ name, path: '', ui_meta: { [hub]: meta } }) as never
const meta = (params: ReturnType<typeof editParams>) => params.ui_meta![hub] as Record<string, unknown>

test('the default Bot starts pinned, and can then be unpinned, moved and hidden like any other', () => {
  const at = (m: Record<string, unknown>) => {
    const b = toBot(row('default', m))
    return [b.pinned, b.hidden, b.section]
  }
  assert.deepEqual(at({}), [true, false, 'Unassigned'])
  assert.deepEqual(at({ pinned: false, sectionName: 'Studio' }), [false, false, 'Studio'])
  assert.deepEqual(at({ hidden: true }), [true, true, 'Unassigned'])
  assert.equal(toBot(row('otto')).pinned, false)
  assert.equal(meta(editParams(row('default'), { hidden: true })).hidden, true)
  assert.equal(meta(editParams(row('default'), { pinned: false })).pinned, false)
  // Hiding leaves the pin and section alone, so the Bot comes back where it was.
  assert.deepEqual(
    meta(editParams(row('otto', { pinned: true, sectionName: 'Studio', later: 1 }), { hidden: true })),
    { pinned: true, sectionName: 'Studio', later: 1, hidden: true },
  )
})

test('a pin made on iPhone shows its own section here and goes back to it when unpinned', () => {
  const pinned = {
    pinned: true,
    sectionId: 'hermes-hq-pinned',
    sectionName: 'Pinned',
    pinnedFrom: { id: 'studio-1', name: 'Studio' },
  }
  assert.equal(toBot(row('ivy', pinned)).section, 'Studio')
  assert.equal(toBot(row('ivy', { ...pinned, pinnedFrom: null })).section, 'Unassigned')
  assert.deepEqual(meta(editParams(row('ivy', pinned), { pinned: false })), {
    pinned: false,
    sectionId: 'studio-1',
    sectionName: 'Studio',
    pinnedFrom: false,
  })
  assert.deepEqual(meta(editParams(row('ivy', { ...pinned, pinnedFrom: null }), { pinned: false })), {
    pinned: false,
    sectionId: null,
    sectionName: null,
    pinnedFrom: false,
  })
  assert.equal(
    meta(editParams(row('ivy', pinned), { section: 'Garden', pinned: false })).sectionName,
    'Garden',
  )
  assert.equal(meta(editParams(row('ivy', pinned), { section: 'Garden', pinned: false })).pinnedFrom, false)
})

test('a Bot filed under Pinned by hand reads as pinned, and one whose pin was undone does not', () => {
  const filed = { sectionId: 'hermes-hq-pinned', sectionName: 'Pinned' }
  assert.equal(toBot(row('ivy', filed)).pinned, true)
  assert.equal(toBot(row('ivy', { ...filed, pinnedFrom: false })).pinned, true)
  assert.equal(toBot(row('ivy', { ...filed, pinnedFrom: null })).pinned, false)
  assert.equal(toBot(row('ivy', { ...filed, pinnedFrom: { id: 'studio-1', name: 'Studio' } })).pinned, false)
  assert.equal(toBot(row('ivy', meta(editParams(row('ivy', filed), { pinned: false })))).pinned, false)
})

test('every pin is kept, in the saved order', () => {
  const bots = Array.from({ length: 9 }, (_, i) => ({ id: 'b' + i, pinned: i !== 4 }))
  assert.deepEqual(
    pinnedTiles(bots, true, (b) => b.id, ['b8', 'b1']).map((b) => b.id),
    ['b8', 'b1', 'b0', 'b2', 'b3', 'b5', 'b6', 'b7'],
  )
})

test('a move swaps one neighbour, stops at the ends and never disturbs rows it cannot see', () => {
  const shown = ['otto', 'herald', 'ivy']
  assert.deepEqual(movedBlock(shown, 'herald', -1), ['herald', 'otto', 'ivy'])
  assert.deepEqual(movedBlock(shown, 'herald', 1), ['otto', 'ivy', 'herald'])
  assert.equal(movedBlock(shown, 'otto', -1), undefined)
  assert.equal(movedBlock(shown, 'ivy', 1), undefined)
  assert.equal(movedBlock(shown, 'wren', 1), undefined)
  // Wren sits in another section, juno is on no list at all.
  const saved = ['otto', 'wren', 'herald', 'juno', 'ivy']
  assert.deepEqual(movedRows(saved, ['otto', 'wren', 'herald', 'ivy'], shown, ['otto', 'ivy', 'herald']), [
    'otto',
    'wren',
    'ivy',
    'juno',
    'herald',
  ])
  // The first move out of Recent activity keeps the order the person was looking at.
  assert.deepEqual(movedRows([], ['ivy', 'wren', 'otto'], ['ivy', 'otto'], ['otto', 'ivy']), [
    'otto',
    'wren',
    'ivy',
  ])
})

test('files open a row once after a hold, and only after leaving can they open it again', () => {
  const hold = new SpringHold()
  const key = JSON.stringify(['otto', 'side'])
  const other = JSON.stringify(['ivy', undefined])
  assert.equal(hold.over(key, 0), true)
  assert.equal(hold.over(key, 100), false)
  assert.equal(hold.due(springDelay - 2), undefined)
  assert.equal(hold.due(springDelay), key)
  hold.didOpen(key)
  assert.equal(hold.due(springDelay * 3), undefined)
  hold.over(undefined, 5000)
  assert.equal(hold.due(9000), undefined)
  hold.over(key, 9000)
  assert.equal(hold.due(9000 + springDelay), key)
  hold.over(other, 9600)
  assert.equal(hold.due(9000 + springDelay), undefined)
  assert.equal(hold.due(9600 + springDelay), other)
})

test('each line style draws its own marks, and an unknown one falls back to the first', () => {
  assert.equal(chatLines.length, 9)
  assert.equal(chatLine('metro'), 'branch')
  assert.equal(chatLine(undefined), 'branch')
  const at = { height: 30, first: false, last: false, more: false, status: 'quiet' as const }
  const drawings = chatLines.map(([style]) => JSON.stringify(linePartsFor({ ...at, style })))
  assert.equal(drawings.at(-1), '[]')
  // Dividers use Line's trunk; the rules between rows are CSS.
  assert.equal(new Set(drawings).size, 8)
  for (const [style] of chatLines)
    for (const more of [false, true])
      for (const last of [false, true])
        for (const height of [18, 30, 60])
          assert.doesNotMatch(
            JSON.stringify(linePartsFor({ ...at, style, more, last, height })),
            /NaN|null|Infinity/,
          )
  const branch = (last: boolean) => linePartsFor({ ...at, style: 'branch', last })[0].d!
  assert.match(branch(false), /V30M/)
  assert.doesNotMatch(branch(true), /V30/)
  assert.equal(linePartsFor({ ...at, style: 'arrows' }).length, 2)
  assert.equal(linePartsFor({ ...at, style: 'arrows', more: true }).length, 1)
  assert.equal(
    linePartsFor({ ...at, style: 'dots', status: lineStatus({ attention: true, unread: true }) }).filter(
      (p) => p.tone,
    ).length,
    2,
  )
  assert.deepEqual([{ running: true }, { unread: true }, {}].map(lineStatus), ['working', 'unread', 'quiet'])
})

test('the line takes the Bot’s face color, and the text color for a black or white face', () => {
  assert.equal(chatLineTint({ color: '#298CFF' }), '#298cff')
  assert.equal(chatLineTint({ color: '#000000' }), 'var(--text)')
  assert.equal(chatLineTint({ color: '#fcfcfc' }), 'var(--muted)')
  assert.equal(chatLineTint(), 'var(--muted)')
  assert.equal(chatLineTint({ color: '#298cff', head: { color: 'ink' } as never }), 'var(--text)')
})

test('a deleted Bot’s seat leaves its groups, and a gateway group that needs it keeps two members', async () => {
  const app = {
    id: 'app-room',
    name: 'Studio',
    fails: false,
    members: [{ name: 'otto' }, { name: 'ivy' }],
    syncRevision: 3,
    log: [],
  }
  const changed: string[][] = []
  const updates: { room_id: string; members: { profile: string }[] }[] = []
  const seats = (...ids: string[]) =>
    ids.map((profile) => ({ profile, member_id: 'seat-' + profile, handle: profile, display_name: profile }))
  let refreshed = 0,
    pair = true
  const groups: AppGroups = Object.assign(Object.create(AppGroups.prototype), {
    hosted: new Set<string>(),
    isApp: (id: string) => id === 'app-room',
    refresh: () => {
      refreshed++
    },
    hermes: {
      rpc: async (_: string, method: string, params: never) => {
        if (method === 'groups.list')
          return {
            rooms: [
              { room_id: 'three', revision: 4, members: seats('otto', 'ivy', 'wren') },
              ...(pair ? [{ room_id: 'pair', revision: 1, members: seats('otto', 'ivy') }] : []),
              { room_id: 'other', revision: 1, members: seats('ivy', 'wren') },
            ],
          }
        assert.equal(method, 'groups.members.update')
        updates.push(params)
        return {}
      },
    },
    repo: {
      pull: async () => [app],
      change: async (q: { modify: (r: typeof app) => typeof app }) => {
        if (app.fails) throw Error('This group changed.')
        changed.push(q.modify(app).members.map((m) => m.name))
      },
    },
  })
  // The pair still lists it, and the caller says so.
  assert.equal(await groups.forgetMember('otto'), false)
  assert.deepEqual(changed, [['ivy']])
  assert.deepEqual(
    updates.map((u) => [u.room_id, u.members.map((m) => m.profile)]),
    [['three', ['ivy', 'wren']]],
  )
  assert.equal(refreshed, 1)
  pair = false
  assert.equal(await groups.forgetMember('otto'), true)
  // One group that can't change never keeps the seat in the others.
  app.fails = true
  assert.equal(await groups.forgetMember('otto'), false)
  assert.equal(updates.length, 3)
})

test('OpenClaw’s first agent starts pinned, and unpinning or hiding it here lasts', () => {
  let saved: Record<string, object> = {}
  const profiles: OpenClawProfiles = Object.assign(Object.create(OpenClawProfiles.prototype), {
    originals: new Map(),
    file: {
      read: () => saved,
      save: (next: typeof saved) => {
        saved = next
      },
    },
  })
  const main = {
    id: 'main',
    name: 'Otto',
    primary: true,
    pinned: false,
    hidden: false,
    section: 'Unassigned',
  } as Bot
  assert.equal(profiles.apply([main])[0].pinned, true)
  profiles.edit('main', { pinned: false })
  profiles.edit('main', { hidden: true })
  assert.deepEqual(
    profiles.apply([main]).map((b) => [b.pinned, b.hidden]),
    [[false, true]],
  )
})
