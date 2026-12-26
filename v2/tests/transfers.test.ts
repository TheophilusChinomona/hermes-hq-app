import assert from 'node:assert/strict'
import test from 'node:test'
import { artifactGone, missingFile } from '../electron/artifactGone'
import { GatewayHttpError } from '../electron/gatewayHttp'
import { MediaStreams } from '../electron/mediaStreams'
import { RemoteFiles } from '../electron/remoteFiles'
import { cancelled, currentTransfer, transferId, Transfers } from '../electron/transfers'
import { transferAmount } from '../src/transfers'
import type { TransferEvent } from '../src/shared/types'

const id = 'a1b2c3d4-0000-4000-8000-000000000001'
const ref = { profile: 'otto', sid: 's1', path: '/home/otto/plan.pdf' }

/** A gateway that sends one piece at a time, when asked. */
function gateway(length?: number) {
  let send!: ReadableStreamDefaultController<Uint8Array>
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      send = controller
    },
  })
  const files = new RemoteFiles(
    async () => {
      throw Error('Unexpected')
    },
    async (_path, init) => {
      init?.signal?.addEventListener('abort', () => {
        try {
          send.error(new DOMException('Aborted', 'AbortError'))
        } catch {
          /* already ended */
        }
      })
      return new Response(body, { headers: length ? { 'content-length': String(length) } : {} })
    },
    new MediaStreams(),
    () => 'home',
  )
  return { files, piece: (bytes: number) => send.enqueue(new Uint8Array(bytes)), end: () => send.close() }
}

test('a download reports how far it is, and ends with the whole file', async () => {
  const events: TransferEvent[] = []
  const remote = gateway(10)
  const transfers = new Transfers(1000, 0)
  const done = transfers.run(
    id,
    (event) => events.push(event),
    () => remote.files.bytes(ref),
  )
  remote.piece(4)
  remote.piece(6)
  remote.end()
  assert.equal((await done).length, 10)
  assert.deepEqual(
    events.map(({ received, total }) => [received, total]),
    [
      [0, undefined],
      [0, 10],
      [4, 10],
      [10, 10],
    ],
  )
  assert.equal(transfers.cancel(id), false)
  assert.equal(currentTransfer(), undefined)
})

test('cancelling stops the read and says so, and the id can be used again', async () => {
  const remote = gateway()
  const transfers = new Transfers(1000, 0)
  const events: TransferEvent[] = []
  const done = transfers.run(
    id,
    (event) => events.push(event),
    () => remote.files.bytes(ref),
  )
  remote.piece(3)
  await assert.rejects(
    transfers.run(
      id,
      () => {},
      () => 1,
    ),
    /already running/,
  )
  await new Promise((resolve) => setTimeout(resolve, 5))
  assert.equal(transfers.cancel(id), true)
  assert.equal(transfers.cancel(id), false)
  await assert.rejects(done, { message: cancelled })
  assert.equal(events.at(-1)?.total, undefined)
  assert.equal(
    await transfers.run(
      id,
      () => {},
      () => 7,
    ),
    7,
  )
})

test('a download that goes quiet stops, and one that keeps arriving does not', { timeout: 5000 }, async (t) => {
  const quiet = gateway(10)
  // The quiet timer is unref'd so it never keeps the app alive; hold the test loop open for it.
  const hold = setInterval(() => {}, 1000)
  t.after(() => clearInterval(hold))
  await assert.rejects(
    new Transfers(20, 0).run(
      id,
      () => {},
      () => quiet.files.bytes(ref),
    ),
    /stopped sending/,
  )
  const slow = gateway(4)
  const done = new Transfers(400, 0).run(
    id,
    () => {},
    () => slow.files.bytes(ref),
  )
  for (let i = 0; i < 4; i++) {
    await new Promise((resolve) => setTimeout(resolve, 120))
    slow.piece(1)
  }
  slow.end()
  assert.equal((await done).length, 4)
})

test('only an id this app makes starts a followed download', () => {
  assert.equal(transferId(id), id)
  for (const bad of [undefined, 7, '', 'x', id + ' ', { id }]) assert.equal(transferId(bad), undefined)
})

test('the amount is a percentage, or what has arrived when the length is unknown', () => {
  const size = (bytes: number) => bytes + ' B'
  assert.equal(transferAmount({ received: 0, total: 10 }, size), '')
  assert.equal(transferAmount({ received: 4, total: 10 }, size), '40%')
  assert.equal(transferAmount({ received: 11, total: 10 }, size), '100%')
  assert.equal(transferAmount({ received: 900 }, size), '900 B')
})

test('a file counts as gone only when it isn’t there', async () => {
  const failing = (error: unknown) =>
    artifactGone(ref, async () => {
      throw error
    })
  assert.equal(await failing(new GatewayHttpError(404)), true)
  assert.equal(await failing(new GatewayHttpError(400)), true)
  assert.equal(await failing(Object.assign(Error('none'), { code: 'ENOENT' })), true)
  for (const error of [
    new GatewayHttpError(0),
    new GatewayHttpError(403),
    new GatewayHttpError(502),
    Error('timed out'),
  ])
    assert.equal(await failing(error), false)
  assert.equal(await artifactGone(ref, async () => ({})), false)
  assert.equal(
    await artifactGone({ profile: 'otto' } as never, async () => {
      throw new GatewayHttpError(404)
    }),
    false,
  )
  assert.equal(missingFile(undefined), false)
})

test('quick pieces are gathered, and the last amount still arrives', async () => {
  const events: number[] = []
  const remote = gateway(10)
  const done = new Transfers(1000, 30).run(
    id,
    (event) => events.push(event.received),
    () => remote.files.bytes(ref),
  )
  for (const bytes of [1, 1, 2]) remote.piece(bytes)
  for (let i = 0; i < 50 && events.length < 3; i++) await new Promise((resolve) => setTimeout(resolve, 60))
  assert.deepEqual(events, [0, 0, 4])
  remote.end()
  await done
})
