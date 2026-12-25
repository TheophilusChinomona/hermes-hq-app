import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Listing } from '../electron/marketplace'
import { appLink, linkedBot, linkedListing, linkedProjects } from '../src/shared/appLinks'
import type { ProjectInfo } from '../vendor/hermes/gateway-contract.generated'

test('each link names one place, and never asks to send', () => {
  assert.deepEqual(appLink('hermes://session/chat_1-a'), { to: 'session', sid: 'chat_1-a' })
  assert.deepEqual(
    appLink('HERMES://new-chat?bot=otto&project=%2FUsers%2Fme%2Fsite&message=Hi%20there&send=1'),
    { to: 'newChat', bot: 'otto', project: '/Users/me/site', message: 'Hi there' },
  )
  assert.deepEqual(appLink('hermes://new-chat?bot=otto&bot=ivy'), {
    to: 'newChat',
    bot: 'ivy',
    project: undefined,
    message: undefined,
  })
  assert.deepEqual(appLink('hermes://talk?bot=Ivy'), { to: 'talk', bot: 'Ivy' })
  assert.deepEqual(appLink('hermes://job/otto%7Cjob-1'), { to: 'job', profile: 'otto', id: 'job-1' })
  assert.deepEqual(appLink('hermes://job/job-1'), { to: 'job', id: 'job-1' })
  assert.deepEqual(appLink('hermes://quick-actions'), { to: 'page', page: 'quick-actions' })
  assert.deepEqual(appLink('hermes://widget/task?id=one&account=two'), { to: 'page', page: 'tasks' })
  assert.deepEqual(appLink('hermes://widget/new-task'), { to: 'newTask' })
  assert.deepEqual(appLink('hermes://widget/tile?id=one&account=a.b-1'), { to: 'page', page: 'tiles' })
  for (const vague of ['tile', 'task?id=one', 'tile?id=one&account=a%2Fb'])
    assert.deepEqual(appLink('hermes://widget/' + vague), { to: 'app' })
  assert.deepEqual(appLink('hermes://widget/open'), { to: 'app' })
  assert.deepEqual(appLink('hermes://phone-call?to=%2B12125550142&goal=Ask'), { to: 'phone' })
  assert.deepEqual(appLink('hermes://plugin/install?catalog=%20notes%20&repo=https://example.com/other'), {
    to: 'plugin',
    name: 'notes',
  })
  assert.deepEqual(appLink('hermes://skill/install?identifier=example/tools/pdf'), {
    to: 'skill',
    id: 'example/tools/pdf',
  })
  for (const other of [
    'hermes://weather',
    'hermes://talk',
    'hermes://new-chat?message=hi',
    'hermes://plugin/remove?catalog=notes',
    'hermes://job',
  ])
    assert.deepEqual(appLink(other), { to: 'unavailable' }, other)
})

test('malformed and foreign links are ignored', () => {
  for (const bad of [
    'https://example.com/session/a',
    'hermes://Bad_Kind',
    'hermes://Talk?bot=otto',
    'hermes://session/a/b',
    'hermes://session/a?x=1',
    'hermes://session/draft-new',
    'hermes://session/' + 'a'.repeat(161),
    'hermes://talk?bot=otto#part',
    'hermes://me:secret@talk?bot=otto',
    'hermes://talk:80?bot=otto',
    'hermes://talk?bot=ot%00to',
    'hermes://job/%E0%A4%A',
    'hermes://talk?bot=' + 'a'.repeat(16385),
    'hermes://talk?' + 'a=1&'.repeat(33),
    'hermes://' + 'a'.repeat(33000),
    'hermes://connect?url=http://example.com',
    '',
  ])
    assert.equal(appLink(bad), undefined, bad.slice(0, 60))
})

test('a Bot is found by profile first, then by name in any case', () => {
  const bots = [
    { id: 'herald', name: 'otto' },
    { id: 'otto', name: 'Wren' },
  ]
  assert.equal(linkedBot(bots, 'otto')?.id, 'otto')
  assert.equal(linkedBot(bots, 'WREN')?.id, 'otto')
  assert.equal(linkedBot(bots, 'juno'), undefined)
})

test('a project link uses only folders a Bot already has, and asks when a name is shared', () => {
  const project = (id: string, name: string, primary_path: string, archived = false) =>
    ({ id, name, primary_path, archived, folders: [] }) as unknown as ProjectInfo
  const rows = [
    project('1', 'Site', '/Users/me/site'),
    project('2', 'site', '/Users/me/other'),
    project('3', 'Old', '/Users/me/old', true),
  ]
  const ids = (wanted: string) =>
    linkedProjects([{ profile: 'otto', projects: rows }], 'otto', wanted).map((row) => row.id)
  assert.deepEqual(ids('/Users/me/site/'), ['1'])
  assert.deepEqual(ids('SITE'), ['1', '2'])
  assert.deepEqual(ids('Old'), [])
  assert.deepEqual(ids('/Users/me/new'), [])
  // Another Bot's project has no id for this one, so it is added only after a yes.
  const lists = [
    {
      profile: 'ivy',
      projects: [
        project('7', 'Workshop', '/Users/me/site'),
        project('8', 'Garden', '/Users/me/garden'),
        project('9', 'Notes', ''),
      ],
    },
    { profile: 'otto', projects: rows },
  ]
  const found = (wanted: string) => linkedProjects(lists, 'otto', wanted)
  assert.deepEqual(found('garden'), [{ name: 'Garden', key: '/Users/me/garden', folder: '/Users/me/garden' }])
  assert.deepEqual(
    found('Workshop').map((row) => [row.id, row.name]),
    [['1', 'Site']],
  )
  assert.deepEqual(
    found('/Users/me/site').map((row) => row.id),
    ['1'],
  )
  assert.deepEqual(found('Notes'), [])
})

test('an install link opens a listed plugin only, and any skill with its source shown', () => {
  const row = (kind: Listing['kind'], name: string, identifier: string) =>
    ({ kind, name, identifier }) as Listing
  const rows = [row('Plugin', 'notes', 'catalog:notes'), row('Skill', 'pdf', 'official/pdf')]
  assert.equal(linkedListing({ to: 'plugin', name: 'notes' }, rows).listing, rows[0])
  assert.deepEqual(linkedListing({ to: 'plugin', name: 'other' }, rows), { missing: 'other' })
  assert.deepEqual(linkedListing({ to: 'plugin', name: 'other' }, [], false), {})
  assert.deepEqual(linkedListing({ to: 'plugin', name: 'other' }, [rows[1]]), {})
  assert.equal(linkedListing({ to: 'skill', id: 'official/pdf' }, rows).listing, rows[1])
  const outside = linkedListing({ to: 'skill', id: 'example/tools/pdf' }, rows).listing!
  assert.deepEqual(
    [outside.name, outside.source, outside.tier, outside.identifier],
    ['pdf', 'example', 'Community', 'example/tools/pdf'],
  )
})
