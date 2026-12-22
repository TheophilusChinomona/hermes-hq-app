import assert from 'node:assert/strict'
import { test } from 'node:test'
import { workbench, type MockRPC } from './support/claw-tools'
import type { Data } from '../electron/claw/fields'
import type { LiveData } from '../src/shared/clawLive'

// Replies and validation here follow the published OpenClaw 2026.10.2 gateway.
const object = (v: unknown): v is Data => !!v && typeof v === 'object' && !Array.isArray(v)
const below = (v: unknown, path: string): string[] =>
  Array.isArray(v)
    ? [path]
    : object(v)
      ? Object.entries(v).flatMap(([key, child]) => below(child, path + '.' + key))
      : []
function removed(base: unknown, patch: unknown, path = ''): string[] {
  if (!object(base) || !object(patch)) return []
  return Object.entries(patch).flatMap(([key, value]) => {
    const at = path ? path + '.' + key : key
    const prior = base[key]
    if (Array.isArray(prior)) {
      if (!Array.isArray(value)) return [at]
      const next = value.map((v) => JSON.stringify(v))
      return prior.every((v) => next.includes(JSON.stringify(v))) ? [] : [at]
    }
    return object(prior) && !object(value) ? below(prior, at) : removed(prior, value, at)
  })
}
function configured(sourceConfig: Data, more: MockRPC = {}) {
  return workbench({
    'config.get': () => ({ hash: 'a', valid: true, sourceConfig }),
    'config.patch': ({ raw, replacePaths }) => {
      const open = removed(sourceConfig, JSON.parse(String(raw))).filter(
        (path) => !(replacePaths as string[] | undefined)?.includes(path),
      )
      if (open.length) throw Error('config.patch would remove entries from array path(s): ' + open.join(', '))
      return { ok: true, hash: 'b' }
    },
    ...more,
  })
}

test('a provider login option is offered and starts with its own ID', async () => {
  const a = workbench({
    'models.authStatus': () => ({
      providers: [{ provider: 'studio', status: 'missing', profiles: [] }],
      providerCapabilities: [
        {
          provider: 'studio',
          loginOptions: [{ id: 'studio/oauth', brandId: 'studio', label: 'Studio account', kind: 'oauth' }],
        },
      ],
    }),
    'models.authLogin': () => ({ done: true, status: 'done' }),
    'wizard.next': () => ({ done: true, status: 'done' }),
    'wizard.cancel': () => ({}),
  })
  const panel = await a.open('providers')
  await a.apply(panel, 'Sign in · Studio account')
  assert.equal(a.sent('models.authLogin')[0].authChoice, 'studio/oauth')
})

test('a fallback model can be swapped for another', async () => {
  const a = configured({ agents: { defaults: { model: { primary: 's/a', fallbacks: ['s/b', 's/c'] } } } })
  const save = async (fallbacks: string) => a.apply(await a.open('providers'), 'Edit default models', { primary: 's/a', fallbacks })
  await save('s/b\ns/d')
  await save('s/d\ns/e\ns/f')
  await save('s/c\ns/b\ns/d')
  // The gateway ignores a name it didn't need, such as for a list that only grew.
  assert.equal(a.sent('config.patch').length, 3)
})

test('a server with filtered tools can be removed', async () => {
  const a = configured({
    mcp: { servers: { notes: { command: 'notes', args: ['x'], toolFilter: { include: ['read'], exclude: ['write'] } } } },
  })
  await a.apply(await a.open('mcp'), 'Remove server')
  assert.equal(a.sent('config.patch').length, 1)
})

test('only a live standing grant can be revoked', async () => {
  const base = { agentId: 'main', cwd: '/S', cronJobName: 'Nightly', createdAtMs: 1 }
  let grants: Data[] = [
    { ...base, grantId: 'live', command: 'ls', expiresAtMs: null, revokedAtMs: null, revokedBy: null },
    { ...base, grantId: 'old', command: 'pwd', expiresAtMs: 1780000000000, revokedAtMs: null },
  ]
  const a = workbench({
    'exec.approval.grants.list': () => ({ grants }),
    'exec.approval.grants.revoke': ({ grantId }) => {
      grants = grants.map((g) => (g.grantId === grantId ? { ...g, revokedAtMs: 1790000000000, revokedBy: 'HQ' } : g))
      return { outcome: 'revoked' }
    },
  })
  const section = (p: Awaited<ReturnType<typeof a.open>>) => p.groups.find((g) => g.title === 'Allowed without asking')!.rows
  const view = await a.open('decisions')
  assert.deepEqual(section(view).map((r) => r.actions?.length), [1, 0])
  assert.match(section(view)[1].detail!, /Expired/)
  const after = await a.apply(view, 'Revoke grant')
  assert.match(section(after)[0].detail!, /Revoked/)
  assert.deepEqual(section(after)[0].actions, [])
})

test('Back leaves a live terminal after the gateway reconnects', async () => {
  const session = { sessionId: 'one', shell: '/bin/zsh', cwd: '/S', attached: false, owner: 'conn', createdAtMs: 1 }
  const a = workbench({
    'terminal.list': () => ({ sessions: [session] }),
    'terminal.attach': () => ({ ...session, buffer: 'hi', seq: 2 }),
    'terminal.input': () => ({ ok: true }),
    'terminal.resize': () => ({ ok: true }),
  })
  const view = await a.apply(await a.visit(await a.open('liveWorkspace'), 'Terminal'), 'Attach')
  await a.stream(view, { action: 'start' })
  a.event('connection.closed', {})
  a.state.epoch = 'second'
  const back = { profile: 'main', page: view.id }
  await assert.rejects(a.service.run({ ...back, action: 'refresh' }), /changed/)
  await assert.rejects(a.service.run({ ...back, profile: 'maple', action: 'back' }), /changed/)
  const { panel } = await a.service.run({ ...back, action: 'back' })
  assert.equal(panel?.title, 'Terminal')
  assert.equal(panel?.live, undefined)
  assert.ok(a.actions(panel!).some((c) => c.label === 'Attach'))
})

test('a saved gateway screenshot is shown when the screencast is unavailable', async () => {
  const jpeg = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/wAALCAABAAEBAREA/9k=', 'base64')
  const packets: LiveData[] = []
  const read: string[] = []
  const path = '/Samples/.openclaw/media/browser/a.jpg'
  const a = workbench(
    {
      'browser.request': (q) => {
        if (q.path === '/') return { running: true }
        if (q.path === '/tabs') return { tabs: [{ targetId: 'A', url: 'https://sample.example/' }] }
        if (q.path === '/screencast') throw Error('Browser screencast is not available for this profile.')
        if (q.path === '/screenshot') return { ok: true, path, targetId: 'A', url: 'https://sample.example/' }
        return { ok: true }
      },
    },
    {
      gateway: () => 'ws://127.0.0.1:1/',
      live: ({ data }) => packets.push(data),
      ...({ media: async (source: string) => (read.push(source), jpeg) } as object),
    },
  )
  const view = await a.apply(await a.visit(await a.open('liveWorkspace'), 'Browser'), 'Watch tab')
  await a.stream(view, { action: 'start' })
  assert.ok(packets.some((d) => d.kind === 'frame' && d.fallback), JSON.stringify(packets))
  assert.deepEqual(read, [path])
})

test('a board description the gateway keeps is not reported as cleared', async () => {
  let board: Data = { id: 'press', name: 'Press', description: 'Old words', color: 'red' }
  const a = workbench({
    'workboard.cards.list': () => ({ boards: [board], cards: [] }),
    'workboard.boards.upsert': (q) => {
      // normalizeBoundedString: a blank value falls back to the saved one.
      board = { ...board, ...Object.fromEntries(Object.entries(q).filter(([, v]) => String(v).trim())) }
      return { board }
    },
  })
  const open = async () => a.visit(await a.open('workboard'), 'Open board')
  const kept = await a.apply(await open(), 'Edit board', { name: 'Press', description: '', color: 'red' })
  assert.equal(board.description, 'Old words')
  assert.match(kept.notice!, /kept the (?:old|previous|existing) description/i)
  const saved = await a.apply(await open(), 'Edit board', { name: 'Press', description: 'New words', color: 'red' })
  assert.equal(saved.notice, 'Board updated.')
})
