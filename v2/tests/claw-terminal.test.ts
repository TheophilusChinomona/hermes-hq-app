import assert from 'node:assert/strict'
import { test } from 'node:test'
import { workbench } from './support/claw-tools'
import { TerminalOffset, quoteUpload } from '../electron/claw/terminal'
import type { LiveData } from '../src/shared/clawLive'

test('Terminal offsets measure UTF-16 units after appending data, including overlapping replay and emoji', () => {
  const offset = new TerminalOffset(4)
  assert.equal(offset.consume('abcd', 4), '')
  assert.equal(offset.consume('d🌾', 6), '🌾')
  assert.equal(offset.consume('🌾x', 7), 'x')
  assert.equal(offset.consume('gap', 11), null)
  assert.equal(offset.consume('!', 8), '!')
  assert.equal(offset.consume('abc'), 'abc')
  assert.equal(offset.consume('abc', 11), '')
  assert.equal(offset.consume('abc', 15), null)
})
test('Terminal path insertion escapes supported shells and refuses ambiguous paths', () => {
  assert.equal(quoteUpload("/a b/O'Brien", 'bash'), "'" + "/a b/O'\\''Brien" + "'")
  assert.equal(quoteUpload("C:\\O'Brien", 'pwsh.exe'), "'C:\\O''Brien'")
  assert.equal(quoteUpload('C:\\work\\a b', 'cmd.exe'), '"C:\\work\\a b"')
  for (const path of ['C:\\%TEMP%', 'bad!', 'bad"', 'bad\nnext'])
    assert.throws(() => quoteUpload(path, 'cmd.exe'))
  assert.throws(() => quoteUpload('relative', 'zsh', true))
  assert.throws(() => quoteUpload('/Applications', 'unsupported'))
})
function fixture() {
  const session = { sessionId: 'press', title: 'Studio', shell: 'zsh', owner: 'operator', attached: false }
  const packets: LiveData[] = []
  let buffer = 'First'
  const a = workbench(
    {
      'terminal.list': () => ({ sessions: [session] }),
      'terminal.open': () => session,
      'terminal.close': () => ({ ok: true }),
      'terminal.attach': () => ({ sessionId: 'press', buffer, seq: buffer.length }),
      'terminal.resize': () => ({ ok: true }),
      'terminal.input': () => ({ ok: true }),
      'terminal.upload': () => ({ path: '/tmp/With space' }),
    },
    {
      live: ({ data }) => packets.push(data),
      terminalFiles: async () => [{ name: 'Proof', data: Buffer.from('fictional') }],
    },
  )
  const open = async () => a.visit(await a.open('liveWorkspace'), 'Terminal')
  const output = () => packets.flatMap((d) => (d.kind === 'output' ? [Buffer.from(d.data).toString()] : []))
  return {
    a,
    session,
    packets,
    open,
    output,
    replay: (text: string) => {
      buffer = text
    },
  }
}
test('A live session takes only reviewed shell input. Upload returns a path for review and another operator detaches immediately', async () => {
  const { a, session, open, packets, output } = fixture()
  const list = await open()
  session.attached = true
  await assert.rejects(a.apply(list, 'Attach'), /ownership/)
  const ticket = await open()
  const review = await a.review(ticket, 'Take over')
  assert.ok(review.sensitive && review.danger)
  assert.equal(a.sent('terminal.attach').length, 0)
  const screen = (await a.confirm(ticket, review.token)).panel!
  assert.equal(screen.live?.kind, 'terminal')
  await a.stream(screen, { action: 'resize', size: { cols: 900, rows: 1 } })
  await a.stream(screen, { action: 'start' })
  assert.deepEqual(a.sent('terminal.resize'), [{ sessionId: 'press', cols: 500, rows: 2 }])
  assert.deepEqual(output(), ['First'])
  await a.stream(screen, { action: 'upload' })
  assert.deepEqual(packets.at(-1), { kind: 'paths', value: "'/tmp/With space'" })
  assert.equal(a.sent('terminal.input').length, 0)
  await a.stream(screen, { action: 'keys', value: 'A' })
  a.event('terminal.exit', { sessionId: 'press', reason: 'detached' })
  await assert.rejects(a.stream(screen, { action: 'keys', value: 'B' }), /Reconnect/)
  assert.deepEqual(a.sent('terminal.input'), [{ sessionId: 'press', data: 'A' }])
  await a.service.run({ profile: 'main', action: 'back', page: screen.id })
  assert.equal(a.listeners.size, 0)
  assert.equal(a.sent('terminal.close').length, 0)
  await assert.rejects(a.stream(screen, { action: 'start' }), /changed/)
})
test('A dropped chunk triggers a single reattach. Other sessions and expired capabilities cannot feed the live panel', async () => {
  const { a, open, replay, output } = fixture()
  const screen = await a.apply(await open(), 'New terminal')
  await a.stream(screen, { action: 'start' })
  a.event('terminal.data', { sessionId: 'other', data: 'PRIVATE', seq: 12 })
  a.event('terminal.data', { sessionId: 'press', data: 't🌾', seq: 7 })
  assert.deepEqual(output(), ['First', '🌾'])
  replay('First🌾 now')
  a.event('terminal.data', { sessionId: 'press', data: 'w', seq: 11 })
  a.event('terminal.data', { sessionId: 'press', data: 'ow!', seq: 12 })
  await new Promise<void>((resolve) => setImmediate(resolve))
  assert.deepEqual(output(), ['First', '🌾', 'First🌾 now', '!'])
  assert.equal(a.sent('terminal.attach').length, 2)
  a.state.writable = false
  await assert.rejects(a.stream(screen, { action: 'keys', value: 'A' }), /changed/)
  a.state.writable = true
  a.state.epoch = 'other'
  await assert.rejects(a.stream(screen, { action: 'keys', value: 'B' }), /changed/)
  a.service.clear()
  assert.equal(a.listeners.size, 0)
  assert.equal(a.sent('terminal.input').length, 0)
})
