import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import { workbench } from './support/claw-tools'

const portal = { id: 'p', title: 'Dev site', port: 3000, listenPort: 51234, publicUrl: 'http://127.0.0.1:51234/' }
const list = () => ({ portals: [portal] })
const stale = /gateway, account or selection changed/

test('Refresh redraws an open section after a reconnect, and its old actions stay refused', async () => {
  const a = workbench({ 'portal.list': list, 'portal.close': () => ({}) }, { copy: async () => {} })
  const panel = await a.open('portals')
  a.state.epoch = 'second'
  await assert.rejects(a.review(panel, 'Close portal'), stale)
  const { panel: next } = await a.service.run({ profile: 'main', action: 'refresh', page: panel.id })
  assert.match(JSON.stringify(next), /Dev site/)
  await a.review(next!, 'Close portal')
})
test('Refresh redraws a section left open past its expiry', async () => {
  const a = workbench({ 'portal.list': list, 'portal.close': () => ({}) }, { copy: async () => {} })
  const panel = await a.open('portals')
  const later = Date.now() + 31 * 60000
  mock.method(Date, 'now', () => later)
  try {
    await assert.rejects(a.review(panel, 'Close portal'), stale)
    assert.ok((await a.service.run({ profile: 'main', action: 'refresh', page: panel.id })).panel)
  } finally {
    mock.restoreAll()
  }
})
test('Back leaves a live terminal after its gateway reconnects', async () => {
  const session = { sessionId: 'one', shell: '/bin/zsh', cwd: '/Samples', attached: false, owner: 'conn' }
  const a = workbench({
    'terminal.list': () => ({ sessions: [session] }),
    'terminal.attach': () => ({ ...session, buffer: 'ready', seq: 5 }),
    'terminal.input': () => ({ ok: true }),
    'terminal.resize': () => ({ ok: true }),
  })
  const terminal = await a.visit(await a.open('liveWorkspace'), 'Terminal')
  const live = await a.apply(terminal, 'Attach')
  assert.ok(live.live)
  a.event('connection.closed', {})
  a.state.epoch = 'second'
  const { panel } = await a.service.run({ profile: 'main', action: 'back', page: live.id })
  assert.equal(panel!.title, terminal.title)
})
