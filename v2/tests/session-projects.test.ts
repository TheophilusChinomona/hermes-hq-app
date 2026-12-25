import test from 'node:test'
import assert from 'node:assert/strict'
import type { CanonicalSessionListRow, ProjectInfo } from '../vendor/hermes/gateway-contract.generated'
import {
  homeProject,
  manualOrder,
  mergedOrder,
  movedOrder,
  placedProjects,
  projectCount,
  projectFinder,
  projectGroups,
  projectLabel,
  projectStartBot,
  savedProjects,
} from '../src/shared/sessionProjects'
import { projectMatches } from '../src/shared/projectMatches'
import { unreadPages } from '../src/sessionPage'
import { createProject, deleteProject, renameProject } from '../electron/projectCreate'
import { GatewayHttpError } from '../electron/gatewayHttp'
import { automaticFolder } from '../src/shared/projectFolder'
import { RemoteProjectFolders, folderStarts, gatewayHome } from '../electron/remoteProjectFolders'

const project = (id: string, name: string, path?: string, more: Partial<ProjectInfo> = {}): ProjectInfo => ({
  id,
  slug: id,
  name,
  created_at: 1,
  primary_path: path,
  ...more,
})
const row = (id: string, cwd?: string) =>
  ({
    id,
    session_id: id,
    title: id,
    source: 'gui',
    started_at: 1,
    message_count: 1,
    cwd,
  }) as CanonicalSessionListRow

test('one folder saved by several Bots is one project, and equal names show their folders', () => {
  const projects = savedProjects(
    ['otto', 'ivy'],
    new Map([
      [
        'otto',
        [
          project('a', 'Site 10', '/work/site/'),
          project('b', 'Site 2', '/work/two'),
          project('old', 'Old', '/old', { archived: true }),
        ],
      ],
      ['ivy', [project('c', 'Website', '/work/site'), project('d', 'site 2', '/home/two')]],
    ]),
  )
  assert.deepEqual(
    projects.map((p) => [p.key, projectLabel(p), p.holders.map((h) => h.profile)]),
    [
      ['/home/two', 'site 2 · home/two', ['ivy']],
      ['/work/two', 'Site 2 · work/two', ['otto']],
      ['/work/site', 'Site 10', ['otto', 'ivy']],
    ],
  )
})

test('equal names use the shortest folder tail that is only theirs, as on iPhone', () => {
  const labels = (items: [string, string][]) =>
    savedProjects(
      ['otto'],
      new Map([['otto', items.map(([name, path], index) => project('p' + index, name, path))]]),
    ).map(projectLabel)
  assert.deepEqual(
    labels([
      ['Café', '/work/site'],
      ['cafe', '/home/site'],
    ]),
    ['cafe · home/site', 'Café · work/site'],
  )
  // A whole folder can be the end of another one. The full path tells them apart.
  assert.deepEqual(
    labels([
      ['Site', '/site'],
      ['Site', '/other/site'],
    ]),
    ['Site · other/site', 'Site · /site'],
  )
  // The group for chats without a project is also called Home.
  assert.deepEqual(
    labels([
      ['Home', '/work/house'],
      ['Docs', '/docs'],
    ]),
    ['Docs', 'Home · house'],
  )
})

test('removing a project passes one that is already gone, so a retry can finish', async () => {
  const refuse = (code: number) => async () => {
    throw Object.assign(Error('refused'), { code })
  }
  assert.deepEqual(await deleteProject('a', refuse(5062)), { ok: true })
  assert.deepEqual(await deleteProject('a', refuse(4064)), { ok: true })
  await assert.rejects(deleteProject('a', refuse(-32601)), /refused/)
  await assert.rejects(
    deleteProject('', async () => ({})),
    /saved project/,
  )
  const sent: unknown[] = []
  await deleteProject('a', async (params) => {
    sent.push(params)
  })
  assert.deepEqual(sent, [{ id: 'a' }])
})

test('renaming a project another device removed makes it again on the same folder', async () => {
  const sent: unknown[] = []
  const rename = (code?: number, folder?: string, more = {}) =>
    renameProject({ id: 'a', name: ' Launch ', ...more }, folder, async (method, params) => {
      sent.push([method, params])
      if (method === 'projects.update' && code) throw Object.assign(Error('refused'), { code })
      return { project: { id: method === 'projects.create' ? 'b' : 'a' } }
    })
  assert.deepEqual(await rename(), { project: { id: 'a' } })
  assert.deepEqual(await rename(5062, '/work/site'), { project: { id: 'b' } })
  assert.deepEqual(sent.at(-1), ['projects.create', { name: 'Launch', folders: ['/work/site'], use: false }])
  await rename(5062, '/work/site', { description: 'The site' })
  assert.deepEqual(sent.at(-1), [
    'projects.create',
    { name: 'Launch', description: 'The site', folders: ['/work/site'], use: false },
  ])
  // Nothing is made without a folder Hermes listed, or for any other refusal.
  const made = () => sent.filter((call) => (call as string[])[0] === 'projects.create').length
  await assert.rejects(rename(5062), /refused/)
  await assert.rejects(rename(-32601, '/work/site'), /refused/)
  assert.deepEqual(await rename(4064, '/work/site'), { ok: true })
  assert.equal(made(), 2)
})

test('a slow folder answer cannot change which remote folder is used', async () => {
  const slow: { release?: () => void } = {}
  const folders = new RemoteProjectFolders({
    identity: () => 'one',
    http: async ({ path, query }) => {
      if (path !== '/api/fs/list')
        return path === '/api/profiles' ? { profiles: [{ is_default: true, path: '/Users/me/.hermes' }] } : {}
      if (query!.path.endsWith('/Projects')) return { error: 'not-found' }
      if (query!.path === '/Users/me/slow')
        await new Promise<void>((resolve) => {
          slow.release = resolve
        })
      return { entries: ['slow', 'fast'].map((name) => ({ name, isDirectory: true })) }
    },
  })
  const { grant } = await folders.run({ profile: 'otto', action: 'start' })
  const late = assert.rejects(
    folders.run({ profile: 'otto', grant, action: 'open', name: 'slow' }),
    /Choose the project folder again/,
  )
  assert.equal(
    (await folders.run({ profile: 'otto', grant, action: 'open', name: 'fast' })).path,
    '/Users/me/fast',
  )
  slow.release!()
  await late
  assert.equal((await folders.run({ profile: 'otto', grant, action: 'use' })).path, '/Users/me/fast')
})

test('chats in every checkout of a project share its group; the rest belong to Home', () => {
  const projects = savedProjects(
    ['otto', 'ivy'],
    new Map([
      [
        'otto',
        [
          project('a', 'Site', '/work/site', {
            folders: [{ path: '/work/site' }, { path: '/trees/site-two/' }],
          }),
          project('n', 'Docs', '/work/site/docs'),
          project('x', 'Ideas'),
        ],
      ],
      ['ivy', [project('b', 'Other', '/other')]],
    ]),
  )
  const find = projectFinder(projects, {
    [JSON.stringify(['otto', 'note'])]: 'id:otto/x',
    [JSON.stringify(['otto', 'gone'])]: '/deleted',
  })
  assert.equal(find('otto', row('1', '/work/site/src')), '/work/site')
  assert.equal(find('otto', row('2', '/trees/site-two')), '/work/site')
  assert.equal(find('otto', row('3', '/work/site/docs/a')), '/work/site/docs')
  assert.equal(find('otto', row('4', '/work/site-old')), homeProject)
  // Another Bot’s chat in the same folder joins it without a project record of its own.
  assert.equal(find('ivy', row('5', '/trees/site-two/src')), '/work/site')
  assert.equal(find('otto', row('note', '/Users/me')), 'id:otto/x')
  assert.equal(find('otto', row('gone')), homeProject)
})

test('project groups put favorites, waiting chats and the saved order first, with Home last', () => {
  const projects = savedProjects(
    ['otto'],
    new Map([['otto', ['a', 'b', 'c', 'd'].map((id) => project(id, id, '/' + id))]]),
  )
  const entries = [
    { key: 'home', time: 99 },
    { key: '/a', time: 5 },
    { key: '/b', time: 9 },
    { key: '/c', time: 1, waiting: true },
  ]
  const groups = (order: string[], empty = true) =>
    projectGroups(entries, (entry) => entry.key, projects, { order, favorites: ['/d'], empty }).map(
      (group) => group.key,
    )
  assert.deepEqual(groups([]), ['/d', '/c', '/b', '/a', 'home'])
  assert.deepEqual(groups(['/a', '/b']), ['/d', '/c', '/a', '/b', 'home'])
  assert.deepEqual(groups([], false), ['/c', '/b', '/a', 'home'])
  // Home stays last only until someone moves it, and it rises when a chat there waits.
  assert.deepEqual(groups(['home', '/a']), ['/d', '/c', 'home', '/a', '/b'])
})

test('a saved order keeps new projects in place and leaves hidden ones alone, like the iPhone', () => {
  const same = (item: string) => item
  assert.deepEqual(manualOrder(['new', 'a', 'late', 'b'], same, ['b', 'gone', 'a']), [
    'new',
    'b',
    'a',
    'late',
  ])
  assert.deepEqual(manualOrder(['a', 'b'], same, ['gone']), ['a', 'b'])
  assert.deepEqual(mergedOrder(['hidden', 'a', 'other', 'b'], ['b', 'a', 'c']), [
    'hidden',
    'b',
    'a',
    'c',
    'other',
  ])
  assert.deepEqual(mergedOrder(['hidden'], ['b', 'a']), ['b', 'a', 'hidden'])
  // A move trades places inside the lane and keeps everything else where it is drawn.
  const shown = ['star', 'a', 'b', 'home']
  assert.deepEqual(movedOrder([], shown, ['a', 'b', 'home'], 'b', -1), ['star', 'b', 'a', 'home'])
  assert.deepEqual(movedOrder(['x', 'a', 'b'], shown, ['a', 'b', 'home'], 'a', 1), [
    'x',
    'star',
    'b',
    'a',
    'home',
  ])
  assert.deepEqual(movedOrder(['x'], shown, ['a', 'b', 'home'], 'a', -1), ['x'])
  const placed = (order: string[], favorites: string[]) =>
    placedProjects(
      ['a', 'b', 'c', homeProject].map((key, index) => ({
        key,
        time: index,
        waiting: key === 'a',
        favorite: favorites.includes(key),
      })),
      order,
      favorites,
    ).map((item) => item.key)
  assert.deepEqual(placed([], ['c', 'b']), ['c', 'b', 'a', 'home'])
  // A waiting favorite does not pass the favorites above it.
  assert.deepEqual(placed([], ['b', 'a']), ['b', 'a', 'c', 'home'])
  assert.deepEqual(placed(['home', 'c'], []), ['a', 'home', 'c', 'b'])
})

test('a project’s new chat uses its default Bot, its only Bot, or asks', () => {
  const bots = ['otto', 'ivy', 'wren']
  assert.equal(projectStartBot('', ['otto'], bots), 'otto')
  assert.equal(projectStartBot('', ['otto', 'ivy'], bots), undefined)
  assert.equal(projectStartBot('ask', ['otto'], bots), undefined)
  // A default Bot without the project still answers. It gets the project first.
  assert.equal(projectStartBot('wren', ['otto'], bots), 'wren')
  assert.equal(projectStartBot('gone', ['otto', 'ivy'], bots), undefined)
  assert.equal(projectCount({ count: 0, more: true }), '')
  assert.equal(projectCount({ count: 12, more: false }), '12')
  assert.equal(projectCount({ count: 50, more: true }), '50+')
})

test('a remote project folder comes from browsing, never from a path the window names', async () => {
  assert.equal(
    gatewayHome({
      profiles: [
        { name: 'ivy', path: '/srv/ivy' },
        { name: 'default', path: '/Users/me/.hermes' },
      ],
    }),
    '/Users/me',
  )
  assert.equal(gatewayHome({ profiles: [{ is_default: true, path: '/Users/me/.hermes-two' }] }), '')
  assert.deepEqual(folderStarts('/work/site/', '/Users/me', '/srv'), [
    '/work/site',
    '/Users/me/Projects',
    '/Users/me',
    '/srv',
    '/',
  ])
  assert.deepEqual(folderStarts('', '', 'C:\\Work'), ['C:\\Work'])
  const tree: Record<string, string[]> = {
    '/': ['Users'],
    '/Users/me': ['site 10', 'site 2', '.config', '..', 'a/b'],
    '/Users/me/site 2': [],
  }
  let owner = 'one'
  const folders = new RemoteProjectFolders({
    identity: () => owner,
    http: async ({ path, query }) => {
      if (path === '/api/profiles') return { profiles: [{ is_default: true, path: '/Users/me/.hermes' }] }
      if (path === '/api/fs/default-cwd') return { cwd: '/srv' }
      const found = tree[query!.path]
      return found
        ? {
            entries: [
              ...found.map((name) => ({ name, isDirectory: true })),
              { name: 'notes.txt', isDirectory: false },
            ],
          }
        : { error: 'permission-denied', entries: [] }
    },
  })
  const first = await folders.run({ profile: 'otto', action: 'start', from: '/etc' })
  assert.deepEqual(
    [first.path, first.shown, first.up, first.folders],
    ['/Users/me', '~', 'Users', ['.config', 'site 2', 'site 10']],
  )
  const { grant } = first
  const go = (request: { action: 'open'; name: string } | { action: 'up' | 'retry' | 'use' }) =>
    folders.run({ profile: 'otto', grant, ...request })
  for (const name of ['..', 'a/b', '', '/etc'])
    await assert.rejects(go({ action: 'open', name }), /Choose a folder from the list/)
  assert.equal(folders.isChosen('/Users/me'), false)
  const site = await go({ action: 'open', name: 'site 2' })
  assert.deepEqual([site.shown, site.name, site.folders], ['~/site 2', 'site 2', []])
  await go({ action: 'use' })
  assert.equal(folders.isChosen('/Users/me/site 2'), true)
  // A folder that cannot be opened says so, cannot be used, and Up still works.
  assert.equal(
    (await go({ action: 'open', name: 'private' })).error,
    'Hermes isn’t allowed to open this folder.',
  )
  await go({ action: 'use' })
  assert.equal(folders.isChosen('/Users/me/site 2/private'), false)
  assert.equal((await go({ action: 'up' })).path, '/Users/me/site 2')
  await assert.rejects(
    folders.run({ profile: 'ivy', grant, action: 'up' }),
    /Choose the project folder again/,
  )
  owner = 'two'
  await assert.rejects(go({ action: 'up' }), /Choose the project folder again/)
  assert.equal(folders.isChosen('/Users/me/site 2'), false)
})

test('a new project accepts only a picked or already saved folder, or makes its own', async () => {
  assert.equal(automaticFolder('  Poster Réview! '), '~/Projects/poster-r-view')
  assert.equal(automaticFolder('日本', 2), '~/Projects/project-2')
  const calls: unknown[] = []
  let taken = 1
  const deps = {
    profiles: ['otto', 'ivy'],
    chosen: (path: string) => path === '/picked',
    service: async (request: { body?: unknown }) => {
      calls.push(request.body)
      return { ok: true, path: '/Users/me/Projects/site' + (taken ? '' : '-2') }
    },
    request: async <T>(profile: string, method: string, params: Record<string, unknown>) => {
      if (method === 'projects.list')
        return { projects: profile === 'ivy' ? [project('a', 'Site', '/saved/')] : [] } as T
      if ((params.folders as string[])[0].startsWith('/Users') && taken-- > 0)
        throw Error('Folder already belongs to project a')
      return { project: project('new', String(params.name), (params.folders as string[])[0]) } as T
    },
  }
  const create = (folder?: string, name = 'Site', profile = 'otto') =>
    createProject({ profile, name, folder }, deps)
  assert.equal((await create('/picked')).primary_path, '/picked')
  assert.equal((await create('/saved')).primary_path, '/saved')
  await assert.rejects(create('/etc'), /Choose the project folder again/)
  await assert.rejects(create('/picked', ' '), /project name/)
  await assert.rejects(create('/picked', 'Site', 'wren'), /available Bot/)
  assert.equal((await create()).primary_path, '/Users/me/Projects/site-2')
  assert.deepEqual(calls, [{ path: '~/Projects/site' }, { path: '~/Projects/site-2' }])
  await assert.rejects(
    createProject({ profile: 'otto', name: 'Site', description: 'x'.repeat(20001) }, deps),
    /shorter project description/,
  )
  // The folder that could not be made is named, with the way round it.
  const refuse = (error: Error) =>
    createProject(
      { profile: 'otto', name: 'Site' },
      {
        ...deps,
        service: async () => {
          throw error
        },
      },
    )
  await assert.rejects(refuse(new GatewayHttpError(404)), {
    message: 'Couldn’t make the folder ~/Projects/site. Choose a folder to use instead.',
  })
  await assert.rejects(refuse(Error('The disk is full')), {
    message: 'Couldn’t make the folder ~/Projects/site. The disk is full. Choose a folder to use instead.',
  })
})

test('project search keeps folder matches, asks about chats without one, and ignores the shared path', async () => {
  const chat = (id: string, title: string, cwd?: string) => ({ ...row(id, cwd), title }) as never
  const asked: string[][] = []
  const found = await projectMatches(
    'otto',
    [
      { row: chat('in', 'Poster notes', '/work/site/docs'), archived: true },
      { row: chat('in', 'Poster notes', '/work/site/docs'), excerpt: 'the poster', archived: false },
      { row: chat('nested', 'Poster', '/work/site/api'), archived: false },
      { row: chat('tree', 'Poster tree', '/trees/site-two/src'), archived: false },
      { row: chat('path', 'Unrelated', '/work/site/poster'), archived: false },
      { row: chat('loose', 'Poster draft'), archived: false },
      { row: chat('other', 'Poster draft two'), archived: false },
      { row: chat('seen', 'Poster seen', '/elsewhere'), archived: false },
    ],
    {
      text: 'poster',
      key: '/work/site',
      roots: ['/work/site', '/work/site/api', '/trees/site-two'],
      own: new Set(['/work/site', '/trees/site-two']),
      ids: new Set(['a']),
      known: (_, sid) => sid === 'seen',
      owners: async (_, ids) => {
        asked.push([...ids])
        return new Map([
          ['loose', 'a'],
          ['other', 'b'],
        ])
      },
    },
  )
  assert.deepEqual([...found.keys()], ['in', 'tree', 'seen', 'loose'])
  assert.deepEqual([found.get('in')?.excerpt, found.get('in')?.archived], ['the poster', false])
  assert.deepEqual(asked, [['loose', 'other']])
})

test('marking every chat reads all unread pages before writing and refuses a repeated page', async () => {
  const pages: Record<string, { sessions: never[]; next_cursor?: string }> = {
    '': { sessions: [row('1')] as never[], next_cursor: 'b' },
    b: { sessions: [row('2')] as never[] },
  }
  assert.equal((await unreadPages(async (cursor) => pages[cursor ?? ''])).length, 2)
  await assert.rejects(
    unreadPages(async () => ({ sessions: [], next_cursor: 'same' })),
    /unread list changed/,
  )
})
