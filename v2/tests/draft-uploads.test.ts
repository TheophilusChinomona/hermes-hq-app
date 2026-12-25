import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { DraftUploads, type DraftFile, type DraftUploadState } from '../electron/draftUploads'
import { GatewayHttpError } from '../electron/gatewayHttp'
import type { StageFile } from '../electron/stagedUpload'

const file = (id: string, change: Partial<DraftFile> = {}): DraftFile => ({
  id,
  profile: 'juno',
  name: id + '.pdf',
  fingerprint: 'stamp-' + id,
  bytes: 4,
  ...change,
})

function setup(saved?: unknown[]) {
  const store = { rows: saved as unknown[] | undefined }
  const sent: string[] = []
  const released: string[] = []
  const shown: [string, DraftUploadState | undefined][] = []
  const state = {
    home: 'home' as string | undefined,
    gate: undefined as Promise<void> | undefined,
    fail: undefined as unknown,
    releaseFails: false,
    aborted: 0,
  }
  const stage: StageFile = async ({ name, signal, began, failed, progress }) => {
    const folder = '/srv/.dispatch-attachments/' + name + '-' + sent.length
    sent.push(name)
    began?.(folder)
    signal?.addEventListener('abort', () => {
      state.aborted++
    })
    progress(2, 4)
    await state.gate
    if (signal?.aborted) throw signal.reason
    if (state.fail) {
      failed?.(state.fail)
      return
    }
    progress(4, 4)
    return { path: folder + '/' + name, release: () => {} }
  }
  const make = (memory = false) =>
    new DraftUploads({
      stage,
      release: async (_profile, folder) => {
        if (state.releaseFails) throw Error('connection lost')
        released.push(folder)
      },
      read: async () => Buffer.from('data'),
      changed: (id, next) => {
        shown.push([id, next])
      },
      home: () => state.home,
      retryDelay: 5,
      sweepDelay: 5,
      ...(memory
        ? {}
        : {
            file: {
              read: () => store.rows as never,
              save: (rows: unknown[]) => {
                store.rows = JSON.parse(JSON.stringify(rows))
              },
              clear: () => {
                store.rows = undefined
              },
            },
          }),
    })
  return { store, sent, released, shown, state, make }
}
const deferred = () => {
  let done = () => {}
  const promise = new Promise<void>((resolve) => {
    done = resolve
  })
  return { promise, done }
}
const last = (shown: [string, DraftUploadState | undefined][], id: string) =>
  shown.findLast(([name]) => name === id)?.[1]

test('files travel one at a time from the moment they are attached, and a send takes the finished copy', async () => {
  const f = setup()
  const gate = deferred()
  f.state.gate = gate.promise
  const uploads = f.make()
  uploads.sync([file('a'), file('b')], [])
  await sleep(1)
  assert.deepEqual(f.sent, ['a.pdf'])
  assert.deepEqual(last(f.shown, 'a'), { state: 'uploading', percent: 50 })
  assert.deepEqual(last(f.shown, 'b'), { state: 'waiting' })
  const seen: number[] = []
  const taken = uploads.take('b', 'juno', 'stamp-b', undefined, (at) => seen.push(at))
  gate.done()
  assert.equal(await taken, '/srv/.dispatch-attachments/b.pdf-1/b.pdf')
  assert.deepEqual(seen, [2, 4])
  assert.equal(last(f.shown, 'b')?.state, 'uploaded')
  // Another Bot, a changed file or another account never gets this copy.
  assert.equal(await uploads.take('b', 'otto', 'stamp-b'), undefined)
  assert.equal(await uploads.take('b', 'juno', 'other'), undefined)
  f.state.home = 'someone else'
  assert.equal(await uploads.take('b', 'juno', 'stamp-b'), undefined)
  f.state.home = 'home'
  // A copy the Bot made lets ours go. One it uses in place stays.
  uploads.delivered('a', true)
  uploads.delivered('b', false)
  uploads.sync([], [])
  await sleep(1)
  assert.deepEqual(f.released, ['/srv/.dispatch-attachments/a.pdf-0'])
  assert.equal(f.store.rows, undefined)
})

test('a removed file stops at once and leaves nothing on the gateway', async () => {
  const f = setup()
  const gate = deferred()
  f.state.gate = gate.promise
  const uploads = f.make()
  uploads.sync([file('a'), file('b')], [])
  await sleep(1)
  uploads.sync([file('b')], [])
  assert.equal(f.state.aborted, 1)
  assert.equal(last(f.shown, 'a'), undefined)
  // Its request is still ending. Deleting now could race with it.
  assert.deepEqual(f.released, [])
  gate.done()
  await sleep(5)
  assert.deepEqual(f.released, ['/srv/.dispatch-attachments/a.pdf-0'])
  assert.deepEqual(f.sent, ['a.pdf', 'b.pdf'])
  uploads.sync([], [])
  await sleep(1)
  assert.equal(f.released.length, 2)
  assert.equal(f.store.rows, undefined)
})

test('a failed message keeps its file, and a restart finds the copy or clears it away', async () => {
  const f = setup()
  const first = f.make()
  first.sync([file('a'), file('b')], [])
  await sleep(5)
  first.sync([], ['a'])
  await sleep(1)
  assert.deepEqual(f.released, ['/srv/.dispatch-attachments/b.pdf-1'])
  first.close()

  const again = f.make()
  again.sync([file('a')], [])
  assert.equal(await again.take('a', 'juno', 'stamp-a'), '/srv/.dispatch-attachments/a.pdf-0/a.pdf')
  assert.equal(f.sent.length, 2)
  again.close()

  // The gateway was away when the draft went. The next start tries once more.
  f.state.releaseFails = true
  const third = f.make()
  third.sync([], [])
  await sleep(1)
  assert.equal(f.store.rows?.length, 1)
  third.close()
  f.state.releaseFails = false
  const fourth = f.make()
  fourth.sync([], [])
  await sleep(1)
  assert.deepEqual(f.released, ['/srv/.dispatch-attachments/b.pdf-1', '/srv/.dispatch-attachments/a.pdf-0'])
  assert.equal(f.store.rows, undefined)

  // Closed in the middle of an upload: the half-filled folder goes, and the file starts over.
  const cut = setup([
    {
      id: 'c',
      profile: 'juno',
      name: 'c.pdf',
      fingerprint: 'stamp-c',
      home: 'home',
      folder: '/srv/.dispatch-attachments/half',
    },
  ])
  const after = cut.make()
  after.sync([file('c')], [])
  await sleep(5)
  assert.deepEqual(cut.released, ['/srv/.dispatch-attachments/half'])
  assert.deepEqual(cut.sent, ['c.pdf'])
})

test('one failure is retried by itself, a second one waits for the person, and an older gateway shows nothing', async () => {
  const f = setup()
  f.state.fail = Error('connection lost')
  const uploads = f.make()
  uploads.sync([file('a')], [])
  await sleep(30)
  assert.equal(f.sent.length, 2)
  assert.deepEqual(last(f.shown, 'a'), { state: 'failed' })
  assert.equal(await uploads.take('a', 'juno', 'stamp-a'), undefined)
  f.state.fail = undefined
  uploads.retry('a')
  assert.match((await uploads.take('a', 'juno', 'stamp-a'))!, /a\.pdf$/)
  assert.equal(f.released.length, 2)

  const old = setup()
  old.state.fail = new GatewayHttpError(404)
  const plain = old.make()
  plain.sync([file('a')], [])
  await sleep(10)
  assert.equal(old.sent.length, 1)
  assert.equal(last(old.shown, 'a'), undefined)
  assert.equal(await plain.take('a', 'juno', 'stamp-a'), undefined)
})

test('a cancelled send stops waiting while the upload goes on, and nothing starts while the gateway is away', async () => {
  const f = setup()
  const gate = deferred()
  f.state.gate = gate.promise
  const uploads = f.make()
  uploads.online(false)
  uploads.sync([file('a')], [])
  await sleep(1)
  assert.equal(f.sent.length, 0)
  assert.equal(await uploads.take('a', 'juno', 'stamp-a'), undefined)
  uploads.online(true)
  const stop = new AbortController()
  const taken = uploads.take('a', 'juno', 'stamp-a', stop.signal)
  await sleep(1)
  // A draft that changed during the send does not take its file away.
  uploads.sync([], [])
  assert.equal(f.state.aborted, 0)
  stop.abort(Error('Cancelled'))
  await assert.rejects(taken, /Cancelled/)
  uploads.sync([file('a')], [])
  gate.done()
  assert.match((await uploads.take('a', 'juno', 'stamp-a'))!, /a\.pdf$/)
  assert.equal(f.sent.length, 1)
})

test('a linked chat’s copies are deleted when it closes', async () => {
  const f = setup()
  const uploads = f.make(true)
  uploads.sync([file('a')], [])
  await sleep(5)
  f.state.releaseFails = true
  uploads.close()
  await sleep(1)
  assert.equal(f.released.length, 0)
  // Nothing remembers a linked draft, so it keeps asking for a while.
  f.state.releaseFails = false
  await sleep(20)
  assert.equal(f.released.length, 1)
})

test('a send that waits for its file is told when the gateway goes away', async () => {
  const f = setup()
  f.state.gate = new Promise(() => {})
  const uploads = f.make()
  uploads.sync([file('a')], [])
  const taken = uploads.take('a', 'juno', 'stamp-a')
  await sleep(1)
  uploads.online(false)
  assert.equal(await taken, undefined)
})

test('a gateway that becomes read-only stops the file on its way, and allowing changes starts it over', async () => {
  const { sent, released, shown, state, make } = setup()
  let open = () => {}
  state.gate = new Promise((done) => (open = done))
  const drafts = make()
  drafts.sync([file('one'), file('two')], [])
  await sleep(5)
  assert.deepEqual(sent, ['one.pdf'])
  drafts.lock()
  assert.equal(state.aborted, 1)
  open()
  await sleep(15)
  // Nothing more is sent there, and nothing is deleted there either.
  assert.deepEqual([sent, released], [['one.pdf'], []])
  assert.equal(shown.at(-1)?.[1]?.state, 'waiting')
  drafts.online(true)
  await sleep(15)
  assert.deepEqual(sent, ['one.pdf', 'one.pdf', 'two.pdf'])
  assert.deepEqual(released, ['/srv/.dispatch-attachments/one.pdf-0'])
  assert.equal(await drafts.take('one', 'juno', 'stamp-one'), '/srv/.dispatch-attachments/one.pdf-1/one.pdf')
})
