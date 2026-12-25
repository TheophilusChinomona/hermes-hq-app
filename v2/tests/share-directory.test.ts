import assert from 'node:assert/strict'
import test from 'node:test'
import { sharePins, sheetRows, type SheetOwner } from '../electron/shareChats'
import {
  matchShares,
  sharedLinks,
  shareDirectory,
  shareGroups,
  shareOwnerKey,
} from '../src/shared/shareDirectory'

const chat = (sid: string, title: string, last: number, pinned?: boolean) => ({
  sid,
  title,
  last,
  pinned,
  started: 1,
  source: 'gui',
})
const ivy = { profile: 'ivy', name: 'Ivy', last: 10, pinned: true },
  wren = { profile: 'wren', name: 'Wren', last: 20 }

test('pinned chats lead, then the most recent across Bots, and new chats come last', () => {
  const rows = shareDirectory(
    [ivy, wren],
    new Map([
      [
        shareOwnerKey(ivy),
        [
          chat('design', 'Design review', 30, true),
          chat('plan-a00001', 'Planning', 40),
          chat('plan-b00002', 'Planning', 50),
        ],
      ],
      [shareOwnerKey(wren), [chat('look', 'Design review', 60)]],
    ]),
  )
  assert.deepEqual(
    rows.map((row) => row.owner + ' · ' + row.title),
    [
      'Ivy · Design review',
      'Ivy · Bot Chat',
      'Wren · Design review',
      'Ivy · Planning · b00002',
      'Ivy · Planning · a00001',
      'Wren · Bot Chat',
      'Wren · New Chat',
      'Ivy · New Chat',
    ],
  )
  assert.deepEqual(
    shareGroups(rows, false).map((group) => [group.title, group.rows.length]),
    [
      ['Pinned', 2],
      ['Recent chats', 4],
      ['New chat', 2],
    ],
  )
  assert.deepEqual(
    matchShares(rows, ' DESIGN review ').map((row) => row.owner),
    ['Ivy', 'Wren'],
  )
  assert.deepEqual(
    matchShares(rows, 'review @wren').map((row) => row.chat?.sid),
    ['look'],
  )
  assert.equal(matchShares(rows, 'missing').length, 0)
  assert.deepEqual(shareGroups([], true), [])
})
test('Bots with one name show their handles, and several gateways show theirs', () => {
  const two = shareDirectory([ivy, { ...ivy, profile: 'ivy-2' }], new Map())
  assert.deepEqual(new Set(two.map((row) => row.owner)), new Set(['Ivy @ivy', 'Ivy @ivy-2']))
  const apart = shareDirectory(
    [
      { ...ivy, gateway: '', gatewayName: 'Local Hermes' },
      { ...ivy, gateway: 'b', gatewayName: 'Studio' },
    ],
    new Map(),
  )
  assert.deepEqual(new Set(apart.map((row) => row.owner)), new Set(['Ivy · Local Hermes', 'Ivy · Studio']))
})
test('the share sheet gets names, times, faces and single-use ids, never a chat id or an owner', () => {
  const owner = (row: typeof ivy | typeof wren, extra: Partial<SheetOwner> = {}): SheetOwner => ({
    ...row,
    gateway: '',
    gatewayName: 'Local Hermes',
    owner: 'private-' + row.profile,
    face: () => 'aWNvbg==',
    ...extra,
  })
  const routes: unknown[] = []
  const pins = sharePins([
    { profile: 'wren', sid: 'look' },
    { profile: '', sid: 'x' },
    5,
    { profile: 'wren' },
  ])
  const { choices, faces } = sheetRows(
    [owner(ivy), owner(wren, { pins, face: () => 'x'.repeat(70_000) })],
    new Map([[shareOwnerKey({ gateway: '', profile: 'wren' }), [chat('look', 'Design review', 60)]]]),
    (route) => 'id-' + routes.push(route),
  )
  assert.deepEqual(
    choices.map((row) => [row.section, row.owner, row.title]),
    [
      ['pinned', 'Wren', 'Design review'],
      ['pinned', 'Ivy', 'Bot Chat'],
      ['recent', 'Wren', 'Bot Chat'],
      ['new', 'Wren', 'New Chat'],
      ['new', 'Ivy', 'New Chat'],
    ],
  )
  assert.deepEqual(routes[0], {
    gateway: '',
    profile: 'wren',
    owner: 'private-wren',
    chat: { sid: 'look', title: 'Design review', started: 1, source: 'gui' },
  })
  assert.deepEqual([faces, choices[1].face, choices[0].face], [{ f0: 'aWNvbg==' }, 'f0', undefined])
  assert.equal(/private|"look"/.test(JSON.stringify({ choices, faces })), false)
  assert.equal(choices[0].label, 'Local Hermes · Wren @wren · Design review')
  assert.throws(() => sharePins('all'))
})
test('a long history never pushes out a Bot’s own chat or a new one', () => {
  const owners = Array.from({ length: 20 }, (_, i): SheetOwner => ({
    profile: 'bot' + i,
    name: 'Bot ' + i,
    gateway: '',
    gatewayName: 'Local Hermes',
    owner: 'o' + i,
  }))
  const chats = new Map(
    owners.map((row) => [
      shareOwnerKey(row),
      Array.from({ length: 20 }, (_, i) => chat(row.profile + '-' + i, 'Chat ' + i, i)),
    ]),
  )
  const { choices } = sheetRows(owners, chats, () => 'id')
  assert.equal(choices.length, 160)
  assert.equal(choices.filter((row) => row.title === 'Bot Chat').length, 20)
  assert.equal(choices.filter((row) => row.section === 'new').length, 20)
})
test('only web addresses in a share get their own row', () => {
  assert.deepEqual(
    sharedLinks(
      'Read https://example.com/linen?a=1. Then (http://example.org) and https://example.com/linen?a=1',
    ),
    [
      { href: 'https://example.com/linen?a=1', host: 'example.com' },
      { href: 'http://example.org/', host: 'example.org' },
    ],
  )
  assert.deepEqual(
    sharedLinks('(see https://example.com/Linen_(cloth)).').map((row) => row.href),
    ['https://example.com/Linen_(cloth)'],
  )
  assert.deepEqual(sharedLinks('javascript:alert(1) file:///Users/me/x'), [])
})
test('the largest list still fits what the native service accepts', async () => {
  const { readFile } = await import('node:fs/promises')
  const limit = Number(/HQ_REQUEST_LIMIT (\d+)/.exec(await readFile('electron/mac/Bridge.c', 'utf8'))![1])
  const owners = Array.from({ length: 60 }, (_, i): SheetOwner => ({
    profile: 'bot-' + i,
    name: '名'.repeat(160),
    gateway: 'g',
    gatewayName: '名'.repeat(80),
    owner: 'o' + i,
    face: () => 'x'.repeat(59_000),
  }))
  const chats = new Map(
    owners.map((row) => [
      shareOwnerKey(row),
      Array.from({ length: 20 }, (_, i) => chat(row.profile + '-' + i, '名'.repeat(80), i)),
    ]),
  )
  const request = JSON.stringify({
    action: 'sharePicker',
    path: '/tmp/' + 'x'.repeat(300),
    ...sheetRows(owners, chats, () => crypto.randomUUID()),
  })
  assert.ok(Buffer.byteLength(request) < limit, String(Buffer.byteLength(request)))
})
