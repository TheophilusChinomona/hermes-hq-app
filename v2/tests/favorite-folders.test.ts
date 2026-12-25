import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, mkdir, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Folders } from '../electron/folders'
import { FavoriteFolders } from '../electron/favoriteFolders'
import { RemoteFolders } from '../electron/remoteFolders'
import type { RemoteFiles } from '../electron/remoteFiles'
import { windows } from './support/platform'

const request = { id: 'proof', action: 'open' } as const
const remoteDenied = async () => {
  throw Error('Unexpected remote dialog')
}

test('G19 a synced path is only a hint, with separate authorization for each Bot, window, action and replacement', async (t) => {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'hq-favorite-')))
  t.after(() => rm(home, { recursive: true, force: true }))
  const root = join(home, 'Proofs')
  const other = join(home, 'Other')
  await mkdir(root)
  await mkdir(other)
  await writeFile(join(root, 'sample.txt'), 'Sample')
  let generation = 1
  const owner = (profile: string) =>
    ['jasper', 'atlas'].includes(profile) ? profile + generation : undefined
  const local = new Folders(owner)
  let selection: string | undefined
  const picks: string[] = []
  const choose = async (profile: string, hint: string) => {
    picks.push(profile + '|' + hint)
    return selection
  }
  const folders = new FavoriteFolders(local, undefined, owner, choose, remoteDenied)
  for (const path of ['', 'relative', root + '/../Other', '//share', ...(windows ? [] : ['C:\\Books'])])
    await assert.rejects(folders.request('jasper', path, request), /absolute/)
  await assert.rejects(folders.request('missing', root, request), /available Bot/)
  assert.equal(picks.length, 0)
  assert.equal(await folders.request('jasper', root, request), undefined)
  selection = other
  await assert.rejects(folders.request('jasper', root, request), /saved folder/)
  selection = root
  const first = await folders.request('jasper', root, request)
  assert.equal(first?.root, root)
  assert.deepEqual(await local.list({ ...first!, path: '', hidden: false }), [
    { name: 'sample.txt', kind: 'file' },
  ])
  local.clear(first!.grant)
  selection = undefined
  const second = await folders.request('jasper', root + '/', request)
  assert.equal(second?.root, root)
  assert.notEqual(first?.grant, second?.grant)
  assert.equal(picks.length, 3)
  await folders.request('jasper', root, { ...request, action: 'forget' })
  await assert.rejects(local.list({ ...second!, path: '', hidden: false }), /again/)
  assert.equal(await folders.request('jasper', root, request), undefined)
  selection = root
  const chosen = await folders.request('jasper', undefined, { ...request, action: 'choose' })
  assert.equal(chosen?.root, root)
  local.clear(chosen!.grant)
  selection = undefined
  assert.equal(await folders.request('atlas', root, request), undefined)
  assert.equal(await folders.request('jasper', root, { ...request, id: 'copy' }), undefined)
  assert.equal(await folders.request('jasper', other, request), undefined)
  assert.equal(
    await new FavoriteFolders(local, undefined, owner, choose, remoteDenied).request('jasper', root, request),
    undefined,
  )
  generation++
  assert.equal(await folders.request('jasper', root, request), undefined)
  selection = root
  const granted = await folders.request('jasper', root, request)
  selection = undefined
  await rename(root, join(home, 'Moved'))
  selection = root
  await assert.rejects(
    folders.request('jasper', root, { ...request, id: 'picker-moved' }),
    /moved or is unavailable/,
  )
  selection = undefined
  await mkdir(root)
  await assert.rejects(local.list({ ...granted!, path: '', hidden: false }), /moved/)
  assert.equal(await folders.request('jasper', root, request), undefined)
  selection = root
  await folders.request('jasper', root, request)
  await rm(root, { recursive: true })
  await symlink(other, root)
  await assert.rejects(folders.request('jasper', root, request), /saved folder/)
  assert.equal(picks.at(-1), 'jasper|' + root)
})

test('G19 the owner or window changing during a picker cancels the grant', async () => {
  let owner = 'one'
  const local = new Folders(() => owner)
  const root = await realpath(tmpdir())
  const folders = new FavoriteFolders(
    local,
    undefined,
    () => owner,
    async () => {
      owner = 'two'
      return root
    },
    remoteDenied,
  )
  await assert.rejects(folders.request('jasper', root, request), /changed/)
  const closing: FavoriteFolders = new FavoriteFolders(
    local,
    undefined,
    () => owner,
    async () => {
      closing.clear()
      return root
    },
    remoteDenied,
  )
  await assert.rejects(closing.request('jasper', root, request), /changed/)
})

test('G19 a remote folder uses only the current gateway, checks access each time and forgets revoked grants', async () => {
  const root = '/Studio/Print'
  let confirmed = false,
    denied = false,
    approvals = 0
  const probes: unknown[] = []
  const remote = new RemoteFolders({
    identity: ({ profile }: { profile: string }) => 'gateway-A|' + profile,
    http: async (query: unknown) => {
      probes.push(query)
      return denied ? { error: 'private' } : { entries: [] }
    },
  } as unknown as RemoteFiles)
  const folders = new FavoriteFolders(
    new Folders(() => {
      throw Error('Unexpected local access')
    }),
    remote,
    (profile) => 'gateway-A|' + profile,
    async () => {
      throw Error('Unexpected Mac picker')
    },
    async (profile, path) => {
      approvals++
      assert.equal(profile, 'jasper')
      assert.equal(path, root)
      return confirmed
    },
  )
  assert.equal(await folders.request('jasper', root, request), undefined)
  assert.deepEqual(probes, [])
  confirmed = true
  const auth = await folders.request('jasper', root, request)
  assert.equal(auth?.remote, true)
  remote.clear(auth!.grant)
  assert.equal((await folders.request('jasper', root, request))?.root, root)
  assert.equal(approvals, 2)
  assert.deepEqual(
    probes,
    Array(2).fill({
      profile: 'jasper',
      path: '/api/fs/list',
      query: { path: root },
      includeDefaultProfile: true,
    }),
  )
  denied = true
  await assert.rejects(folders.request('jasper', root, request), /gateway folder is unavailable/)
  confirmed = false
  assert.equal(await folders.request('jasper', root, request), undefined)
  assert.equal(approvals, 3)
  assert.equal(probes.length, 3)
})
