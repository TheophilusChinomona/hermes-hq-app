import { SSHPreview } from '../electron/sshPreview'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { connect } from 'node:net'
import SSH, { type Connection } from 'ssh2'
import { WebSocketServer } from 'ws'
import { checkedSSHKey, validateHost, SSHSignIn, isSSHRecord } from '../electron/sshIdentity'
import { SSHGateway, pageToken } from '../electron/sshGateway'
import { sshPreviewTarget } from '../src/shared/ssh'
const host = { host: '127.0.0.1', port: 22, dashboard: 9119, user: 'fixture' }
test('only reviewed loopback HTTP previews and pinned SSH inputs are eligible', () => {
  for (const bad of [
    'https://localhost:3000',
    'http://localhost:999',
    'http://user@localhost:5000',
    'http://localhost.example:5000',
    'http://127.1:3000',
    'http://0.0.0.0:99999',
    'http://localhost:3010@evil.example',
  ])
    assert.equal(sshPreviewTarget(bad), undefined)
  assert.equal(sshPreviewTarget('http://[::1]:4000/report#page')?.host, '::1')
  for (const bad of [
    { user: '-p 77' },
    { dashboard: 0 },
    { port: 1.1 },
    { host: 'x.test/path' },
    { host: 'name@localhost' },
  ])
    assert.throws(() => validateHost({ ...host, ...bad }))
  assert.equal(pageToken('__HERMES_SESSION_TOKEN__ = "tiny"'), undefined)
})
test('only fresh SSH identities can retry a rejected encoding and retries are bounded', (t) => {
  const good = checkedSSHKey()
  let attempts = 0
  const generate = t.mock.method(SSH.utils, 'generateKeyPairSync', () => ({
    private: ++attempts === 2 ? good.privateKey : 'invalid fixture',
  }))
  assert.throws(() => checkedSSHKey('invalid saved key'), /Could not open/)
  assert.equal(generate.mock.callCount(), 0)
  assert.equal(checkedSSHKey().privateKey, good.privateKey)
  assert.equal(attempts, 2)
  assert.throws(() => checkedSSHKey(), /Could not open/)
  assert.equal(attempts, 5)
})

test(
  'SSH inspection, pin, private requests, WebSockets and invalidation use only the selected test host',
  { timeout: 18000 },
  async (t) => {
    let publicKey = '',
      auths = 0,
      token = 'fakefixture00001'
    const web = createServer(async (req, res) => {
      if (req.url === '/preview') {
        res.end(
          JSON.stringify({
            host: req.headers.host,
            private: req.headers['x-hq-preview'],
            auth: req.headers.authorization,
          }),
        )
        return
      }
      if (req.url === '/') {
        res.end('<script>window.__HERMES_SESSION_TOKEN__ = "' + token + '";</script>')
        return
      }
      if (req.headers.authorization !== 'Bearer ' + token) {
        res.writeHead(401)
        res.end()
        return
      }
      if (req.url === '/api/redirect') {
        res.writeHead(302, { location: 'https://invalid.example' })
        res.end()
        return
      }
      let body = ''
      for await (const part of req) body += part
      res.end(JSON.stringify({ body, host: req.headers.host }))
    })
    const ws = new WebSocketServer({ server: web })
    ws.on('connection', (socket, req) => {
      socket.send(
        new URL(req.url!, 'http://localhost').searchParams.get('token') === token ? 'connected' : 'rejected',
      )
      socket.close()
    })
    web.listen(0, '127.0.0.1')
    await once(web, 'listening')
    const dashboard = (web.address() as { port: number }).port
    const peers = new Set<Connection>()
    const ssh = new SSH.Server({ hostKeys: [checkedSSHKey().privateKey] }, (peer) => {
      peers.add(peer)
      peer.on('error', () => {})
      peer.on('close', () => {
        peers.delete(peer)
      })
      peer.on('authentication', (ctx) => {
        auths++
        if (
          ctx.method === 'publickey' &&
          ctx.username === host.user &&
          ctx.key.data.toString('base64') === publicKey
        )
          ctx.accept()
        else ctx.reject()
      })
      peer.on('tcpip', (accept, reject, info) => {
        if (info.destIP !== '127.0.0.1' || ![dashboard, 3001].includes(info.destPort)) {
          reject()
          return
        }
        const stream = accept()
        const socket = connect(dashboard, '127.0.0.1')
        socket.on('error', () => stream.destroy())
        stream.on('error', () => socket.destroy())
        stream.pipe(socket).pipe(stream)
      })
    })
    ssh.listen(0, '127.0.0.1')
    await once(ssh, 'listening')
    t.after(() => {
      for (const p of peers) p.end()
      ssh.close()
      ws.close()
      web.closeAllConnections()
      web.close()
    })
    const q = { ...host, dashboard, port: (ssh.address() as { port: number }).port }
    const signal = AbortSignal.timeout(12000)
    const signIn = new SSHSignIn()
    const challenge = await signIn.inspect(q, signal)
    assert.equal(auths, 0)
    assert.doesNotMatch(JSON.stringify(challenge), /PRIVATE KEY/)
    publicKey = challenge.publicKey.split(' ')[1]
    const choice = { id: challenge.id, fingerprint: challenge.fingerprint, name: 'Studio' }
    await assert.rejects(signIn.verify({ ...choice, fingerprint: 'fake' }, signal), /confirm/)
    await assert.rejects(signIn.verify({ ...choice, password: 'mock' }, signal), /Confirm/)
    const { record } = await signIn.verify(choice, signal)
    assert.ok(isSSHRecord(record))
    const invalid = new SSHGateway({ ...record.ssh, fingerprint: 'SHA256:' + 'A'.repeat(43) })
    await assert.rejects(invalid.start(), /changed/)
    assert.equal(auths, 0)
    invalid.close()
    const link = new SSHGateway(record.ssh)
    t.after(() => link.close())
    await link.start()
    const res = await link.authenticatedFetch('/api/test', { method: 'POST', body: 'fixture' })
    assert.deepEqual(await res.json(), { body: 'fixture', host: '127.0.0.1:' + dashboard })
    await assert.rejects(link.authenticatedFetch('//invalid.example'), /Invalid/)
    await assert.rejects(link.authenticatedFetch('/api/redirect'), /redirect/)
    token = 'changed0000000'
    assert.equal((await link.authenticatedFetch('/api/test')).status, 200)
    const connection = await link.attach('fixture')
    assert.equal(connection.url.includes(token), false)
    const socket = connection.dashboardSocket!()
    assert.equal(
      await new Promise((ok, fail) => {
        socket.onmessage = (e) => ok(String(e.data))
        socket.onerror = fail
      }),
      'connected',
    )
    assert.throws(() => link.preview('http://localhost:' + dashboard, () => {}), /separate/)
    const app = new SSHPreview(link, 'http://localhost:3001/preview', () => {})
    t.after(() => app.close())
    const local = await app.address('http://localhost:3001/preview')
    assert.equal(app.original(local), 'http://localhost:3001/preview')
    await assert.rejects(app.address('http://localhost:3002/preview'))
    assert.equal((await fetch(local)).status, 403)
    let headersFor: (id: number, url: string) => { cancel?: boolean; requestHeaders?: Record<string, string> }
    app.bind(
      {
        webRequest: {
          onBeforeRequest() {},
          onBeforeSendHeaders(callback: Function) {
            headersFor = (webContentsId, url) => {
              let answer = {}
              callback({ url, webContentsId, requestHeaders: {} }, (result: object) => {
                answer = result
              })
              return answer
            }
          },
        },
      } as unknown as import('electron').Session,
      17,
    )
    assert.equal(headersFor!(18, local).cancel, true)
    assert.equal(headersFor!(17, 'http://127.0.0.1:7000').cancel, true)
    const headers = headersFor!(17, local).requestHeaders
    const result = await fetch(local, { headers })
    assert.deepEqual(await result.json(), { host: 'localhost:3001' })
    app.close()
    assert.equal(headersFor!(17, local).cancel, true)
    await assert.rejects(fetch(local, { headers }))
    let closed = false
    const preview = link.preview('http://localhost:3001', () => {
      closed = true
    })
    link.close()
    assert.equal(closed, true)
    assert.throws(() => preview.channel(signal), /again/)
    await assert.rejects(link.start(), /again/)
    signIn.clear()
    await assert.rejects(signIn.verify(choice, signal), /confirm/)
  },
)
