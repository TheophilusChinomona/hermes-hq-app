import test from 'node:test'
import assert from 'node:assert/strict'
import { createSocket } from 'node:dgram'
import { once } from 'node:events'
import { localServices } from '../electron/localServices'
import { advertisedClaw } from '../electron/openClawDiscovery'

const kind = '_openclaw-gw._tcp.local'
const label = (value: string) => Buffer.concat([Buffer.from([Buffer.byteLength(value)]), Buffer.from(value)])
const name = (...labels: string[]) => Buffer.concat([...labels.map(label), Buffer.from([0])])
const record = (owner: Buffer, type: number, data: Buffer) => {
  const head = Buffer.alloc(10)
  head.writeUInt16BE(type, 0)
  head.writeUInt16BE(0x8001, 2)
  head.writeUInt32BE(10, 4)
  head.writeUInt16BE(data.length, 8)
  return Buffer.concat([owner, head, data])
}
const reply = (count: number, ...records: Buffer[]) => {
  const head = Buffer.alloc(12)
  head.writeUInt16BE(0x8400, 2)
  head.writeUInt16BE(count, 6)
  return Buffer.concat([head, ...records])
}
const details = (...pairs: string[]) => Buffer.concat(pairs.map(label))

test('nearby gateways answer the question Windows sends, in one packet or in two', async (t) => {
  const responder = createSocket('udp4')
  let sourcePort = 0
  t.after(() => responder.close())
  responder.on('message', (packet, from) => {
    sourcePort = from.port
    const send = (data: Buffer) => responder.send(data, from.port, from.address)
    if (packet.includes('Den.two')) {
      return send(reply(1, record(name('Den.two', ...kind.split('.')), 16,
        details('gatewayPort=18789', 'lanHost=192.168.1.9'))))
    }
    // The service's own name is at byte 12, and later names point back to it.
    const studio = Buffer.concat([label('Studio'), Buffer.from([0xc0, 12])])
    send(reply(2, record(name(...kind.split('.')), 12, studio),
      record(studio, 16, details('gatewayPort=18789', 'gatewayTls=1', 'lanHost=studio.local', 'displayName=The = studio'))))
    send(reply(1, record(name(...kind.split('.')), 12, Buffer.concat([label('Den.two'), Buffer.from([0xc0, 12])]))))
    // Broken and unrelated packets are ignored.
    send(Buffer.from([1, 2, 3]))
    send(reply(1, Buffer.from([0xc0, 12])))
    send(reply(1, record(name('_other', '_tcp', 'local'), 12, name('Printer', '_other', '_tcp', 'local'))))
  })
  responder.bind(0, '127.0.0.1')
  await once(responder, 'listening')
  const to = { address: '127.0.0.1', port: responder.address().port }
  const found = await localServices(kind, new AbortController().signal, 900, to, ['127.0.0.1'])
  if (process.platform === 'linux') assert.equal(sourcePort, 5353)
  else assert.ok(sourcePort > 0)
  assert.deepEqual(found.map((row) => advertisedClaw(row.name, row.fields)).map((row) => row && [row.name, row.address]), [
    ['The = studio', 'wss://studio.local:18789/'],
    ['Den.two', 'ws://192.168.1.9:18789/'],
  ])
})

test('looking for gateways stops at once when it is cancelled', async () => {
  const stop = new AbortController()
  const began = Date.now()
  setTimeout(() => stop.abort(), 50)
  assert.deepEqual(await localServices(kind, stop.signal, 5000, { address: '127.0.0.1', port: 9 }, ['127.0.0.1']), [])
  assert(Date.now() - began < 2000)
})

test('Linux nearby discovery reports an occupied mDNS port', { skip: process.platform !== 'linux' }, async (t) => {
  const holder = createSocket('udp4')
  t.after(() => holder.close())
  holder.bind(0, '0.0.0.0')
  await once(holder, 'listening')
  const port = holder.address().port
  await assert.rejects(
    localServices(
      kind,
      new AbortController().signal,
      500,
      { address: '127.0.0.1', port: 9 },
      ['127.0.0.1'],
      port,
    ),
    (error: NodeJS.ErrnoException) => {
      assert.equal(error.code, 'EADDRINUSE')
      assert.match(error.message, /Could not search for nearby gateways: UDP port \d+ is already in use/)
      assert.doesNotMatch(error.message, /bind EADDRINUSE/)
      return true
    },
  )
})
