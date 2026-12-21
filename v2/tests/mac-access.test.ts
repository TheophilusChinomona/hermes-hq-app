import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MacAccess, type MacBridge, forgetMacAccess, macFile } from '../electron/macAccess'
import { accessWire, mailDraft, requestOf, scopesFor, validGrants } from '../electron/macRequests'
import type { HttpRequest } from '../electron/gatewayHttp'
import { accessKinds, toggleGrant, type AccessGrant } from '../src/shared/macAccess'
import { allowsRead } from '../src/shared/readOnly'
import { railAvailable } from '../src/shared/rail'
import type { HostInfo } from '../src/shared/types'

type Data = Record<string, unknown>
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function fixtures() {
  const host = {
    approve: true,
    permission: 'allowed',
    permissions: {} as Record<string, string>,
    authorize: undefined as undefined | (() => Promise<Data>),
    registration: undefined as undefined | ((access: Data) => Data),
    deleteReply: undefined as Data | undefined,
    storageLocked: false,
    visible: true,
    writable: true,
    offline: false,
    accept: true,
    supported: true,
    approvals: 0,
    requests: [] as unknown[],
    perform: async (request: Data): Promise<Data> => {
      if (request.action === 'compose') return { status: 'done' }
      switch (request.op) {
        case 'contacts.search':
          return { status: 'done', result: { count: 0, contacts: [] } }
        case 'location.get':
          return { status: 'done', result: { precision: 'city', place: { city: 'Example' } } }
        case 'calendar.create':
          return { status: 'done', result: { event: { id: 'paper' } } }
        case 'reminders.create':
          return { status: 'done', result: { reminder: { id: 'reminder' } } }
        case 'reminders.update':
          return { status: 'done', result: { reminder: { id: (request.args as Data).id } } }
        case 'photos.get':
          return photoReply()
        case 'calendar.list':
          return { status: 'done', result: { count: 0, events: [], calendars: [] } }
        case 'reminders.list':
          return { status: 'done', result: { count: 0, reminders: [], lists: [] } }
        case 'photos.search':
          return { status: 'done', result: { count: 0, photos: [] } }
        default:
          return { status: 'failed' }
      }
    },
  }
  const calls: HttpRequest[] = [],
    native: Data[] = []
  let saved: unknown
  const bridge: MacBridge = async (q) => {
    native.push(q)
    const permission = (kind: string) => host.permissions[kind] ?? host.permission
    if (q.action === 'authorize')
      return host.authorize ? host.authorize() : { permission: permission(String(q.kind)) }
    if (q.action === 'status') return Object.fromEntries(accessKinds.map((kind) => [kind, permission(kind)]))
    if (q.action === 'cancel') return {}
    return host.perform(q)
  }
  const open = () =>
    new MacAccess({
      account: 'test-account',
      native: bridge,
      file: {
        read: () =>
          structuredClone(saved) as ReturnType<ConstructorParameters<typeof MacAccess>[0]['file']['read']>,
        write: (record) => {
          if (host.storageLocked) throw Error('No storage')
          saved = structuredClone(record)
        },
      },
      approve: async () => {
        host.approvals++
        if (!host.approve) throw Error('Cancelled')
      },
      writable: () => host.writable,
      visible: () => host.visible,
      privacy: async () => {},
      http: async (request) => {
        assert.equal(request.profile, 'default')
        assert.match(
          request.path,
          /^\/api\/plugins\/hermes-hq-push\/device-access\/[0-9a-f-]{36}(?:\/(?:pending|(?:files|results)\/[0-9a-f]{32}))?$/,
        )
        calls.push(request)
        if (host.offline) throw Error('secret-specific-transport-failure')
        if (request.method === 'PUT') {
          const access = (request.body as Data).access as Data
          return {
            ok: true,
            access: host.registration ? host.registration(access) : host.supported ? access : {},
          }
        }
        if (request.method === 'DELETE' && host.deleteReply) return host.deleteReply
        if (request.path.endsWith('/pending')) return { requests: host.requests }
        return { ok: true, accepted: host.accept }
      },
    })
  let mac = open()
  const run = (q: Parameters<MacAccess['run']>[0]) => mac.run(q)
  const status = () => run({ action: 'status' })
  const save = async (...grants: AccessGrant[]) =>
    run({ action: 'save', grants, revision: (await status()).revision })
  const sync = () => run({ action: 'sync' })
  const operations = () => native.filter((q) => q.action === 'perform')
  const replies = () => calls.filter((c) => c.path.includes('/results/')).map((c) => c.body as Data)
  return {
    save,
    status,
    sync,
    run,
    operations,
    replies,
    host,
    native,
    calls,
    mac: () => mac,
    file: {
      read: () =>
        structuredClone(saved) as ReturnType<ConstructorParameters<typeof MacAccess>[0]['file']['read']>,
    },
    restart: () => {
      mac.close()
      mac = open()
    },
    close: () => mac.close(),
  }
}
const sample = (op: string, n = 1, args: Data = {}) => ({
  op,
  id: n.toString(16).padStart(32, '0'),
  profile: 'jasper',
  created: Date.now() / 1000,
  args,
})
// Marker-only transport fixture. The native suite renders and decodes a real bitmap.
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 2, 0xff, 0xd9])
function photoReply(id = 'selection') {
  return {
    status: 'done',
    result: { type: 'image/jpeg', bytes: jpeg.length, photo: { id, kind: 'photo' } },
    file: { data: jpeg.toString('base64') },
  }
}

test('Mac sharing scopes enforce opt-in, location precision, photo lookup and platform availability', () => {
  const levels = toggleGrant([], 'location.exact', true)
  assert.deepEqual(levels, ['location.city', 'location.address', 'location.exact'])
  assert.deepEqual(toggleGrant(levels, 'location.address', false), ['location.city'])
  assert.equal(validGrants(['location.locked']), false)
  assert.equal(validGrants(['photos.send']), false)
  assert.equal(validGrants(['bogus']), false)
  assert.deepEqual(toggleGrant([], 'photos.send', true), ['photos.find', 'photos.send'])
  assert.deepEqual(accessWire(['contacts.birthday']), {
    contacts: { phone: false, email: false, address: false, birthday: true },
  })
  assert.deepEqual(
    scopesFor(
      requestOf(sample('contacts.search', 1, { fields: ['email', 'phone'] }))!,
      ['contacts.email', 'contacts.birthday'],
      true,
    ),
    ['email'],
  )
  assert.equal(
    railAvailable('device-access', { platform: 'darwin', nativeWorkspace: false } as HostInfo),
    true,
  )
  assert.equal(railAvailable('device-access', { platform: 'darwin', engine: 'openclaw' } as HostInfo), false)
  assert.equal(allowsRead('macAccess', { action: 'save' }), false)
  assert.equal(allowsRead('macAccess', { action: 'stop' }), true)
  assert.equal(allowsRead('macAccess', { action: 'compose' }), false)
})
test('Mac permissions require explicit approval, reject old reviews and leave disabled accounts idle', async (t) => {
  const a = fixtures()
  t.after(a.close)
  const initial = await a.status()
  a.mac().start()
  assert.equal(a.calls.length, 0)
  a.host.approve = false
  await assert.rejects(a.save('contacts.phone'), /Cancelled/)
  a.host.approve = true
  a.host.permission = 'denied'
  await assert.rejects(a.save('contacts.phone'), /System Settings/)
  assert.equal(a.calls.length, 0)
  a.host.permission = 'allowed'
  await a.save('contacts.email')
  await assert.rejects(
    a.run({ action: 'save', revision: initial.revision, grants: ['contacts.phone'] }),
    /changed/,
  )
  assert.equal(a.calls[0].method, 'PUT')
  assert.doesNotMatch(JSON.stringify(a.calls[0]), /test-account/)
  assert.deepEqual((await a.status()).grants, ['contacts.email'])
  await a.save()
  assert.equal(a.calls.at(-1)?.method, 'DELETE')
  assert.equal(a.host.approvals, 3)
})
test('Malicious, old, unknown, duplicate and unshared requests never reach a Mac data store', async (t) => {
  const a = fixtures()
  t.after(a.close)
  await a.save('contacts.email', 'drafts.email')
  const good = sample('contacts.search', 8, { query: 'Dana', fields: ['phone', 'email'] })
  a.host.requests = [
    { ...good, id: '../not-a-request' },
    { ...good, id: 'e'.repeat(32), op: 'constructor' },
    sample('drafts.create', 1, { kind: 'text' }),
    sample('contacts.search', 2, { fields: ['birthday'] }),
    sample('reminders.update', 3),
    sample('photos.get', 4),
    { ...sample('contacts.search', 5), created: Date.now() / 1000 - 601 },
    good,
    good,
  ]
  a.host.perform = async () => ({ status: 'done', result: { count: 1, contacts: [{ name: 'Test Person' }] } })
  const view = await a.sync()
  assert.equal(a.operations().length, 1)
  assert.deepEqual(a.operations()[0].scopes, ['email'])
  assert.deepEqual(
    a.replies().map((r) => r.status),
    [...Array(5).fill('unavailable'), 'done'],
  )
  assert.equal(view.recent.length, 6)
  assert.doesNotMatch(JSON.stringify(view), /Test Person|Dana|000000000000000/)
})
test('The same unconfirmed calendar change is never executed twice after restart or clearing history', async (t) => {
  const a = fixtures()
  t.after(a.close)
  a.host.accept = false
  await a.save('calendar.write')
  a.host.requests = [sample('calendar.create', 1, { title: 'Draft paper', start: '2028-05-02' })]
  const after = await a.sync()
  assert.equal(after.recent[0].outcome, 'undelivered')
  await a.run({ action: 'clear' })
  a.restart()
  a.host.accept = true
  await a.sync()
  assert.equal(a.operations().length, 1)
  assert.equal(a.replies().at(-1)?.status, 'failed')
  assert.doesNotMatch(JSON.stringify((await a.status()).recent), /Draft paper/)
})
test('Access revoked during an in-flight search prevents delivery and survives offline failures', async (t) => {
  const a = fixtures()
  t.after(a.close)
  await a.save('contacts.email')
  let resume!: (r: Data) => void, start!: () => void
  const started = new Promise<void>((r) => {
    start = r
  })
  a.host.perform = () =>
    new Promise<Data>((resolve) => {
      resume = resolve
      start()
    })
  a.host.requests = [sample('contacts.search', 1, { query: 'Lee' })]
  const read = a.sync()
  await started
  a.host.offline = true
  const off = a.run({ action: 'stop' })
  // Off completes even if the device never returns from its search.
  const stopped = await off
  assert.match(stopped.notice!, /off on this Mac/)
  assert.equal(stopped.recent[0].outcome, 'undelivered')
  assert.doesNotMatch(JSON.stringify(stopped.recent), /Lee|query|00000000/)
  assert.equal(a.native.find((r) => r.action === 'cancel')?.token, a.operations()[0].token)
  resume({ status: 'done', result: { name: 'Lee' } })
  await read
  assert.equal(a.replies().length, 0)
  a.restart()
  a.host.offline = false
  assert.deepEqual((await a.sync()).grants, [])
  assert.equal(a.calls.at(-1)?.method, 'DELETE')
  a.host.writable = false
  await assert.rejects(a.sync(), /paused/)
})
test('A locked or hidden Mac denies location both before and after capture without explicit permission', async (t) => {
  const a = fixtures()
  t.after(a.close)
  await a.save('location.city')
  a.host.requests = [sample('location.get')]
  a.host.visible = false
  await a.sync()
  assert.equal(a.operations().length, 0)
  a.host.visible = true
  a.host.requests = [sample('location.get', 2)]
  a.host.perform = async () => {
    a.host.visible = false
    return { status: 'done', result: { precision: 'city', place: { city: 'Fictional Square' } } }
  }
  await a.sync()
  assert.equal(a.replies().at(-1)?.status, 'unavailable')
  assert.doesNotMatch(JSON.stringify(a.replies()), /Fictional Square/)
  a.host.requests = []
  await a.save('location.city', 'location.locked')
  a.host.requests = [sample('location.get', 3)]
  await a.sync()
  assert.equal(a.replies().at(-1)?.status, 'done')
})
test('Photo files upload only with explicit consent and never enter a request log or result body', async (t) => {
  const a = fixtures()
  t.after(a.close)
  await a.save('photos.find')
  a.host.requests = [sample('photos.get', 1, { id: 'selection' })]
  await a.sync()
  assert.equal(a.operations().length, 0)
  await a.save('photos.find', 'photos.send')
  assert.equal(a.operations().length, 0, 'approval cannot revive a denied transfer')
  a.host.requests = [sample('photos.get', 2, { id: 'selection' })]
  const v = await a.sync()
  assert.match(a.calls.at(-2)!.path, /\/files\//)
  assert.equal(a.replies().at(-1)?.status, 'done')
  assert(!JSON.stringify([v, a.replies()]).includes(jpeg.toString('base64')))
  await a.sync()
  assert.equal(a.calls.filter((call) => call.path.includes('/files/')).length, 1)
  a.host.requests = [sample('photos.get', 3, { id: 'selection' })]
  a.host.accept = false
  await a.sync()
  assert.equal(a.replies().at(-1)?.status, 'failed')
})
test('Email requests remain reviewable drafts and reject header injection, stale or hidden destinations', async (t) => {
  const a = fixtures()
  t.after(a.close)
  const args = { kind: 'email', to: ['dana@example.test'], subject: 'Press', body: 'Fictional note' }
  await a.save('drafts.email')
  const first = sample('drafts.create', 8, args)
  for (const patch of [
    { subject: 'title\r\nbcc:private' },
    { to: ['a@example.org?bcc=x'] },
    { kind: 'text' },
    { cc: [''] },
  ])
    assert.throws(() => mailDraft(requestOf({ ...first, args: { ...args, ...patch } })!))
  a.host.requests = [first]
  const view = await a.sync()
  assert.equal(view.drafts.length, 1)
  assert.equal(a.operations().length, 0)
  assert.doesNotMatch(JSON.stringify(a.replies()), /Fictional note/)
  await a.run({ action: 'compose', id: first.id })
  assert.equal(a.native.filter((n) => n.action === 'compose').length, 1)
  await a.run({ action: 'discard', id: first.id })
  await assert.rejects(a.run({ action: 'compose', id: first.id }), /no longer/)
})

test('Unsupported plugin switches do not expose pending requests until the gateway accepts them', async (t) => {
  const a = fixtures()
  t.after(a.close)
  a.host.supported = false
  assert.match((await a.save('contacts.phone')).notice!, /Install or update/)
  assert.deepEqual(
    a.calls.map((x) => x.method),
    ['PUT'],
  )
  assert.equal(a.operations().length, 0)
  a.host.supported = true
  a.host.requests = [sample('contacts.search', 1, { query: 'Dana' })]
  assert.equal((await a.sync()).notice, undefined)
  assert.equal(a.operations().length, 1)
})
test('Removing a saved account forgets only a registered device on that gateway and handles an offline gateway', async (t) => {
  const a = fixtures()
  t.after(a.close)
  const calls: string[] = []
  const forget = () =>
    forgetMacAccess(a.file, async (path, init) => {
      assert.equal(init?.method, 'DELETE')
      assert.equal(init?.redirect, 'error')
      calls.push(path)
      return Response.json({ ok: true })
    })
  assert.equal(await forget(), true)
  assert.deepEqual(calls, [])
  await a.save('location.city')
  assert.equal(await forget(), true)
  assert.deepEqual(calls, [a.calls[0].path])
  assert.equal(
    await forgetMacAccess(a.file, async () => {
      throw Error('offline')
    }),
    false,
  )
  await a.run({ action: 'stop' })
  assert.equal(await forget(), true)
  assert.equal(calls.length, 1)
})

test('A saved registration resumes after relaunch and refuses unexpected enabled switches', async (t) => {
  const a = fixtures()
  t.after(a.close)
  await a.save('contacts.phone')
  const original = a.calls[0]
  a.calls.length = 0
  a.host.registration = (access) => ({ ...access, photos: { find: true, send: true } })
  a.host.requests = [sample('contacts.search', 1, { query: 'Example' })]
  a.restart()
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(a.calls, [], 'opening the window does not start a gateway connection')
  a.host.writable = false
  a.mac().start()
  assert.deepEqual(a.calls, [], 'the roster is unavailable or read-only')
  a.host.writable = true
  a.mac().start()
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(a.calls, [original])
  assert.equal(a.operations().length, 0)
  assert.match((await a.status()).notice!, /Install or update/)
  a.host.registration = (access) => ({ ...access, photos: { find: false } })
  await a.sync()
  assert.equal(a.operations().length, 1)
  assert.equal(a.host.approvals, 1)
  a.host.deleteReply = {}
  assert.equal((await a.run({ action: 'stop' })).notice, undefined)
  assert.equal(a.file.read()?.registered, false)
})

test('Stopping during a native consent change cannot re-enable or register the account', async (t) => {
  const a = fixtures()
  t.after(a.close)
  const prompt = deferred<Data>()
  const started = deferred<void>()
  a.host.authorize = () => {
    started.resolve()
    return prompt.promise
  }
  const saving = assert.rejects(a.save('contacts.phone', 'calendar.read'), /access changed|paused/)
  await started.promise
  await a.run({ action: 'stop' })
  prompt.resolve({ permission: 'allowed' })
  await saving
  assert.deepEqual((await a.status()).grants, [])
  assert.equal(a.native.filter((call) => call.action === 'authorize').length, 1)
  assert.deepEqual(a.calls, [])
})

test('Revocation and a read-only account block in-flight changes without losing replay protection', async (t) => {
  const a = fixtures()
  t.after(a.close)
  await a.save('reminders.write')
  const change = sample('reminders.create', 1, { title: 'Studio notes', due: '2028-11-05' })
  a.host.requests = [change, change]
  const result = deferred<Data>()
  const started = deferred<void>()
  a.host.perform = () => {
    started.resolve()
    return result.promise
  }
  const sync = a.sync()
  await started.promise
  a.host.writable = false
  a.mac().pause()
  await sync
  result.resolve({ status: 'done', result: { reminder: { id: 'held', title: 'Studio notes' } } })
  assert.equal(a.replies().length, 0)
  assert.equal((await a.status()).recent[0].outcome, 'undelivered')
  await assert.rejects(a.sync(), /paused/)
  a.host.writable = true
  a.restart()
  await a.sync()
  assert.equal(a.operations().length, 1)
  assert.match(String(a.replies().at(-1)?.error), /Already handled/)
  assert.doesNotMatch(JSON.stringify(a.file.read()), /Studio notes|held/)
})

test('Conflicting IDs, stale and future requests, malformed filters and targets never reach a store', async (t) => {
  const a = fixtures()
  t.after(a.close)
  await a.save(
    'contacts.email',
    'calendar.read',
    'calendar.write',
    'reminders.read',
    'reminders.write',
    'photos.find',
    'photos.send',
    'location.city',
  )
  const conflict = sample('reminders.create', 1, { title: 'First' })
  const invalid = [
    sample('calendar.create', 2, { title: 'Missing start' }),
    sample('calendar.create', 3, { title: 'Wrong target', start: '2028-05-03', calendar: 42 }),
    sample('calendar.list', 4, { calendar: '' }),
    sample('calendar.create', 5, { title: 'Flag', start: '2028-05-03', all_day: 1 }),
    sample('reminders.update', 6, { id: 'old' }),
    sample('reminders.update', 7, { id: 'old', completed: 1 }),
    sample('reminders.update', 8, { id: 'old', due: 'tomorrow' }),
    sample('reminders.create', 9, { list: ' ', title: 'Title' }),
    sample('reminders.list', 10, { include_completed: 'yes' }),
    sample('contacts.search', 11, { fields: ['email'] }),
    sample('contacts.search', 12, { query: 'Person', fields: ['email', false] }),
    sample('photos.search', 13, { near: { latitude: true, longitude: 5 } }),
    sample('photos.get', 14, { id: '', max_pixels: true }),
    sample('location.get', 15, { precision: 42 }),
    { ...conflict, id: 'a'.repeat(32), created: Date.now() + 36000 },
    { ...conflict, id: 'b'.repeat(32), created: Date.now() - 601000 },
    { ...conflict, id: 'c'.repeat(32), created: 'today' },
  ]
  a.host.requests = [conflict, { ...conflict, args: { title: 'Second' } }, ...invalid]
  await a.sync()
  assert.equal(a.operations().length, 0)
  assert.equal(a.replies().length, 1 + invalid.length)
  assert(a.replies().every((reply) => reply.status !== 'done'))
  assert.match(String(a.replies()[0].error), /Conflicting/)
  assert.equal(requestOf({ ...conflict, profile: '../other' }), undefined)
  assert.equal(requestOf({ ...conflict, profile: 'all' }), undefined)
  assert.equal(requestOf({ ...conflict, args: { large: 'x'.repeat(16384) } }), undefined)
  const cyclic: Data = {}
  cyclic.self = cyclic
  assert.equal(requestOf({ ...conflict, args: cyclic }), undefined)
})

test('Malformed duplicates and conflicts beyond the polling limit invalidate the entire request ID', async (t) => {
  const a = fixtures()
  t.after(a.close)
  await a.save('reminders.write')
  const create = sample('reminders.create', 1, { title: 'Paper' })
  const other = sample('reminders.create', 2, { title: 'Ink' })
  a.host.requests = [
    { ...other, args: [] },
    other,
    ...Array(18).fill(create),
    { ...create, profile: 'atlas' },
    sample('reminders.create', 3, { title: 'Next page' }),
  ]
  const first = await a.sync()
  assert.equal(a.operations().length, 0)
  assert.equal(first.recent.length, 2)
  assert.equal(a.replies().length, 2)
  assert(a.replies().every((reply) => /Conflicting/.test(String(reply.error))))
  a.host.requests = [other, create]
  await a.sync()
  assert.equal(a.operations().length, 0)
  assert.equal((await a.status()).recent.length, 2)
})

test('An expiring request keeps its original deadline through native work and loses its late result', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2028, 5, 22) })
  const a = fixtures()
  t.after(a.close)
  await a.save('photos.find', 'photos.send', 'calendar.write')
  const photo = sample('photos.get', 1, { id: 'selection' })
  const event = sample('calendar.create', 2, { title: 'Late', start: '2028-07-08' })
  a.host.requests = [photo, event]
  t.mock.timers.tick(599000)
  a.host.perform = async () => {
    t.mock.timers.tick(1000)
    return photoReply()
  }
  const view = await a.sync()
  assert.equal(a.operations().length, 1)
  assert.equal(a.operations()[0].expires, photo.created * 1000 + 600000)
  assert(!a.calls.some((q) => q.path.includes('/files/')))
  assert(a.replies().every((reply) => reply.status === 'unavailable'))
  assert.equal(view.recent.length, 2)
  assert.doesNotMatch(JSON.stringify([view, a.replies()]), /selection|Late|image\/jpeg/)
})

test('A failed local receipt write blocks native changes before any side effect', async (t) => {
  const a = fixtures()
  t.after(a.close)
  await a.save('calendar.write')
  a.host.requests = [sample('calendar.create', 1, { title: 'Paper', start: '2028-05-01' })]
  a.host.storageLocked = true
  await a.sync()
  assert.equal(a.operations().length, 0)
  assert.equal(a.replies().length, 0)
  a.host.storageLocked = false
  await a.sync()
  assert.equal(a.operations().length, 1)
  assert.equal(a.replies()[0].status, 'done')
})

test('A limited Contacts search preserves duplicate names while projecting requested, granted fields only', async (t) => {
  const a = fixtures()
  t.after(a.close)
  a.host.permission = 'limited'
  await a.save('contacts.email', 'contacts.phone')
  const args = { query: 'Dana', fields: ['email', 'address'] }
  const lookup = sample('contacts.search', 1, args)
  a.host.requests = [lookup, lookup]
  a.host.perform = async () => ({
    status: 'done',
    result: {
      count: 99,
      ignored: 'hidden',
      contacts: ['paper', 'ink'].map((name) => ({
        name: 'Dana',
        organization: name,
        phones: [{ value: 'hidden' }],
        addresses: [{ value: 'hidden' }],
        account: 'hidden',
        emails: [{ label: 'work', value: name + '@example.test', extra: 'hidden' }],
      })),
    },
  })
  const view = await a.sync()
  assert.deepEqual(a.operations()[0].scopes, ['email'])
  assert.equal(view.recent.length, 1)
  assert.equal(view.recent[0].count, 2)
  assert.deepEqual(a.replies()[0].result, {
    contacts: ['paper', 'ink'].map((name) => ({
      name: 'Dana',
      organization: name,
      emails: [{ label: 'work', value: name + '@example.test' }],
    })),
    count: 2,
  })
  assert.doesNotMatch(JSON.stringify(view), /Dana|paper|example.test|hidden/)
  a.host.permission = 'denied'
  a.host.requests = [sample('contacts.search', 2, args)]
  await a.sync()
  assert.equal(a.operations().length, 1)
  assert.equal(a.replies().at(-1)?.status, 'unavailable')
  a.host.permission = 'allowed'
  a.host.perform = async () => {
    a.host.permission = 'limited'
    return { status: 'done', result: { contacts: [{ name: 'withdrawn' }] } }
  }
  a.host.requests = [sample('contacts.search', 3, args)]
  await a.sync()
  assert.equal(a.replies().at(-1)?.status, 'unavailable')
  assert.doesNotMatch(JSON.stringify(a.replies()), /withdrawn/)
})

test('Location replies honor the lower precision, OS accuracy, lock state and the latest consent date', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2028, 2, 12) })
  const a = fixtures()
  t.after(a.close)
  const location = ['location.city', 'location.address', 'location.exact', 'location.locked'] as const
  await a.save(...location)
  a.host.perform = async (q) => {
    const precision = (q.args as Data).precision
    return {
      status: 'done',
      result: {
        precision,
        place: { city: 'Example', address: 'Fictional Street' },
        coordinates: { latitude: 5, longitude: 12, accuracy_m: 100 },
        approximate: precision === 'exact',
      },
    }
  }
  a.host.requests = ['city', 'address', 'exact'].map((precision, i) =>
    sample('location.get', i + 1, { precision }),
  )
  await a.sync()
  const [city, address, rough] = a.replies().map((r) => r.result as Data)
  assert.deepEqual(city, { precision: 'city', place: { city: 'Example' } })
  assert.deepEqual(address, { precision: 'address', place: { city: 'Example', address: 'Fictional Street' } })
  assert.equal(rough.precision, 'approximate')
  assert.doesNotMatch(JSON.stringify(rough), /Street|latitude|accuracy_m/)
  a.host.visible = false
  a.host.permissions.location = 'limited'
  a.host.requests = [sample('location.get', 4, { precision: 'address' })]
  await a.sync()
  assert.equal(a.operations().length, 3)
  assert.equal(a.replies().at(-1)?.status, 'unavailable')
  a.host.visible = true
  const old = sample('location.get', 5, { precision: 'exact' })
  t.mock.timers.tick(250)
  a.host.requests = [old]
  await a.save('location.city')
  assert.equal(a.operations().length, 3)
  assert.match(String(a.replies().at(-1)?.error), /expired/)
  a.host.requests = [sample('location.get', 6, { precision: 'exact' })]
  a.host.perform = async () => ({
    status: 'done',
    result: {
      precision: 'city',
      place: { city: 'Example', address: 'hidden' },
      coordinates: { latitude: 5 },
    },
  })
  await a.sync()
  assert.deepEqual(a.operations().at(-1)?.scopes, ['city'])
  assert.deepEqual(a.replies().at(-1)?.result, city)
  assert.equal(a.host.approvals, 1)
})

test('Calendar and Reminders keep read, write, named targets and OS write-only permission separate', async (t) => {
  const a = fixtures()
  t.after(a.close)
  a.host.permissions.calendar = 'limited'
  await assert.rejects(a.save('calendar.read'), /System Settings/)
  await a.save('calendar.write', 'reminders.read')
  const event = { title: 'Studio', start: '2028-03-12' }
  a.host.requests = [
    sample('calendar.list', 1),
    sample('calendar.create', 2, event),
    sample('calendar.create', 3, { ...event, calendar: 'Other' }),
    sample('reminders.list', 4, { list: 'Press' }),
    sample('reminders.create', 5, { title: 'Paper' }),
    sample('reminders.update', 6, { id: 'ink', completed: true }),
  ]
  a.host.perform = async (q) => ({
    status: 'done',
    result:
      q.op === 'calendar.create'
        ? { event: { id: 'one', title: 'hidden', calendar: 'hidden' } }
        : { reminders: [], count: 0 },
  })
  await a.sync()
  assert.deepEqual(
    a.operations().map((q) => [q.op, q.scopes]),
    [
      ['calendar.create', ['write']],
      ['reminders.list', ['read']],
    ],
  )
  assert.deepEqual(a.replies()[1].result, { event: { id: 'one' } })
  assert.doesNotMatch(JSON.stringify(a.replies()), /hidden/)
  a.host.requests = []
  a.host.permissions.calendar = 'allowed'
  await a.save('calendar.read', 'calendar.write', 'reminders.write')
  a.host.permissions.calendar = 'limited'
  a.host.requests = [
    sample('calendar.list', 7),
    sample('calendar.create', 8, event),
    sample('reminders.list', 9),
    sample('reminders.update', 10, { id: 'ink', completed: true }),
    sample('reminders.create', 11, { title: 'Paper' }),
  ]
  a.host.perform = async (q) => ({
    status: 'done',
    result:
      q.op === 'calendar.create'
        ? { event: { id: 'two', notes: 'hidden' } }
        : { reminder: { id: 'ink', title: 'hidden', notes: 'secret' } },
  })
  await a.sync()
  assert.deepEqual(
    a
      .operations()
      .slice(2)
      .map((q) => [q.op, q.scopes]),
    [
      ['calendar.create', ['write']],
      ['reminders.update', ['write']],
      ['reminders.create', ['write']],
    ],
  )
  assert.deepEqual(
    a
      .replies()
      .slice(-2)
      .map((r) => r.result),
    [{ reminder: { id: 'ink' } }, { reminder: { id: 'ink' } }],
  )
  assert.doesNotMatch(JSON.stringify(a.replies()), /hidden|secret/)
  await a.sync()
  assert.equal(a.operations().length, 5)
})

test('Photo transfers require a current grant, the selected asset, valid JPEG bytes and one Bot owner', async (t) => {
  const a = fixtures()
  t.after(a.close)
  a.host.permissions.photos = 'limited'
  await a.save('photos.find', 'photos.send')
  const get = (n: number) => sample('photos.get', n, { id: 'selection' })
  const malformed = [
    photoReply('different'),
    { ...photoReply(), file: { data: '/9j/YQ==' } },
    { ...photoReply(), file: { data: jpeg.toString('base64') + '!' } },
    { ...photoReply(), result: { ...photoReply().result, bytes: jpeg.length + 1 } },
    { status: 'failed', error: 'missing' },
  ]
  a.host.requests = malformed.map((_, i) => get(i + 1))
  a.host.perform = async () => malformed.shift()!
  await a.sync()
  assert.equal(a.calls.filter((q) => q.path.includes('/files/')).length, 0)
  assert(a.replies().every((r) => r.status === 'failed'))
  a.host.requests = [get(6)]
  a.host.perform = async () => {
    a.host.permissions.photos = 'denied'
    return photoReply()
  }
  await a.sync()
  assert.equal(a.replies().at(-1)?.status, 'unavailable')
  assert.equal(a.calls.filter((q) => q.path.includes('/files/')).length, 0)
  a.host.permissions.photos = 'limited'
  a.host.perform = async () => photoReply()
  a.host.requests = [get(7), { ...get(8), profile: 'atlas' }]
  await a.sync()
  const [one, two] = a.operations().slice(-2)
  assert.notEqual(one.device, two.device)
  a.mac().pause()
  a.host.requests = [get(9)]
  await a.sync()
  assert.notEqual(a.operations().at(-1)?.device, one.device)
  assert.doesNotMatch(JSON.stringify(a.file.read()), /selection|image\/jpeg|photo.jpg/)
})

test('Manual email review rejects attachments, hidden headers and text drafts and expires local copies after one day', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2028, 5, 22) })
  const a = fixtures()
  t.after(a.close)
  await a.save('drafts.email')
  const mail = {
    kind: 'email',
    to: ['dana+paper@example.test', 'ink@example.test'],
    cc: ['studio@example.test'],
    subject: 'Proof & color?',
    body: 'Line one\nLine two &bcc=literal',
  }
  const first = sample('drafts.create', 1, mail)
  a.host.requests = [
    first,
    first,
    ...[
      { attachments: ['fixture.jpg'] },
      { attachment: 'local.pdf' },
      { attachments: [{ data: 'large-fixture'.repeat(2000) }] },
      { bcc: ['other@example.test'] },
      { send: true },
      { kind: 'text' },
      { cc: ['cc@example.test\n'] },
      { subject: 'Bad\u2028Header' },
      { subject: 3 },
    ].map((patch, i) => sample('drafts.create', i + 2, { ...mail, ...patch })),
  ]
  const view = await a.sync()
  assert.equal(view.drafts.length, 1)
  assert.equal(a.replies().length, 10)
  for (const reply of a.replies().slice(1, 4)) {
    assert.match(String(reply.error), /attachments are unavailable/)
  }
  assert.match(String(a.replies().at(-1)?.error), /email recipients/)
  assert(
    a
      .replies()
      .slice(1)
      .every((r) => r.status !== 'done'),
  )
  assert.doesNotMatch(
    JSON.stringify([a.replies(), view.recent]),
    /example.test|color|Line|fixture.jpg|large-fixture/,
  )
  assert(!a.native.some((q) => ['authorize', 'compose', 'perform'].includes(String(q.action))))
  const opening = deferred<Data>()
  a.host.perform = async () => opening.promise
  const reviewing = a.run({ action: 'compose', id: first.id })
  await assert.rejects(a.run({ action: 'compose', id: first.id }), /Check this draft/)
  opening.resolve({ status: 'done' })
  const after = await reviewing
  assert.deepEqual(after.drafts, view.drafts)
  const handoffs = a.native.filter((q) => q.action === 'compose')
  assert.equal(handoffs.length, 1)
  assert.deepEqual(handoffs[0].draft, view.drafts[0])
  t.mock.timers.tick(86400000)
  await assert.rejects(a.run({ action: 'compose', id: first.id }), /no longer/)
  assert.deepEqual(a.file.read()?.drafts, [])
  assert.equal(a.native.filter((q) => q.action === 'compose').length, 1)
})

test('A full review queue preserves all existing drafts until discard or expiry and never opens Mail', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2028, 5, 22) })
  const a = fixtures()
  t.after(a.close)
  await a.save('drafts.email')
  const mail = (n: number) =>
    sample('drafts.create', n, { kind: 'email', to: ['paper@example.test'], body: 'Note ' + n })
  a.host.requests = Array.from({ length: 20 }, (_, i) => mail(i + 1))
  const current = (await a.sync()).drafts
  assert.equal(current.length, 20)
  a.host.requests = [mail(21)]
  assert.deepEqual((await a.sync()).drafts, current)
  assert.equal(a.replies().at(-1)?.status, 'unavailable')
  await a.run({ action: 'discard', id: current[0].id })
  a.host.requests = [mail(22)]
  const replaced = (await a.sync()).drafts
  assert.equal(replaced.length, 20)
  assert.equal(replaced[0].body, 'Note 22')
  t.mock.timers.tick(86400000)
  a.host.requests = [mail(23)]
  const after = await a.sync()
  assert.deepEqual(
    after.drafts.map((draft) => draft.body),
    ['Note 23'],
  )
  assert(!a.native.some((q) => q.action === 'compose'))
  assert.doesNotMatch(JSON.stringify([after.recent, a.replies()]), /Note \d|paper@example/)
})

test('An idempotent gateway removal accepts an empty success or an already absent registration', async (t) => {
  const a = fixtures()
  t.after(a.close)
  await a.save('contacts.birthday')
  for (const status of [204, 404, 403, 500]) {
    const ok = await forgetMacAccess(a.file, async () => new Response(null, { status }))
    assert.equal(ok, status === 204 || status === 404)
  }
})

test('A photo search can expose a rounded place but never a file, hidden metadata or a transfer', async (t) => {
  const a = fixtures()
  t.after(a.close)
  a.host.permission = 'limited'
  await a.save('photos.find')
  const selection = { id: 'ticket', kind: 'photo', width: 100, height: 50, favorite: true }
  a.host.perform = async () => ({
    status: 'done',
    result: {
      photos: [
        {
          ...selection,
          localIdentifier: 'private',
          place: { latitude: 1.23456, longitude: -2.34567, street: 'secret' },
          data: 'private',
          exif: 'private',
        },
      ],
      file: 'private',
      count: 500,
    },
    file: photoReply().file,
  })
  a.host.requests = [
    sample('photos.search', 1, {
      media: 'photo',
      favorites: true,
      near: { latitude: 1, longitude: -2, radius_km: 3 },
    }),
  ]
  await a.sync()
  assert.deepEqual(a.replies()[0].result, {
    photos: [{ ...selection, place: { latitude: 1.235, longitude: -2.346 } }],
    count: 1,
  })
  assert(!a.calls.some((q) => q.path.includes('/files/')))
  await a.run({ action: 'clear' })
  a.restart()
  await a.sync()
  assert.equal(a.operations().length, 1)
  assert.deepEqual((await a.status()).recent, [])
  assert.doesNotMatch(JSON.stringify(a.file.read()), /private|ticket|latitude|secret/)
})

test('A paused photo render cannot upload its late result or retry after re-enabling sharing', async (t) => {
  const a = fixtures()
  t.after(a.close)
  await a.save('photos.find', 'photos.send')
  const rendering = deferred<Data>()
  const started = deferred<void>()
  a.host.perform = async () => {
    started.resolve()
    return rendering.promise
  }
  a.host.requests = [sample('photos.get', 1, { id: 'selection' })]
  const checking = a.sync()
  await started.promise
  const stopped = await a.run({ action: 'stop' })
  assert.equal(stopped.recent[0].outcome, 'undelivered')
  rendering.resolve(photoReply())
  await checking
  assert.equal(a.replies().length, 0)
  await a.save('photos.find', 'photos.send')
  assert.equal(a.operations().length, 1)
  assert(!a.calls.some((q) => q.path.includes('/files/')))
  assert.equal(a.replies().at(-1)?.status, 'failed')
})

test('The private record keeps each account’s grants, receipts and local drafts separate', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'hq-access-storage-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  // Synthetic reversible cipher exercises the production record path without Keychain.
  const cipher = {
    isEncryptionAvailable: () => true,
    encryptString: (value: string) => Buffer.from(value).reverse(),
    decryptString: (value: Buffer) => Buffer.from(value).reverse().toString(),
  }
  const a = fixtures()
  t.after(a.close)
  await a.save('drafts.email')
  a.host.requests = [
    sample('drafts.create', 1, { kind: 'email', to: ['paper@example.test'], body: 'Synthetic body' }),
  ]
  await a.sync()
  const saved = a.file.read()!
  const first = macFile(dir, 'account-A', cipher)
  first.write(saved)
  assert.deepEqual(macFile(dir, 'account-A', cipher).read(), saved)
  assert.equal(macFile(dir, 'account-B', cipher).read(), undefined)
  const folder = join(dir, 'device-access')
  const [file] = await readdir(folder)
  assert.match(file, /^[a-f0-9]{64}$/)
  assert.doesNotMatch(
    await readFile(join(folder, file), 'utf8'),
    /Synthetic body|paper@example.test|drafts.email/,
  )
  assert.throws(
    () => macFile(dir, 'account-A', { ...cipher, isEncryptionAvailable: () => false }).read(),
    /secure storage/,
  )
})

test('Music grants stay independent and a wake only polls an enabled writable account', async (t) => {
  const a = fixtures()
  t.after(a.close)
  await a.mac().wake()
  assert.equal(a.calls.length, 0)
  await a.save('music.control')
  a.host.perform = async () => ({ status: 'done', result: {
    state: 'playing', item: { title: 'Fictional song', path: '/private' },
  } })
  a.host.requests = [
    sample('music.now', 1), sample('music.control', 2, { action: 'pause' }),
    sample('music.control', 3, { action: 'stop' }), sample('music.control', 4, { action: 'next', query: 'wrong' }),
  ]
  await Promise.all([a.mac().wake(), a.mac().wake()])
  assert.equal(a.operations().length, 1)
  assert.deepEqual(a.replies()[1].result, { action: 'pause' })
  assert(!JSON.stringify(a.replies()).includes('Fictional song'))
  await a.save('music.nowPlaying')
  a.host.requests = [sample('music.now', 5), sample('music.control', 6, { action: 'play' })]
  await a.mac().wake()
  assert.deepEqual(a.replies().at(-2)?.result, { state: 'playing', item: { title: 'Fictional song' } })
  assert.equal(a.replies().at(-1)?.status, 'unavailable')
  const before = a.calls.length
  a.host.writable = false
  await a.mac().wake()
  assert.equal(a.calls.length, before)
})

test('bounded inline email files stay private until manual Mail review', async (t) => {
  const a = fixtures()
  t.after(a.close)
  await a.save('drafts.email')
  const file = { name: 'Proof.txt', data: Buffer.from('paper').toString('base64') }
  const draft = { kind: 'email', to: ['dana@example.test'], body: 'Review', attachments: [file] }
  a.host.requests = [sample('drafts.create', 1, draft)]
  const view = await a.sync()
  assert.deepEqual(view.drafts[0].attachments, [{ name: 'Proof.txt', bytes: 5 }])
  assert(!JSON.stringify([view, a.replies()]).includes(file.data))
  assert(!a.native.some(q => q.action === 'compose'))
  for (const attachments of [[file, file], [{ ...file, name: '../file.txt' }], [{ ...file, url: 'https://a.b' }],
    [{ ...file, data: 'invalid!' }], [{ ...file, data: 'A'.repeat(131076) }], [{ path: '/file.txt' }]])
    assert.throws(() => mailDraft(requestOf(sample('drafts.create', 2, { ...draft, attachments }))!))
  await a.run({ action: 'compose', id: view.drafts[0].id })
  assert.equal(a.native.filter(q => q.action === 'compose').length, 1)
  assert(JSON.stringify(a.native.find(q => q.action === 'compose')).includes(file.data))
  assert.equal((await a.status()).drafts.length, 1)
})
