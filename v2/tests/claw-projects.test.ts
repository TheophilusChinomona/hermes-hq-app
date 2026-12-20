import { test } from 'node:test'
import assert from 'node:assert/strict'
import { workbench } from './support/claw-tools'
import { publicPortalURL } from '../electron/claw/portals'

test('Worktree data loss requires a snapshot failure and a fresh confirmation bound to the same checkout', async () => {
  const wt = { id: 'art', name: 'Art', path: '/Projects/Art', branch: 'proof', lastActiveAt: 2 }
  const a = workbench({
    'worktrees.list': () => ({ worktrees: [wt] }),
    'worktrees.remove': ({ force }) =>
      force ? { removed: true } : { removed: false, snapshotError: 'No disk space' },
  })
  const view = await a.open('worktrees')
  assert.doesNotMatch(JSON.stringify(view), /Delete without snapshot/)
  const failed = await a.apply(view, 'Delete worktree')
  const r = await a.review(failed, 'Delete without snapshot')
  assert.match(r.explanation, /No disk space/)
  assert.ok(r.danger)
  wt.branch = 'new'
  await assert.rejects(a.confirm(failed, r.token), /changed/)
  assert.deepEqual(a.sent('worktrees.remove'), [{ id: 'art' }])
  wt.branch = 'proof'
  await a.apply(failed, 'Delete without snapshot')
  assert.deepEqual(a.sent('worktrees.remove')[1], { id: 'art', force: true })
})
test('New worktrees follow the selected repository, list its branches, permit the default and support restore and cleanup outcomes', async () => {
  const a = workbench({
    'worktrees.list': () => ({ worktrees: [{ id: 'a', removedAt: 123, snapshotRef: 'old' }] }),
    'projects.list': () => ({ projects: [{ id: 'p', path: '/Docs' }] }),
    'worktrees.branches': () => ({ branches: [{ name: 'docs' }] }),
    'worktrees.create': () => ({}),
    'worktrees.restore': () => ({}),
    'worktrees.gc': () => ({
      limitsSatisfied: false,
      protectedCount: 4,
      issues: [{ message: 'Live session' }],
    }),
  })
  let view = await a.visit(await a.open('worktrees'), 'Choose repository')
  assert.deepEqual(a.sent('worktrees.branches'), [{ repoRoot: '/Docs' }])
  view = await a.apply(view, 'Create worktree', { branch: 'docs', name: 'proof' })
  view = await a.apply(await a.visit(view, 'Choose repository'), 'Create worktree')
  assert.deepEqual(a.sent('worktrees.create'), [
    { repoRoot: '/Docs', baseRef: 'docs', name: 'proof' },
    { repoRoot: '/Docs' },
  ])
  view = await a.apply(view, 'Restore worktree')
  assert.deepEqual(a.sent('worktrees.restore'), [{ id: 'a' }])
  view = await a.apply(view, 'Clean up now')
  assert.match(view.notice!, /4 protected.*Limits not satisfied.*Live session/)
})
test('Revoking write access keeps the project list and blocks a previously opened search', async () => {
  const a = workbench({
    'projects.list': () => ({ projects: [{ id: 'one', path: '/Books', displayName: 'Typesetting' }] }),
    'projects.searchRemote': () => ({ projects: [] }),
  })
  const before = await a.open('projects')
  a.state.writable = false
  await assert.rejects(a.visit(before, 'Search repositories', { query: 'bundle' }), /permission/)
  const after = await a.open('projects')
  assert.match(JSON.stringify(after), /Typesetting/)
  assert.doesNotMatch(JSON.stringify(after), /Search repositories/)
  assert.deepEqual(a.sent('projects.searchRemote'), [])
})

test('Project registry distinguishes retaining a checkout, validates remote addresses and notices repurposed IDs', async () => {
  const d = { id: 'one', path: '/Books', displayName: 'Typesetting' }
  const a = workbench({
    'projects.list': () => ({ projects: [d], observedProjects: [{ repoRoot: '/Music' }] }),
    'projects.add': () => ({}),
    'projects.register': () => ({}),
    'projects.remove': () => ({}),
    'projects.searchRemote': () => ({
      projects: [{ fullName: 'bundle/test', cloneUrl: 'https://git.example.org/bundle/test.git' }],
    }),
  })
  const page = await a.open('projects')
  await assert.rejects(
    a.review(page, 'Add Git project', { target: 'https://owner:private@repo.example/org/app' }),
    /Git address/,
  )
  d.path = '/Books2'
  await assert.rejects(a.apply(page, 'Remove project', { mode: 'checkout' }), /changed/)
  assert.equal(a.sent('projects.remove').length, 0)
  let view = await a.apply(await a.open('projects'), 'Remove project')
  assert.deepEqual(a.sent('projects.remove'), [{ id: 'one', deleteCheckout: false }])
  view = await a.apply(view, 'Register folder', {}, 1)
  assert.deepEqual(a.sent('projects.register'), [{ path: '/Music' }])
  view = await a.visit(view, 'Search repositories', { query: 'bundle' })
  await a.apply(view, 'Add Git project')
  assert.deepEqual(a.sent('projects.add'), [{ gitUrl: 'https://git.example.org/bundle/test.git' }])
})
test('Only secure authenticated views get portal tickets, with public addresses stripped and no tickets in reviews or panel state', async () => {
  const raw = '/portals/one?openclaw_portal=private-portal#private-part'
  const entry = { id: 'one', port: 8888, title: 'Design', url: raw, tokenQuery: 'private-portal' }
  const views: string[] = [],
    copies: string[] = []
  const a = workbench(
    {
      'portal.list': () => ({ portals: [entry] }),
      'portal.open': () => ({}),
      'portal.close': () => ({}),
    },
    {
      gateway: () => 'wss://studio.example',
      view: async (url) => {
        views.push(url)
      },
      copy: async (url) => {
        copies.push(url)
      },
    },
  )
  let page = await a.open('portals')
  assert.doesNotMatch(JSON.stringify(page), /private-|openclaw_portal/)
  assert.doesNotMatch(JSON.stringify(await a.review(page, 'Preview portal')), /private-/)
  page = await a.apply(page, 'Preview portal')
  page = await a.apply(page, 'Copy address')
  page = await a.apply(page, 'Open public address')
  assert.deepEqual(views, ['https://studio.example' + raw])
  assert.deepEqual(copies, ['https://studio.example/portals/one'])
  assert.deepEqual(a.state.opens, copies)
  const ticket = await a.review(page, 'Preview portal')
  entry.url = 'https://elsewhere.example' + raw
  await assert.rejects(a.confirm(page, ticket.token), /changed/)
  entry.url = 'http://elsewhere.example' + raw
  assert.doesNotMatch(JSON.stringify(await a.open('portals')), /Preview portal|private-/)
  entry.url = raw
  entry.tokenQuery = ''
  assert.doesNotMatch(JSON.stringify(await a.open('portals')), /Preview portal|private-/)
  for (const url of ['file:///tmp/page', 'https://user:secret@host.example/', 'javascript:alert(1)'])
    assert.equal(publicPortalURL({ url }), undefined)
  await assert.rejects(a.review(page, 'Open portal', { port: '65536' }), /whole number/)
  await assert.rejects(a.review(page, 'Open portal', { path: '//outside.example' }), /single slash/)
  a.state.admin = false
  page = await a.apply(page, 'Open portal', { port: '9000', path: '/gallery' })
  assert.deepEqual(a.sent('portal.open'), [{ port: 9000, path: '/gallery' }])
  await a.apply(page, 'Close portal')
  assert.deepEqual(a.sent('portal.close'), [{ id: 'one' }])
})
