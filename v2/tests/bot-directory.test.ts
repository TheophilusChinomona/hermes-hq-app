import test from 'node:test'
import { strict as assert } from 'node:assert'
import { tmpdir } from 'node:os'
import { carryRows } from '../src/shared/chatTabs'
import { Hermes } from '../electron/gateway'
import { Files } from '../electron/files'
import type { SessionRow } from '../src/sessionActions'

const row = (id: string, at: number, source = 'gui') =>
  ({ id, session_id: id, title: id, source, started_at: at, last_active_at: at, message_count: 1, running: false }) as SessionRow

test('a chat pushed off the first page by scheduled runs stays listed', () => {
  const before = [row('new', 300), row('gone', 250), row('old', 100), row('run-old', 90, 'cron')]
  const page = [row('run', 400, 'cron'), row('new', 300), row('run2', 200, 'cron')]
  assert.deepEqual(carryRows(before, { rows: page, more: true }).map(r => r.id), ['run', 'new', 'run2', 'old'])
  // The complete list is the authority: nothing outside it survives.
  assert.deepEqual(carryRows(before, { rows: page, more: false }).map(r => r.id), ['run', 'new', 'run2'])
})

for (const total of [5000, undefined])
  test('a shared chat list cut short is downloaded once, total ' + total, async t => {
    let shared = 0, own = 0
    const sessions = Array.from({ length: 200 }, (_, i) => ({ id: 's' + i, profile: 'jasper', title: 'Note ' + i }))
    const hermes = new Hermes(new Files(tmpdir()), () => {}, () => { own++; throw Error('own list') }, undefined,
      async () => { shared++; return Response.json({ sessions, total }) })
    t.after(() => hermes.close())
    hermes.profiles.rows.set('jasper', { name: 'jasper', path: '/profiles/jasper' })
    for (let i = 0; i < 3; i++) {
      await assert.rejects(hermes.sessions({ profile: 'jasper' }), /own list/)
      hermes.invalidateReadCache()
    }
    assert.equal(shared, 1)
    assert.equal(own, 3)
  })
