import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, open, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { Files } from '../electron/files'
import { observeHistoryImage } from '../src/historyImage'
import { megabyte } from '../src/shared/attachmentLimit'
import { publicRows } from '../src/shared/continuity'
import { attachmentOf } from '../src/shared/messages'
import type { Message } from '../src/shared/types'
import { hold } from './support/hold'

async function fixture(t: TestContext) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'hq-images-')))
  t.after(() => rm(dir, { force: true, recursive: true }))
  const root = join(dir, 'cache/documents/native-inputs')
  const cache = async (name: string, data: Buffer) => {
    const folder = join(root, createHash('sha256').update(data).digest('hex'))
    await mkdir(folder, { recursive: true })
    const path = join(folder, name)
    await writeFile(path, data)
    return path
  }
  let limit = 100
  const previews = new Files(dir, false, undefined, () => limit).thumbnails!
  const offer = (paths: string[], current = () => true) => {
    const row: Message = { role: 'user', time: 1, id: 'first', text: '', files: paths.map(attachmentOf) }
    previews.offer([row], dir, current)
    assert.ok(publicRows([row])[0].files!.every((f) => f.cached && !f.thumbnail && !f.url && !f.path))
    return row.files!.map((file) => file.thumbnail!)
  }
  return {
    dir,
    root,
    cache,
    previews,
    offer,
    lower: () => {
      limit = 1
    },
  }
}

test('arbitrary, forged, missing and redirected image references never yield bytes', async (t) => {
  const { dir, root, cache, previews, offer } = await fixture(t)
  assert.equal(new Files(dir, true).thumbnails, undefined)
  const data = Buffer.from('private')
  const hash = createHash('sha256').update(data).digest('hex')
  const path = await cache('ready.png', data)
  const secret = join(dir, 'other.png')
  await writeFile(secret, data)
  const denied = offer([
    secret,
    root + '-other/' + hash + '/foo.png',
    root + '/' + hash + '/dir/../ready.png',
    root + '/bad/ready.png',
    root + '/' + hash + '/nested/foo.png',
    root + '/' + hash + '/image.svg',
  ])
  assert.ok(denied.every((ticket) => !ticket))
  assert.equal(await previews.resolve(path), undefined)
  const link = join(root, hash, 'link.png')
  await symlink(secret, link)
  const wrong = join(root, hash, 'wrong.png')
  await writeFile(wrong, Buffer.from('changed'))
  const folder = join(root, hash, 'folder.png')
  await mkdir(folder)
  for (const ticket of offer([link, wrong, folder, join(root, hash, 'missing.png')])) {
    assert.ok(ticket)
    assert.equal(await previews.resolve(ticket), undefined)
  }
  const [ticket] = offer([path])
  assert.ok(await previews.resolve(ticket))
  await rm(path)
  await symlink(secret, path)
  assert.equal(await previews.resolve(ticket), undefined)
})

test('the local ceiling, 3 MiB image limit and 8 MiB page budget also apply on cache hits', async (t) => {
  const { cache, previews, offer, lower } = await fixture(t)
  const paths = await Promise.all(
    [3, 3, 2, 1].map((mb, i) => cache(i + '.png', Buffer.alloc(mb * megabyte, i))),
  )
  const [large] = offer([await cache('large.png', Buffer.alloc(3 * megabyte + 1))])
  assert.equal(await previews.resolve(large), undefined)
  const tickets = offer(paths)
  for (const ticket of tickets.slice(0, 3)) assert.ok(await previews.resolve(ticket))
  assert.ok(await previews.resolve(tickets[0]), 'a repeat visibility event does not spend the budget twice')
  assert.equal(await previews.resolve(tickets[3]), undefined)
  const next = offer(paths)
  const results = await Promise.all(next.map((id) => previews.resolve(id)))
  const total = results.reduce((sum, url, i) => sum + (url ? [3, 3, 2, 1][i] : 0), 0)
  assert.ok(total <= 8 && total >= 6)
  lower()
  assert.equal(await previews.resolve(tickets[0]), undefined)
  assert.ok(await previews.resolve(offer([paths[3]])[0]))
})

test('two slow reads at most, shared in flight, cached only after verification, discarded on switch', async (t) => {
  const { cache, previews, offer } = await fixture(t)
  const paths = await Promise.all(['a', 'b', 'c'].map((n) => cache(n + '.png', Buffer.from(n))))
  const probe = await open(paths[0])
  const prototype: { read(...args: unknown[]): Promise<unknown> } = Object.getPrototypeOf(probe)
  await probe.close()
  const read = prototype.read
  const blocked = hold(),
    started = hold()
  let count = 0,
    current = true
  t.mock.method(prototype, 'read', async function (this: unknown, ...args: unknown[]) {
    if (++count === 2) started.resolve()
    await blocked.promise
    return read.apply(this, args)
  })
  const tickets = offer(paths, () => current)
  assert.equal(count, 0)
  const pending = tickets.map((id) => previews.resolve(id))
  assert.equal(previews.resolve(tickets[0]), pending[0])
  await started.promise
  assert.equal(count, 2)
  current = false
  blocked.resolve()
  assert.deepEqual(await Promise.all(pending), [undefined, undefined, undefined])
  assert.equal(count, 2)
  const [ticket] = offer(paths)
  assert.ok(await previews.resolve(ticket))
  assert.ok(await previews.resolve(offer(paths)[0]))
  assert.equal(count, 3)
  await writeFile(paths[0], 'x')
  assert.equal(await previews.resolve(ticket), undefined)
  assert.equal(count, 4)
  previews.clear()
  assert.equal(await previews.resolve(ticket), undefined)
})

test('only visible chips load, bad decodes keep the chip and switching drops old and queued work', async (t) => {
  type Visible = (entries: { isIntersecting: boolean }[]) => void
  const observers: Visible[] = []
  const requested: string[] = [],
    decoded: string[] = [],
    shown: string[] = []
  const slow = hold()
  const globals = {
    window: {
      hq: {
        call: async (method: string, { ticket }: { ticket: string }) => {
          assert.equal(method, 'historyThumbnail')
          requested.push(ticket)
          return ticket
        },
      },
    },
    IntersectionObserver: class {
      constructor(callback: Visible) {
        observers.push(callback)
      }
      observe() {}
      disconnect() {}
    },
    Image: class {
      src = ''
      removeAttribute() {
        this.src = ''
      }
      async decode() {
        decoded.push(this.src)
        if (this.src === 'broken') throw Error('Corrupt image')
        if (this.src.startsWith('old')) await slow.promise
      }
    },
  }
  for (const [name, value] of Object.entries(globals)) {
    const prior = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { value, configurable: true })
    t.after(() => {
      if (prior) Object.defineProperty(globalThis, name, prior)
      else Reflect.deleteProperty(globalThis, name)
    })
  }
  const stop = ['old-a', 'old-b', 'skipped', 'broken', 'new'].map((ticket) =>
    observeHistoryImage({} as Element, ticket, (url) => shown.push(url)),
  )
  observers[4]([{ isIntersecting: false }])
  assert.deepEqual(requested, [])
  for (const observe of observers) observe([{ isIntersecting: true }])
  await setImmediate()
  assert.deepEqual(decoded, ['old-a', 'old-b'])
  stop[0]()
  stop[1]()
  stop[2]()
  slow.resolve()
  await setImmediate()
  assert.deepEqual(requested, ['old-a', 'old-b', 'broken', 'new'])
  assert.deepEqual(shown, ['new'])
  stop.forEach((dispose) => dispose())
})
