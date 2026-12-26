import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import SSH, { type Connection } from 'ssh2'
import { SSHGateway } from '../electron/sshGateway'
import { hostToken, parseHostFiles } from '../electron/sshHostToken'
import { checkedSSHKey } from '../electron/sshIdentity'

const print = (token: string) => createHash('sha256').update(token).digest('hex').slice(0, 16)
const entry = (token: string, port: number, extra = {}) =>
  JSON.stringify({ role: 'serve', pid: 4242, host: '127.0.0.1', port, protocolVersion: 1, tokenFingerprint: print(token), ...extra }, null, 2)

test('only a matching, current sign-in record yields a token', () => {
  const token = 'fixture-token-0001'
  assert.equal(hostToken({ record: entry(token, 9119), token: token + '\n' }, 9119), token)
  assert.equal(hostToken({ record: entry(token, 9119), token }, 9120), undefined)
  assert.equal(hostToken({ record: entry('another-token-01', 9119), token }, 9119), undefined)
  assert.equal(hostToken({ record: entry(token, 9119, { protocolVersion: 2 }), token }, 9119), undefined)
  assert.equal(hostToken({ record: '{', token }, 9119), undefined)
  for (const bad of ['short', 'has a space here', 'x'.repeat(513)])
    assert.equal(hostToken({ record: entry(bad, 9119), token: bad }, 9119), undefined)
  assert.deepEqual(parseHostFiles('welcome to otto\n'), [])
})

type Mode = 'page' | 'dashboard' | 'serve' | 'gated'
async function rig(t: TestContext, options: { mode: Mode; sftp?: boolean; exec?: boolean; status?: boolean }) {
  const home = mkdtempSync(join(tmpdir(), 'hq-host-token-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const state = { mode: options.mode, token: 'fixture-token-0001', files: 0, commands: 0, env: {} as Record<string, string> }
  const web = createServer((req, res) => {
    if (req.url === '/api/status' && options.status !== false)
      return void res.end(JSON.stringify({ version: '1.1.0', auth_required: state.mode === 'gated' }))
    if (req.url === '/') {
      if (state.mode === 'serve') res.writeHead(404, { 'content-type': 'application/json' }).end('{"error":"Headless"}')
      else res.end(state.mode === 'page' ? `<script>window.__HERMES_SESSION_TOKEN__="${state.token}";</script>` : '<html></html>')
      return
    }
    const ok = req.headers.authorization === 'Bearer ' + state.token
    res.writeHead(ok ? 200 : 401).end('{}')
  })
  web.listen(0, '127.0.0.1')
  await once(web, 'listening')
  const dashboard = (web.address() as { port: number }).port
  const hostKey = checkedSSHKey(),
    clientKey = checkedSSHKey()
  const peers = new Set<Connection>()
  const ssh = new SSH.Server({ hostKeys: [hostKey.privateKey] }, (peer) => {
    peers.add(peer)
    peer.on('error', () => {})
    peer.on('close', () => peers.delete(peer))
    peer.on('authentication', (ctx) => ctx.accept())
    peer.on('tcpip', (accept) => {
      const stream = accept()
      const socket = connect(dashboard, '127.0.0.1')
      socket.on('error', () => stream.destroy())
      stream.on('error', () => socket.destroy())
      stream.pipe(socket).pipe(stream)
    })
    peer.on('session', (accept) => {
      const session = accept()
      session.on('exec', (acceptExec, reject, info) => {
        if (options.exec === false) return void reject()
        state.commands++
        const channel = acceptExec()
        const shell = existsSync('/bin/zsh') ? '/bin/zsh' : '/bin/sh'
        const child = spawn(shell, ['-f', '-c', info.command], { env: { PATH: '/usr/bin:/bin', HOME: home, ...state.env } })
        child.stdout.on('data', (data) => channel.write(data))
        child.on('close', (code) => {
          channel.exit(code ?? 1)
          channel.end()
        })
      })
      if (options.sftp === false) return
      session.on('sftp', (acceptSFTP) => {
        const sftp = acceptSFTP()
        const { OK, FAILURE, NO_SUCH_FILE, EOF } = SSH.utils.sftp.STATUS_CODE
        const open: Buffer[] = []
        const stats = (path: string) => {
          const s = lstatSync(join(home, path))
          return { mode: s.mode, size: s.size, uid: s.uid, gid: s.gid, atime: 0, mtime: 0 }
        }
        sftp.on('LSTAT', (id, path) => {
          try {
            sftp.attrs(id, stats(path) as never)
          } catch {
            sftp.status(id, NO_SUCH_FILE)
          }
        })
        sftp.on('OPEN', (id, path) => {
          try {
            state.files++
            const handle = Buffer.alloc(4)
            handle.writeUInt32BE(open.push(readFileSync(join(home, path))) - 1)
            sftp.handle(id, handle)
          } catch {
            sftp.status(id, FAILURE)
          }
        })
        sftp.on('FSTAT', (id, handle) => sftp.attrs(id, { mode: 0o100600, size: open[handle.readUInt32BE()].length, uid: 0, gid: 0, atime: 0, mtime: 0 } as never))
        sftp.on('READ', (id, handle, offset, length) => {
          const part = open[handle.readUInt32BE()].subarray(offset, offset + length)
          if (part.length) sftp.data(id, part)
          else sftp.status(id, EOF)
        })
        sftp.on('CLOSE', (id) => sftp.status(id, OK))
      })
    })
  })
  ssh.listen(0, '127.0.0.1')
  await once(ssh, 'listening')
  const link = new SSHGateway({
    host: '127.0.0.1',
    port: (ssh.address() as { port: number }).port,
    user: 'juno',
    dashboard,
    fingerprint: 'SHA256:' + createHash('sha256').update(hostKey.key.getPublicSSH()).digest('base64').replace(/=+$/, ''),
    privateKey: clientKey.privateKey,
  })
  t.after(() => {
    link.close()
    for (const peer of peers) peer.end()
    ssh.close()
    web.closeAllConnections()
    web.close()
  })
  const publish = (token = state.token, { folder = '.local/state/hermes/gateway-locks', role = 'serve', port = dashboard, mode = 0o600 } = {}) => {
    const base = join(home, folder)
    mkdirSync(base, { recursive: true, mode: 0o700 })
    for (const [kind, text] of [['json', entry(token, port)], ['token', token]]) {
      const path = join(base, `host-${role}.${kind}`)
      writeFileSync(path, text)
      chmodSync(path, mode)
    }
    return base
  }
  const works = async () => assert.equal((await link.authenticatedFetch('/api/sessions')).status, 200)
  return { link, state, publish, works, home }
}
// The stand-in for the other computer runs a Unix shell and keeps Unix file modes.
const time = { timeout: 20_000, skip: process.platform === 'win32' }

test('a page that carries the token still signs in without reading a file', time, async (t) => {
  const r = await rig(t, { mode: 'page' })
  r.publish('unrelated-token-1')
  await r.works()
  assert.deepEqual([r.state.files, r.state.commands], [0, 0])
})

for (const mode of ['dashboard', 'serve'] as const)
  test(`hermes ${mode} without a page token signs in with its private file, and again after a restart`, time, async (t) => {
    const r = await rig(t, { mode })
    r.publish()
    await r.works()
    assert.equal(r.state.commands, 0)
    r.state.token = 'fixture-token-0002'
    r.publish()
    await r.works()
  })

test('a Desktop-started backend is found under its own role', time, async (t) => {
  const r = await rig(t, { mode: 'serve' })
  r.publish('another-port-token', { port: 1 })
  r.publish(undefined, { role: 'desktop-serve' })
  await r.works()
})

test('without SFTP one fixed command reads the usual folder', time, async (t) => {
  const r = await rig(t, { mode: 'serve', sftp: false })
  r.publish()
  await r.works()
  assert.equal(r.state.commands, 1)
})

test('a moved folder is found by command, also past a leftover in the usual one', time, async (t) => {
  const r = await rig(t, { mode: 'dashboard' })
  r.publish('leftover-token-01')
  r.publish(undefined, { folder: 'moved/hermes/gateway-locks' })
  r.state.env.XDG_STATE_HOME = join(r.home, 'moved')
  await r.works()
  r.state.env = { HERMES_GATEWAY_LOCK_DIR: join(r.home, 'locks') }
  r.state.token = 'fixture-token-0003'
  r.publish(undefined, { folder: 'locks' })
  await r.works()
})

test('missing, shared, linked and mismatched files are refused with a clear message', time, async (t) => {
  for (const prepare of [
    () => {},
    (r: Awaited<ReturnType<typeof rig>>) => r.publish(undefined, { port: 1 }),
    (r: Awaited<ReturnType<typeof rig>>) => r.publish(undefined, { mode: 0o640 }),
    (r: Awaited<ReturnType<typeof rig>>) => {
      const base = r.publish()
      const path = join(base, 'host-serve.token')
      writeFileSync(join(r.home, 'elsewhere'), r.state.token, { mode: 0o600 })
      rmSync(path)
      symlinkSync(join(r.home, 'elsewhere'), path)
    },
    (r: Awaited<ReturnType<typeof rig>>) => writeFileSync(join(r.publish(), 'host-serve.token'), 'torn-restart-token'),
  ]) {
    const r = await rig(t, { mode: 'dashboard' })
    prepare(r)
    await assert.rejects(r.link.start(), (error: Error) => {
      assert.match(error.message, /cannot read its sign-in file/)
      assert.equal(error.message.includes(r.state.token), false)
      return true
    })
  }
  const blocked = await rig(t, { mode: 'serve', sftp: false, exec: false })
  blocked.publish()
  await assert.rejects(blocked.link.start(), /cannot read its sign-in file/)
})

test('a dashboard that needs an account, or a port that is not Hermes, never reads the file', time, async (t) => {
  const gated = await rig(t, { mode: 'gated' })
  gated.publish()
  await assert.rejects(gated.link.start(), /requires an account/)
  const other = await rig(t, { mode: 'serve', status: false })
  other.publish()
  await assert.rejects(other.link.start(), /did not answer/)
  assert.deepEqual([gated.state.files, gated.state.commands, other.state.files, other.state.commands], [0, 0, 0, 0])
})
