import test from 'node:test'
import assert from 'node:assert/strict'
import { configFolder, FoundFolders, foundFolders, profileHome, sameFolder } from '../electron/foundFolders'
import {
  folderDraft,
  folderFor,
  matchesChoice,
  newChatChoices,
  shownChoices,
} from '../src/shared/newChatChoices'
import type { SavedProject } from '../src/shared/sessionProjects'

const auto = (path: string, more: object = {}) => ({
  id: 'auto:' + path,
  label: path.split('/').at(-1),
  path,
  isAuto: true,
  ...more,
})
const tree = {
  projects: [
    { id: 'home', label: 'Home', isNoProject: true },
    { id: 'site', label: 'Site', path: '/Users/me/site' },
    auto('/Users/me/ledger/'),
    auto('/Users/me/otto-desk'),
    auto('/Users/me/site'),
    auto('/Users/me/.hermes'),
    auto('/Users/me/.hermes/profiles/ivy'),
    auto('', { label: 'Tools', repos: [{ path: '/Users/me/tools' }] }),
    auto('relative/path'),
  ],
}

test('folders nobody saved are listed, and each Bot’s own working folder is marked', () => {
  assert.deepEqual(foundFolders(tree, 'otto', ['~/otto-desk']), [
    { path: '/Users/me/ledger', name: 'ledger' },
    { path: '/Users/me/otto-desk', name: 'otto-desk', own: true },
    { path: '/Users/me/.hermes', name: '.hermes', own: true },
    { path: '/Users/me/.hermes/profiles/ivy', name: 'ivy', own: true },
    { path: '/Users/me/tools', name: 'Tools' },
  ])
  // The checkout that holds the Bot's own chat most closely is its own too.
  assert.equal(foundFolders(tree, 'otto', [], '/Users/me/tools/notes').at(-1)?.own, true)
  assert.deepEqual(foundFolders({ projects: 'none' }, 'otto', []), [])
})
test('a configured folder is a whole path, and ~ stands for any home', () => {
  assert.deepEqual(['.', 'auto', 'cwd', '', '/', undefined, '~/desk/', ' /srv/desk '].map(configFolder), [
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    '~/desk',
    '/srv/desk',
  ])
  assert.equal(sameFolder('/Users/me/desk', '~/desk'), true)
  assert.equal(sameFolder('/root/desk', '~/desk'), true)
  assert.equal(sameFolder('/Users/me/more/desk', '~/desk'), false)
  assert.equal(profileHome('/Users/me/.hermes/profiles/ivy/work', 'otto'), false)
  assert.equal(profileHome('/Users/me/.hermes/profiles/otto/work', 'otto'), true)
})
test('only a listed folder can start a chat, and a failed read is asked again', async () => {
  let reads = 0,
    down = true
  const folders = new FoundFolders({
    profiles: () => ['otto', 'ivy'],
    tree: async () => tree,
    mainFolder: async () => undefined,
    config: async (profile) => {
      reads++
      if (down) throw Error('offline')
      return { terminal: { cwd: profile === 'ivy' ? '/Users/me/ledger' : '.' } }
    },
  })
  assert.equal(await folders.check('otto', '/Users/me/ledger'), '/Users/me/ledger')
  await assert.rejects(folders.check('otto', '/etc'), /no longer listed/)
  await assert.rejects(folders.check('otto', undefined), /no longer listed/)
  await assert.rejects(folders.list('stranger'), /available Bot/)
  down = false
  assert.equal((await folders.list('otto'))[0].own, true)
  const before = reads
  await folders.list('otto')
  assert.equal(reads, before)
})

const project = (key: string, name: string, profile = 'otto'): SavedProject => ({
  key,
  name,
  holders: [{ profile, item: { id: name, name, slug: name, created_at: 1 } }],
})
test('a new chat offers projects, then folders, with a Bot’s own folder only as a favorite', () => {
  const folders = [
    { path: '/b/tools', name: 'tools' },
    { path: '/a', name: 'a' },
    { path: '/desk', name: 'desk', own: true },
    { path: '/c/Press', name: 'Press' },
  ].map((folder) => ({ ...folder, profile: 'otto' }))
  folders.push(
    { profile: 'ivy', path: '/c/Press', name: 'press' },
    { profile: 'ivy', path: '/desk', name: 'desk' },
  )
  const keys = (favorites: string[]) =>
    newChatChoices([project('/a', 'Atlas')], folders, favorites).map((choice) => choice.key)
  assert.deepEqual(keys([]), ['/a', '/c/Press', '/b/tools'])
  assert.deepEqual(keys(['/desk']), ['/a', '/desk', '/c/Press', '/b/tools'])
  const [, press] = newChatChoices([project('/a', 'Atlas')], folders, [])
  assert.deepEqual(
    [press.folder, press.holders],
    [true, ['otto', 'ivy'].map((profile) => ({ profile, id: folderDraft('/c/Press'), name: 'Press' }))],
  )
})
test('up to six are all listed; more show the recent ones first and a way to the rest', () => {
  const all = ['a', 'b', 'c', 'd', 'e', 'f']
  assert.deepEqual(shownChoices(all, ['f']), { keys: all, more: false })
  assert.deepEqual(shownChoices([...all, 'g'], ['g', 'home', 'c', 'g']), {
    keys: ['g', 'c', 'a', 'b', 'd'],
    more: true,
  })
})
test('search needs every word, in the name or the folder', () => {
  const choice = { key: '/Users/me/press', label: 'Café Covers' }
  assert.deepEqual(
    ['cafe', 'covers press', 'covers tools', ''].map((query) => matchesChoice(choice, query)),
    [true, true, false, true],
  )
  assert.equal(matchesChoice({ key: 'id:otto/x', label: 'Notes' }, 'otto'), false)
})

test('a chat belongs to the closest found folder, and a Bot’s own folder is no place to start from', () => {
  const folders = [
    { path: '/b', name: 'b' },
    { path: '/b/tools', name: 'tools' },
    { path: '/desk', name: 'desk', own: true },
  ]
  assert.deepEqual(folderFor(folders, '/b/tools/src'), {
    id: folderDraft('/b/tools'),
    name: 'tools',
    key: '/b/tools',
    folder: true,
  })
  assert.equal(folderFor(folders, '/b/toolshed')?.key, '/b')
  for (const cwd of ['/desk/notes', '/elsewhere', '', null, undefined])
    assert.equal(folderFor(folders, cwd), undefined)
})
