import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setImmediate as copied, setTimeout as delay } from 'node:timers/promises'
import test, { type TestContext } from 'node:test'
import { OfflinePages } from '../electron/offlinePages'

const cipher = {
  isEncryptionAvailable: () => true,
  encryptString: (plain: string) => Buffer.from(Buffer.from(plain).map((b) => b ^ 90)),
  decryptString: (sealed: Buffer) => Buffer.from(sealed.map((b) => b ^ 90)).toString(),
}
function setup(t: TestContext, budget?: number) {
  const dir = mkdtempSync(join(tmpdir(), 'hq-offline-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const state = { online: true, account: 'one' }
  const open = () =>
    new OfflinePages(
      dir,
      cipher,
      () => state.account,
      () => state.online,
      20,
      budget,
    )
  return { dir, state, open }
}
const away = (): Promise<object> => Promise.reject(Error('The gateway is offline.'))
const png = (text: string) => 'data:image/png;base64,' + Buffer.from(text).toString('base64')

test('a list opens from its copy only while the gateway is away, and only for its own account', async (t) => {
  const { dir, state, open } = setup(t)
  const pages = open()
  await pages.use(true)
  const jobs = { jobs: [{ job_id: 'a', name: 'Morning briefing' }] }
  assert.deepEqual(await pages.page('jobs', 'jasper', '', () => jobs), jobs)
  await assert.rejects(pages.page('jobs', 'jasper', '', away), /offline/)
  // The copy is made in the next immediate. A busy Mac can run a short timer before it.
  await copied()
  pages.flush()
  assert.ok(!readFileSync(join(dir, 'offline-pages.bin')).includes('Morning'))

  state.online = false
  const later = open()
  await assert.rejects(later.page('jobs', 'jasper', '', away), /offline/)
  await later.use(true)
  const saved = await later.page('jobs', 'jasper', '', away)
  assert.equal(typeof saved.savedAt, 'number')
  assert.deepEqual(saved, { ...jobs, savedAt: saved.savedAt })
  // A connection that never answers must not hold the page back.
  assert.ok((await later.page('jobs', 'jasper', '', () => new Promise<typeof jobs>(() => {}))).savedAt)
  await assert.rejects(later.page('jobs', 'atlas', '', away), /offline/)
  await assert.rejects(later.page('board', 'jasper', '', away), /offline/)
  state.account = 'two'
  await assert.rejects(later.page('jobs', 'jasper', '', away), /offline/)
  state.account = 'one'
  await later.forget('jasper')
  await assert.rejects(later.page('jobs', 'jasper', '', away), /offline/)
})

test('turning offline copies off removes them, and a late answer cannot bring one back', async (t) => {
  const { dir, state, open } = setup(t)
  const pages = open()
  await pages.use(true)
  let answer!: (value: object) => void
  const late = pages.page(
    'sessions',
    'jasper',
    '',
    () =>
      new Promise<object>((done) => {
        answer = done
      }),
  )
  await pages.page('sessions', 'jasper', 'other', () => ({ sessions: [] }))
  await pages.keepPicture('/studio/a.png', png('picture'))
  await delay(5)
  await pages.use(false)
  answer({ sessions: ['late'] })
  await late
  // The copy is made in the next immediate. A busy Mac can run a short timer before it.
  await copied()
  pages.flush()
  assert.deepEqual(readdirSync(dir), [])
  await pages.use(true)
  state.online = false
  await assert.rejects(pages.page('sessions', 'jasper', '', away), /offline/)
  assert.equal(await pages.picture('cached:path:/studio/a.png'), undefined)
})

test('pictures are sealed, opened only by a saved label, and trimmed oldest first', async (t) => {
  const { dir, state, open } = setup(t, 260)
  const pages = open()
  await pages.use(true)
  await pages.keepPicture('/studio/first.png', png('first '.repeat(12)))
  await delay(15)
  await pages.keepPicture('/studio/second.png', png('second '.repeat(12)))
  await delay(15)
  assert.equal(await pages.picture('cached:path:/studio/first.png'), png('first '.repeat(12)))
  await delay(15)
  const folder = join(dir, 'offline-pictures')
  for (const name of readdirSync(folder)) assert.ok(!readFileSync(join(folder, name)).includes('first'))
  await pages.keepPicture('/studio/third.png', png('third '.repeat(12)))
  assert.equal(readdirSync(folder).length, 2)
  assert.equal(await pages.picture('cached:path:/studio/second.png'), undefined)
  assert.ok((await open().use(true)) === undefined)
  for (const id of [
    'path:/studio/first.png',
    'cached:/studio/first.png',
    '/etc/hosts',
    'cached:path:/studio/none.png',
    4,
  ])
    assert.equal(await pages.picture(id), undefined)
  await pages.keepPicture('relative.png', png('x'))
  await pages.keepPicture('/studio/page.html', 'data:text/html;base64,PGI+')
  assert.equal(readdirSync(folder).length, 2)
  state.account = 'two'
  assert.equal(await pages.picture('cached:path:/studio/first.png'), undefined)
  state.account = 'one'
  writeFileSync(join(folder, readdirSync(folder)[0]), 'damaged')
  writeFileSync(join(folder, readdirSync(folder)[1]), 'damaged')
  assert.equal(await pages.picture('cached:path:/studio/first.png'), undefined)
  assert.ok(existsSync(folder))
})
