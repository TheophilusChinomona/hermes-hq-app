import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WebSocketServer } from 'ws'
import { countedConnection, countSend, MeasuredSocket } from '../electron/measuredSocket'
import { Files } from '../electron/files'
import type { GatewayClient } from '../vendor/hermes/node/gateway-client'

test('a large photo is counted as it leaves, arrives as one message, and nothing comes between its parts', async (t) => {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  t.after(() => server.close())
  const got: string[] = []
  let all = () => {}
  const arrived = new Promise<void>((done) => {
    all = done
  })
  server.on('connection', (socket) =>
    socket.on('message', (data, binary) => {
      assert.equal(binary, false)
      got.push(data.toString())
      if (got.length === 4) all()
    }),
  )
  await new Promise((done) => server.once('listening', done))
  const socket = new MeasuredSocket('ws://127.0.0.1:' + (server.address() as AddressInfo).port)
  await new Promise((done) => socket.once('open', done))
  t.after(() => socket.terminate())
  const photo = 'aé'.repeat(400_000) + 'end-of-this-photo'.repeat(6)
  const seen: number[] = []
  const off = countSend(photo, (sent, total) => seen.push(sent / total))
  const message = JSON.stringify({ method: 'image.attach_bytes', params: { content_base64: photo } })
  let flushed = false
  socket.send('before')
  socket.send(message, () => {
    flushed = true
  })
  socket.send('during')
  socket.send(photo.slice(0, 300_000))
  await arrived
  assert.deepEqual(got, ['before', message, 'during', photo.slice(0, 300_000)])
  assert.ok(flushed)
  assert.ok(seen.length > 15, String(seen.length))
  assert.equal(seen.at(-1), 1)
  assert.deepEqual(
    seen,
    [...seen].sort((a, b) => a - b),
  )
  off()
  const before = seen.length
  socket.send(message)
  assert.equal(seen.length, before)
  // Small ones are not worth it.
  countSend('tiny', () => assert.fail())()
})

test('a connection that closes in the middle ends the count and drops the rest', async (t) => {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  t.after(() => server.close())
  await new Promise((done) => server.once('listening', done))
  const socket = new MeasuredSocket('ws://127.0.0.1:' + (server.address() as AddressInfo).port)
  await new Promise((done) => socket.once('open', done))
  const photo = 'x'.repeat(5_000_000)
  const off = countSend(photo, () => {})
  const result = new Promise((done) => socket.send(photo, done))
  const late = new Promise((done) => socket.send('late', done))
  socket.terminate()
  assert.ok((await result) instanceof Error)
  assert.ok((await late) instanceof Error)
  off()
})

test('a photo sent to another computer shows its percent, and one for this Mac does not', async (t) => {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  t.after(() => server.close())
  server.on('connection', (socket) => socket.on('message', () => socket.send('ok')))
  await new Promise((done) => server.once('listening', done))
  const socket = new MeasuredSocket('ws://127.0.0.1:' + (server.address() as AddressInfo).port)
  await new Promise((done) => socket.once('open', done))
  t.after(() => socket.terminate())
  const dir = await mkdtemp(join(tmpdir(), 'hq-photo-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await writeFile(join(dir, 'oak.png'), randomBytes(3 * 1024 * 1024))
  const client = {
    request: (method: string, params: unknown) =>
      new Promise((done) => {
        socket.once('message', () => done({ attached: true, path: '/srv/oak.png', mime: 'image/png' }))
        socket.send(JSON.stringify({ id: 1, method, params }))
      }),
  } as unknown as GatewayClient
  for (const remote of [true, false]) {
    const seen: (number | undefined)[] = []
    const files = new Files(dir, remote, (_message, _file, state, percent) => {
      if (state === 'uploading') seen.push(percent)
    })
    const photo = await files.pick(join(dir, 'oak.png'))
    await files.attach(client, 'one', [photo], 'message', 'juno')
    if (!remote) {
      assert.deepEqual(seen, [undefined])
      continue
    }
    assert.equal(seen[0], undefined)
    assert.ok(seen.length > 20, String(seen.length))
    assert.equal(seen.at(-1), 99)
  }
})

test('a gateway keeps a socket of its own, and any other gets one that counts', () => {
  const grant = {
    url: 'wss://gateway.example.com/api/ws',
    protocols: [],
    profile_id: 'juno',
    instance_id: 'dashboard',
  }
  assert.equal(typeof countedConnection(grant).dashboardSocket, 'function')
  const own = { ...grant, dashboardSocket: () => ({}) as WebSocket }
  assert.equal(countedConnection(own), own)
})
