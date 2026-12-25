import assert from 'node:assert/strict'
import childProcess, { execFile } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { syncBuiltinESMExports } from 'node:module'
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import * as http from 'node:http'
import * as net from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as tls from 'node:tls'
import test from 'node:test'
import { promisify } from 'node:util'
import { WebSocketServer } from 'ws'
import {
  attach,
  bootstrap,
  clientFor,
  hydrateMacLoginEnv,
  localCommand,
  localInstallation,
  localSource,
  resetHydratedMacLoginEnv,
} from '../electron/connection'
import { Files } from '../electron/files'
import { Hermes } from '../electron/gateway'
import { GatewayHttpError, localTicket } from '../electron/gatewayHttp'
import { GatewayReachability, reachability } from '../electron/gatewayReachability'
import {
  createProxyTlsSocket,
  installSystemCACertificates,
  installSystemNetwork,
  resetSystemNetwork,
  resolveSystemProxy,
} from '../electron/systemNetwork'
import { GatewayClient, GatewayConfigurationError } from '../vendor/hermes/node/gateway-client'
import type { DesktopEvent } from '../src/shared/types'
import { shellScript, windows } from './support/platform'

const runExec = promisify(execFile)

function saveEnv(keys: readonly string[]) {
  const snapshot = new Map<string, string | undefined>()
  for (const key of keys) snapshot.set(key, process.env[key])
  return () => {
    for (const [key, value] of snapshot) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

async function createSelfSignedLoopbackCert(dir: string) {
  const key = join(dir, 'key.pem')
  const cert = join(dir, 'cert.pem')
  const conf = join(dir, 'tls.conf')
  await writeFile(
    conf,
    [
      '[req]',
      'prompt=no',
      'distinguished_name=dn',
      'x509_extensions=ext',
      '[dn]',
      'CN=127.0.0.1',
      '[ext]',
      'subjectAltName=IP:127.0.0.1',
      'basicConstraints=CA:FALSE',
    ].join('\n'),
  )
  await runExec(windows ? 'C:\\Program Files\\Git\\usr\\bin\\openssl.exe' : '/usr/bin/openssl', [
    'req',
    '-new',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-x509',
    '-days',
    '1',
    '-config',
    conf,
    '-out',
    cert,
    '-keyout',
    key,
  ])
  return { key: await readFile(key, 'utf8'), cert: await readFile(cert, 'utf8') }
}

test('installSystemCACertificates merges OS roots idempotently without throwing', () => {
  const first = installSystemCACertificates()
  assert.equal(typeof first, 'number')
  assert.ok(first >= 0)
  // Second call is a clean idempotent no-op.
  assert.equal(installSystemCACertificates(), 0)
})

test('installSystemNetwork bypasses direct/loopback/not-ready, stays test-mockable, and preserves manual redirects + Set-Cookie behind proxies', async (t) => {
  const savedFetch = globalThis.fetch
  const directCalls: string[] = []
  const resolvedProxyUrls: string[] = []
  const sessionCalls: { url: string; bypass?: boolean; credentials?: RequestCredentials }[] = []
  const netReqCalls: { url: string; method: string; redirect: string; headers: Record<string, string>; body: string }[] = []
  let ready = false
  let proxyResult = 'DIRECT'
  let manualMode: 'redirect' | 'ok' | 'hang' = 'redirect'

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    directCalls.push(url)
    return Response.json({ source: 'direct', url })
  }) as typeof fetch

  t.after(() => {
    resetSystemNetwork()
    globalThis.fetch = savedFetch
  })

  installSystemNetwork({
    app: { isReady: () => ready },
    session: {
      resolveProxy: async (url) => {
        resolvedProxyUrls.push(url)
        if (url.includes('direct.example.invalid')) return 'DIRECT'
        return proxyResult
      },
      fetch: (async (input: RequestInfo | URL, init?: RequestInit & { bypassCustomProtocolHandlers?: boolean }) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
        sessionCalls.push({ url, bypass: init?.bypassCustomProtocolHandlers, credentials: init?.credentials })
        return Response.json({ source: 'session-fetch', url })
      }) as typeof fetch,
    },
    net: {
      request(opts: { url: string; method: string; redirect: string; credentials: string; bypassCustomProtocolHandlers: boolean }) {
        assert.equal(opts.redirect, 'manual')
        assert.equal(opts.credentials, 'omit')
        assert.equal(opts.bypassCustomProtocolHandlers, true)
        const req = new EventEmitter() as EventEmitter & {
          setHeader: (k: string, v: string) => void
          write: (chunk: Buffer | string) => void
          end: (chunk?: Buffer | string) => void
          abort: () => void
        }
        const headers: Record<string, string> = {}
        const chunks: Buffer[] = []
        let aborted = false
        req.setHeader = (k, v) => {
          headers[k.toLowerCase()] = v
        }
        req.write = (chunk) => {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
        }
        req.abort = () => {
          aborted = true
        }
        req.end = (chunk) => {
          if (chunk) req.write(chunk)
          netReqCalls.push({
            url: opts.url,
            method: opts.method,
            redirect: opts.redirect,
            headers,
            body: Buffer.concat(chunks).toString('utf8'),
          })
          queueMicrotask(() => {
            if (aborted) return
            if (manualMode === 'redirect') {
              req.emit('redirect', 302, 'GET', 'https://team.cloudflareaccess.com/cdn-cgi/access/login', {
                location: ['https://team.cloudflareaccess.com/cdn-cgi/access/login'],
                'cf-ray': ['test-ray-1'],
              })
            } else if (manualMode === 'ok') {
              const res = new EventEmitter() as EventEmitter & { statusCode: number; headers: Record<string, string | string[]> }
              res.statusCode = 200
              res.headers = {
                'content-type': 'application/json',
                'set-cookie': [
                  'hermes_session_at=alpha; Path=/; HttpOnly',
                  'hermes_session_rt=beta; Path=/; HttpOnly',
                ],
              }
              req.emit('response', res)
              res.emit('data', Buffer.from(JSON.stringify({ ok: true, echoedCookie: headers.cookie })))
              res.emit('end')
            }
          })
        }
        return req
      },
    },
  })

  // 1. Not ready -> direct fallback + resolveSystemProxy returns DIRECT.
  assert.equal(await resolveSystemProxy('https://studio.example.invalid/api/status'), 'DIRECT')
  assert.equal((await (await fetch('https://studio.example.invalid/api/status')).json()).source, 'direct')

  // 2. Ready + loopback -> bypasses proxy resolution & uses direct fetch.
  ready = true
  proxyResult = 'PROXY 127.0.0.1:8888'
  assert.equal(await resolveSystemProxy('wss://127.0.0.1:8443/api/ws'), 'DIRECT')
  assert.equal(await resolveSystemProxy('https://localhost:8443/api/status'), 'DIRECT')
  assert.equal((await (await fetch('http://127.0.0.1:9000/api/status')).json()).source, 'direct')
  assert.equal(sessionCalls.length, 0)

  // 3. Ready + DIRECT -> direct fetch.
  assert.equal(await resolveSystemProxy('https://direct.example.invalid/api/status'), 'DIRECT')
  assert.equal((await (await fetch('https://direct.example.invalid/api/status')).json()).source, 'direct')

  // 4. Ready + proxied + wss -> resolves proxy using https scheme without leaking query/tickets.
  assert.equal(
    await resolveSystemProxy('wss://gateway.example.invalid:8443/api/ws?profile=default&ticket=secret-ticket#frag'),
    'PROXY 127.0.0.1:8888',
  )
  assert.equal(resolvedProxyUrls.at(-1), 'https://gateway.example.invalid:8443/api/ws')
  assert.equal(resolvedProxyUrls.some((u) => u.includes('secret-ticket') || u.includes('frag')), false)

  // 5. Ready + proxied + redirect: 'error' -> session.fetch with credentials: 'omit' and bypassCustomProtocolHandlers: true.
  const sesRes = await fetch('https://gateway.example.invalid/api/status?token=secret-query', { redirect: 'error' })
  assert.equal((await sesRes.json()).source, 'session-fetch')
  assert.equal(sessionCalls.at(-1)?.bypass, true)
  assert.equal(sessionCalls.at(-1)?.credentials, 'omit')
  assert.equal(resolvedProxyUrls.at(-1), 'https://gateway.example.invalid/api/status')

  // 6. Ready + proxied + redirect: 'manual' on 302 -> preserves Cloudflare Access Location & cf-ray.
  manualMode = 'redirect'
  const redir = await fetch('https://gateway.example.invalid/api/status', { redirect: 'manual' })
  assert.equal(redir.status, 302)
  assert.equal(redir.headers.get('location'), 'https://team.cloudflareaccess.com/cdn-cgi/access/login')
  assert.equal(redir.headers.get('cf-ray'), 'test-ray-1')

  // 7. Ready + proxied + redirect: 'manual' on 200 POST -> preserves body, Cookie request header, and multi Set-Cookie.
  manualMode = 'ok'
  const login = await fetch('https://gateway.example.invalid/auth/password-login', {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/json', cookie: 'hermes_session_at=prev' },
    body: JSON.stringify({ user: 'sample' }),
  })
  assert.equal(login.status, 200)
  assert.deepEqual(login.headers.getSetCookie(), [
    'hermes_session_at=alpha; Path=/; HttpOnly',
    'hermes_session_rt=beta; Path=/; HttpOnly',
  ])
  assert.deepEqual(await login.json(), { ok: true, echoedCookie: 'hermes_session_at=prev' })
  assert.equal(netReqCalls.at(-1)?.body, '{"user":"sample"}')

  // 8. AbortSignal aborts in-flight manual net.request cleanly.
  manualMode = 'hang'
  const ac = new AbortController()
  const hanging = fetch('https://gateway.example.invalid/slow', { redirect: 'manual', signal: ac.signal })
  ac.abort()
  await assert.rejects(hanging, (err: unknown) => err instanceof Error && err.name === 'AbortError')

  // 9. Playwright/unit test monkey-patching globalThis.fetch still intercepts all callers cleanly.
  const currentShim = globalThis.fetch
  globalThis.fetch = (async () => Response.json({ source: 'test-override' })) as typeof fetch
  assert.equal((await (await fetch('https://gateway.example.invalid/api/status')).json()).source, 'test-override')
  globalThis.fetch = currentShim
  assert.ok(directCalls.length >= 3)
})

test('createProxyTlsSocket establishes a TLS connection over an HTTP CONNECT proxy and honors aborts/refusals', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'hq-proxy-tls-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const { key, cert } = await createSelfSignedLoopbackCert(dir)

  const tlsServer = tls.createServer({ key, cert }, (socket) => {
    socket.once('data', (data) => {
      socket.write(Buffer.from('echo:' + data.toString('utf8')))
    })
  })
  await new Promise<void>((r) => tlsServer.listen(0, '127.0.0.1', r))
  t.after(() => tlsServer.close())
  const tlsPort = (tlsServer.address() as net.AddressInfo).port

  const seenConnects: string[] = []
  let refuseConnect = false
  const proxy = http.createServer()
  proxy.on('connect', (req, clientSocket, head) => {
    seenConnects.push(req.url ?? '')
    if (refuseConnect) {
      clientSocket.write('HTTP/1.1 407 Proxy Authentication Required\r\n\r\n')
      clientSocket.destroy()
      return
    }
    const [host, portStr] = (req.url ?? '').split(':')
    const upstream = net.connect(Number(portStr), host, () => {
      clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      if (head.length) upstream.write(head)
      upstream.pipe(clientSocket)
      clientSocket.pipe(upstream)
    })
    upstream.on('error', () => clientSocket.destroy())
    clientSocket.on('error', () => upstream.destroy())
  })
  await new Promise<void>((r) => proxy.listen(0, '127.0.0.1', r))
  t.after(() => proxy.close())
  const proxyPort = (proxy.address() as net.AddressInfo).port

  const socket = await createProxyTlsSocket(
    `PROXY 127.0.0.1:${proxyPort}; DIRECT`,
    '127.0.0.1',
    tlsPort,
    { rejectUnauthorized: false },
  )
  t.after(() => socket.destroy())
  assert.deepEqual(seenConnects, [`127.0.0.1:${tlsPort}`])
  const reply = await new Promise<string>((resolve, reject) => {
    socket.once('data', (chunk) => resolve(chunk.toString('utf8')))
    socket.once('error', reject)
    socket.write('ping')
  })
  assert.equal(reply, 'echo:ping')

  // Refused CONNECT returns a clean error.
  refuseConnect = true
  await assert.rejects(
    createProxyTlsSocket(`PROXY 127.0.0.1:${proxyPort}`, '127.0.0.1', tlsPort, { rejectUnauthorized: false }),
    /407/,
  )

  // Aborted signal fails immediately.
  const aborted = new AbortController()
  aborted.abort()
  await assert.rejects(
    createProxyTlsSocket(`PROXY 127.0.0.1:${proxyPort}`, '127.0.0.1', tlsPort, { rejectUnauthorized: false }, aborted.signal),
    (err: unknown) => err instanceof Error && err.name === 'AbortError',
  )

  // Unsupported proxy scheme fails cleanly.
  await assert.rejects(
    createProxyTlsSocket('SOCKS5 127.0.0.1:1080', '127.0.0.1', tlsPort, {}),
    /Unsupported system proxy/,
  )
})

test('localCommand skips non-executable shadowing entries, omits empty PATH segments, and discovers ~/.hermes/bin + .venv', shellScript, async (t) => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'hq-conn-disc-')))
  const restoreEnv = saveEnv(['HOME', 'PATH', 'HQ_BOT_HERMES', 'HERMES_HOME'])
  t.after(async () => {
    resetHydratedMacLoginEnv()
    restoreEnv()
    await rm(dir, { recursive: true, force: true })
  })

  delete process.env.HQ_BOT_HERMES
  delete process.env.HERMES_HOME
  process.env.HOME = dir
  delete process.env.PATH

  // Create a directory named `hermes` in ~/.local/bin (must NOT match!).
  await mkdir(join(dir, '.local/bin/hermes'), { recursive: true })
  // Create a non-executable file in ~/.hermes/bin/hermes (must NOT match!).
  await mkdir(join(dir, '.hermes/bin'), { recursive: true })
  await writeFile(join(dir, '.hermes/bin/hermes'), '#!/bin/sh\nexit 0\n', { mode: 0o644 })
  // Create a valid executable in ~/.hermes/hermes-agent/.venv/bin/hermes.
  await mkdir(join(dir, '.hermes/hermes-agent/.venv/bin'), { recursive: true })
  const venvBin = join(dir, '.hermes/hermes-agent/.venv/bin/hermes')
  await writeFile(venvBin, '#!/bin/sh\nexit 0\n', { mode: 0o755 })

  const cmd = localCommand()
  assert.equal(cmd.bin, venvBin)
  assert.equal(cmd.env.PATH.includes('::'), false, 'undefined PATH must never produce empty :: segment')
  assert.equal(cmd.env.PATH.startsWith(':'), false)
  assert.equal(cmd.env.PATH.endsWith(':'), false)
  assert.equal(localInstallation(), 'installed')

  // Making ~/.hermes/bin/hermes executable promotes it ahead of .venv.
  await chmod(join(dir, '.hermes/bin/hermes'), 0o755)
  assert.equal(localCommand().bin, join(dir, '.hermes/bin/hermes'))

  // Executable discovered via process.env.PATH resolves to an absolute path.
  await rm(join(dir, '.hermes/bin/hermes'))
  await rm(venvBin)
  const customDir = join(dir, 'custom-path-bin')
  await mkdir(customDir, { recursive: true })
  const customBin = join(customDir, 'hermes')
  await writeFile(customBin, '#!/bin/sh\nexit 0\n', { mode: 0o755 })
  process.env.PATH = `${customDir}:/usr/bin:/bin`
  assert.equal(localCommand().bin, customBin)
})

test('localSource and bootstrap discover .venv python, respect HERMES_HOME & symlink boundaries, and preserve HQ_BOT_HERMES isolation', shellScript, async (t) => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'hq-conn-src-')))
  const outside = await realpath(await mkdtemp(join(tmpdir(), 'hq-conn-outside-')))
  const restoreEnv = saveEnv(['HOME', 'PATH', 'HQ_BOT_HERMES', 'HERMES_HOME'])
  t.after(async () => {
    restoreEnv()
    await rm(dir, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
  })

  delete process.env.HQ_BOT_HERMES
  process.env.HOME = dir
  process.env.PATH = '/usr/bin:/bin'
  const customHome = join(dir, 'my-hermes-home')
  process.env.HERMES_HOME = customHome

  const script = join(customHome, 'hermes-agent/ui-tui/scripts/gateway_bootstrap.py')
  await mkdir(join(customHome, 'hermes-agent/ui-tui/scripts'), { recursive: true })
  await writeFile(script, 'print("{}")\n')
  const venvPy = join(customHome, 'hermes-agent/.venv/bin/python3')
  await mkdir(join(customHome, 'hermes-agent/.venv/bin'), { recursive: true })
  await writeFile(venvPy, '#!/bin/sh\nexit 0\n', { mode: 0o755 })

  const found = localSource()
  assert.equal(found?.python, venvPy)
  assert.equal(found?.base, customHome)
  const fast = bootstrap('default')
  assert.equal(fast?.python, venvPy)
  assert.equal(fast?.home, customHome)
  assert.equal(fast?.base, customHome)

  // HQ_BOT_HERMES override disables bootstrap() and reports 'override' when missing.
  process.env.HQ_BOT_HERMES = join(dir, 'missing-override')
  assert.equal(bootstrap('default'), undefined)
  assert.equal(localInstallation(), 'override')
  delete process.env.HQ_BOT_HERMES

  // Symlinked gateway_bootstrap.py pointing outside HERMES_HOME is rejected.
  const evilScript = join(outside, 'escape.py')
  await writeFile(evilScript, 'print("{}")\n')
  await rm(script)
  await symlink(evilScript, script)
  assert.equal(bootstrap('default'), undefined)
})

test('hydrateMacLoginEnv imports only allowlisted PATH dirs and unset HERMES_HOME on packaged macOS', shellScript, async (t) => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'hq-hydrate-')))
  const restoreEnv = saveEnv(['HOME', 'PATH', 'HQ_BOT_HERMES', 'HQ_BOT_TEST_HOME', 'HERMES_HOME', 'NODE_OPTIONS', 'DYLD_INSERT_LIBRARIES'])
  t.after(async () => {
    resetHydratedMacLoginEnv()
    restoreEnv()
    await rm(dir, { recursive: true, force: true })
  })

  delete process.env.HQ_BOT_HERMES
  delete process.env.HQ_BOT_TEST_HOME
  delete process.env.HERMES_HOME
  delete process.env.NODE_OPTIONS
  delete process.env.DYLD_INSERT_LIBRARIES
  process.env.HOME = dir
  process.env.PATH = '/usr/bin:/bin'

  const loginBinDir = join(dir, 'conda-env/bin')
  const loginHermesHome = join(dir, 'custom-hermes')
  await mkdir(loginBinDir, { recursive: true })
  await mkdir(loginHermesHome, { recursive: true })
  await writeFile(join(loginBinDir, 'hermes'), '#!/bin/sh\nexit 0\n', { mode: 0o755 })

  const calls: string[][] = []
  const probe = async (_shell: string, args: string[]) => {
    calls.push(args)
    if (args[0] === '-lc') {
      // Simulate login shell without conda; interactive fallback should pick it up.
      return ['PATH=/usr/bin:/bin:./relative-ignored', 'NODE_OPTIONS=--evil', 'DYLD_INSERT_LIBRARIES=/tmp/bad.dylib'].join('\0')
    }
    return [
      `PATH=${loginBinDir}:/nonexistent/path:./relative`,
      `HERMES_HOME=${loginHermesHome}`,
      'NODE_OPTIONS=--still-ignored',
    ].join('\0')
  }

  // Non-packaged is a no-op.
  await hydrateMacLoginEnv({ isPackaged: false, platform: 'darwin', probe })
  assert.equal(calls.length, 0)

  // Packaged darwin runs -lc then -ilc fallback when hermes wasn't found yet.
  await hydrateMacLoginEnv({ isPackaged: true, platform: 'darwin', probe })
  assert.equal(calls.length, 2)
  assert.equal(localCommand().bin, join(loginBinDir, 'hermes'))
  assert.equal(process.env.HERMES_HOME, loginHermesHome)
  assert.equal(process.env.NODE_OPTIONS, undefined)
  assert.equal(process.env.DYLD_INSERT_LIBRARIES, undefined)
  assert.equal(localCommand().env.PATH.includes('./relative'), false)
})

test('attach falls back from broken bootstrap to CLI, sanitizes errors without leaking stdout/stderr, and clientFor retries --start on recovery', shellScript, async (t) => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'hq-attach-test-')))
  const restoreEnv = saveEnv(['HOME', 'PATH', 'HQ_BOT_HERMES', 'HERMES_HOME'])
  t.after(async () => {
    resetHydratedMacLoginEnv()
    restoreEnv()
    await rm(dir, { recursive: true, force: true })
  })

  delete process.env.HQ_BOT_HERMES
  delete process.env.HERMES_HOME
  process.env.HOME = dir
  process.env.PATH = '/usr/bin:/bin'

  // 1. Broken bootstrap output falls back cleanly to executable CLI.
  const hermesRoot = join(dir, '.hermes')
  await mkdir(join(hermesRoot, 'hermes-agent/ui-tui/scripts'), { recursive: true })
  await writeFile(join(hermesRoot, 'hermes-agent/ui-tui/scripts/gateway_bootstrap.py'), '# dummy\n')
  await mkdir(join(hermesRoot, '.venv/bin'), { recursive: true })
  await writeFile(
    join(hermesRoot, '.venv/bin/python3'),
    '#!/bin/sh\nprintf \'{"url":"ws://127.0.0.1:9999/ws","protocols":["v1"],"instance_id":"i1","profile_id":"/wrong/profile"}\\n\'\n',
    { mode: 0o755 },
  )
  await mkdir(join(dir, '.local/bin'), { recursive: true })
  const cli = join(dir, '.local/bin/hermes')
  await writeFile(
    cli,
    '#!/bin/sh\nprintf \'{"url":"ws://127.0.0.1:9876/ws","protocols":["hermes-gateway-v1"],"instance_id":"cli-1","profile_id":"default"}\\n\'\n',
    { mode: 0o755 },
  )
  const fallbackGrant = await attach('default', false)
  assert.equal(fallbackGrant.url, 'ws://127.0.0.1:9876/ws')
  assert.equal(fallbackGrant.instance_id, 'cli-1')

  // 2. Sanitized errors: ENOENT, EACCES, stopped (!start), failed start (start=true), invalid JSON — zero secret leakage.
  process.env.HQ_BOT_HERMES = join(dir, 'does-not-exist')
  await assert.rejects(attach('default', false), /Install Hermes Agent or set HQ_BOT_HERMES/)

  const nonExec = join(dir, 'not-executable')
  await writeFile(nonExec, '#!/bin/sh\nexit 0\n', { mode: 0o644 })
  process.env.HQ_BOT_HERMES = nonExec
  await assert.rejects(attach('default', false), /isn’t executable/)

  const leakyFail = join(dir, 'leaky-fail')
  await writeFile(
    leakyFail,
    '#!/bin/sh\necho "SECRET_TICKET_TOKEN_XYZ"\necho "INTERNAL_STDERR_SECRET" >&2\nexit 1\n',
    { mode: 0o755 },
  )
  process.env.HQ_BOT_HERMES = leakyFail
  await assert.rejects(attach('default', false), (err: unknown) => {
    assert.ok(err instanceof Error)
    assert.match(err.message, /Click Start Hermes/)
    assert.doesNotMatch(err.message, /SECRET_TICKET_TOKEN_XYZ|INTERNAL_STDERR_SECRET/)
    return true
  })
  await assert.rejects(attach('default', true), (err: unknown) => {
    assert.ok(err instanceof Error)
    assert.match(err.message, /Hermes didn’t start/)
    assert.match(err.message, /hermes doctor/)
    assert.doesNotMatch(err.message, /SECRET_TICKET_TOKEN_XYZ|INTERNAL_STDERR_SECRET/)
    return true
  })

  const badJson = join(dir, 'bad-json')
  await writeFile(badJson, '#!/bin/sh\necho "not-json SECRET_PAYLOAD"\n', { mode: 0o755 })
  process.env.HQ_BOT_HERMES = badJson
  await assert.rejects(attach('default', false), (err: unknown) => {
    assert.ok(err instanceof Error)
    assert.match(err.message, /invalid local connection/)
    assert.doesNotMatch(err.message, /SECRET_PAYLOAD/)
    return true
  })

  // 3. clientFor('default', true) passes --start on BOTH initial=true AND recover=true.
  const logFile = join(dir, 'invocations.log')
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  await new Promise<void>((r) => wss.once('listening', r))
  t.after(() => wss.close())
  const wsPort = (wss.address() as net.AddressInfo).port

  let connections = 0
  wss.on('connection', (sock) => {
    connections++
    if (connections === 1) {
      // Drop first socket immediately to force GatewayClient recovery reconnect.
      sock.close(1011, 'simulated crash')
    }
  })

  const recorder = join(dir, 'record-hermes')
  await writeFile(
    recorder,
    `#!/bin/sh
echo "$*" >> "${logFile}"
printf '{"url":"ws://127.0.0.1:${wsPort}/default","protocols":["hermes-gateway-v1"],"instance_id":"inst-1","profile_id":"default"}\\n'
`,
    { mode: 0o755 },
  )
  process.env.HQ_BOT_HERMES = recorder
  const client = clientFor('default', true)
  t.after(() => client.kill())
  client.start()
  client.drain()

  const deadline = Date.now() + 8000
  while (connections < 2 && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 100))
  }
  client.kill()
  const lines = (await readFile(logFile, 'utf8')).trim().split('\n')
  assert.ok(lines.length >= 2, `expected initial + recovery attach calls, got: ${lines.join(' | ')}`)
  assert.ok(lines[0].includes('--start'), `initial call missing --start: ${lines[0]}`)
  assert.ok(lines[1].includes('--start'), `recovery call missing --start: ${lines[1]}`)
})

test('localTicket falls back to bootstrap python when CLI is missing and preserves HQ_BOT_HERMES isolation', shellScript, async (t) => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'hq-ticket-fallback-')))
  const restoreEnv = saveEnv(['HOME', 'PATH', 'HQ_BOT_HERMES', 'HERMES_HOME'])
  t.after(async () => {
    resetHydratedMacLoginEnv()
    restoreEnv()
    await rm(dir, { recursive: true, force: true })
  })

  delete process.env.HQ_BOT_HERMES
  delete process.env.HERMES_HOME
  process.env.HOME = dir
  // Keep PATH empty of any `hermes` binary (use an empty dir so `hermes` returns ENOENT).
  const emptyBin = join(dir, 'empty-bin')
  await mkdir(emptyBin, { recursive: true })
  process.env.PATH = emptyBin

  const owner = { origin: 'http://127.0.0.1:7654', profile_id: 'default', instance_id: 'inst-42' }
  const hermesRoot = join(dir, '.hermes')
  await mkdir(join(hermesRoot, 'hermes-agent/ui-tui/scripts'), { recursive: true })
  await writeFile(join(hermesRoot, 'hermes-agent/ui-tui/scripts/gateway_bootstrap.py'), '# dummy\n')
  await mkdir(join(hermesRoot, '.venv/bin'), { recursive: true })
  const hello = JSON.stringify({
    type: 'hello',
    protocol: 1,
    endpoint: { api_origin: owner.origin, profile_id: owner.profile_id, instance_id: owner.instance_id },
  })
  await writeFile(
    join(hermesRoot, '.venv/bin/python3'),
    `#!/bin/sh
read -r req
printf '%s\\n' '${hello}' '{"id":1,"ok":true,"ticket":"bootstrap-minted-ticket"}'
`,
    { mode: 0o755 },
  )

  // Exercise fallback deterministically even on hosts that have a system-wide /opt/homebrew/bin/hermes.
  const calls: { bin: string; args: string[] }[] = []
  const mockedExec = t.mock.method(
    childProcess,
    'execFile',
    (
      bin: string,
      args: string[],
      _opts: unknown,
      cb: (err: NodeJS.ErrnoException | null, stdout: string) => void,
    ) => {
      calls.push({ bin, args })
      if (!args.includes('-I')) {
        const enoent = Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' })
        queueMicrotask(() => cb(enoent, ''))
        return { stdin: { once() {}, end() {} } }
      }
      return {
        stdin: {
          once() {},
          end(line: string) {
            const { id, purpose } = JSON.parse(line)
            assert.equal(id, 1)
            assert.equal(purpose, 'native-http')
            queueMicrotask(() =>
              cb(null, `${hello}\n${JSON.stringify({ id: 1, ok: true, ticket: 'bootstrap-minted-ticket' })}\n`),
            )
          },
        },
      }
    },
  )
  syncBuiltinESMExports()
  try {
    const ticket = await localTicket('default', owner, 'native-http')
    assert.equal(ticket, 'bootstrap-minted-ticket')
    assert.equal(calls.length, 2)
    assert.equal(calls[1].bin, join(hermesRoot, '.venv/bin/python3'))
    assert.equal(calls[1].args[0], '-I')
  } finally {
    mockedExec.mock.restore()
    syncBuiltinESMExports()
  }

  // Timeout on ticket CLI surfaces a timeout-specific error (distinct from outdated CLI).
  const slowCli = join(dir, 'slow-ticket-cli')
  await writeFile(slowCli, '#!/bin/sh\nsleep 2\n', { mode: 0o755 })
  const timeoutMock = t.mock.method(
    childProcess,
    'execFile',
    (
      _bin: string,
      _args: string[],
      _opts: unknown,
      cb: (err: (Error & { killed?: boolean; signal?: string }) | null, stdout: string) => void,
    ) => {
      const err = Object.assign(new Error('Command timed out'), { killed: true, signal: 'SIGTERM' })
      queueMicrotask(() => cb(err, ''))
      return { stdin: { once() {}, end() {} } }
    },
  )
  syncBuiltinESMExports()
  try {
    process.env.HQ_BOT_HERMES = slowCli
    await assert.rejects(localTicket('default', owner, 'native-http'), (err: unknown) => {
      assert.ok(err instanceof GatewayHttpError)
      assert.match(err.message, /took too long/)
      return true
    })
  } finally {
    timeoutMock.mock.restore()
    syncBuiltinESMExports()
  }

  // When HQ_BOT_HERMES points to a missing binary, NEVER fall back to bootstrap; surface ENOENT distinctly.
  process.env.HQ_BOT_HERMES = join(dir, 'missing-override-cli')
  await assert.rejects(localTicket('default', owner, 'native-http'), (err: unknown) => {
    assert.ok(err instanceof GatewayHttpError)
    assert.match(err.message, /Install Hermes Agent or set HQ_BOT_HERMES/)
    return true
  })
})

test('remoteAllSessions performs a single reachability admit per recovery window instead of double-admitting to deadlock', async (t) => {
  let now = 0
  const pureGate = new GatewayReachability(() => now)
  const firstNote = pureGate.admit()
  assert.equal(typeof firstNote, 'function')
  ;(firstNote as (o: number) => void)(503)
  assert.equal(pureGate.peek(), 'offline')
  now += 2000
  // peek() is pure and does not push holdUntil forward before admit() runs.
  assert.equal(pureGate.peek(), undefined)
  assert.equal(pureGate.peek(), undefined)
  assert.equal(typeof pureGate.admit(), 'function')

  // Real Hermes.remoteAllSessions recovery test after 503 offline hold.
  let calls = 0
  let failFirst = true
  const remote = async (_route: string) => {
    calls++
    if (failFirst) {
      failFirst = false
      return new Response('down', { status: 503 })
    }
    return Response.json({
      sessions: [
        {
          id: 'recovered-1',
          session_id: 'recovered-1',
          profile: 'jasper',
          profile_name: 'jasper',
          title: 'Recovered brief',
          source: 'gui',
        },
      ],
    })
  }
  const hermes = new Hermes(
    new Files(tmpdir()),
    () => {},
    () => {
      throw new Error('Should not open cold WS when remote batch recovers')
    },
    undefined,
    remote,
  )
  t.after(() => hermes.close())
  hermes.profiles.rows.set('jasper', { name: 'jasper', path: '/profiles/jasper' })

  // Prime the gate into offline backoff with a 503 on the first remote batch call.
  await assert.rejects(hermes.sessions({ profile: 'jasper' }), /Should not open cold WS/)
  assert.equal(calls, 1)
  assert.equal(reachability(remote).peek(), 'offline')

  // Simulate backoff window elapsing via wake(): the very next call MUST send the recovery probe (not self-block!).
  reachability(remote).wake()
  hermes.invalidateReadCache()
  const recovered = await hermes.sessions({ profile: 'jasper' })
  assert.equal(calls, 2)
  assert.equal(recovered.sessions[0]?.id, 'recovered-1')
  assert.equal(reachability(remote).peek(), undefined)
})

test('Hermes.roster replaces a failed/offline default client instead of rethrowing stale bootstrapError forever', async (t) => {
  let connectAttempts = 0
  let shouldFail = true
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  await new Promise<void>((r) => wss.once('listening', r))
  t.after(() => wss.close())
  const wsPort = (wss.address() as net.AddressInfo).port

  wss.on('connection', (sock) => {
    sock.on('message', (raw) => {
      const msg = JSON.parse(String(raw))
      if (msg.method === 'runtime.describe') {
        sock.send(
          JSON.stringify({
            jsonrpc: '2.0',
            id: msg.id,
            result: { capabilities: [], session_authority: true },
          }),
        )
      } else if (msg.method === 'profiles.list') {
        sock.send(
          JSON.stringify({
            jsonrpc: '2.0',
            id: msg.id,
            result: { profiles: [{ name: 'default', path: '/tmp/default' }] },
          }),
        )
      }
    })
  })

  const hermes = new Hermes(new Files(tmpdir()), () => {}, () => {
    return new GatewayClient({
      source: 'gui',
      replySurface: 'desktop',
      client: { name: 'hq-bot-test', version: '0.0.0' },
      connect: async () => {
        connectAttempts++
        if (shouldFail) throw new GatewayConfigurationError('Hermes refused the connection. Sign in again.')
        return {
          url: `ws://127.0.0.1:${wsPort}/default`,
          protocols: [],
          profile_id: 'default',
          instance_id: 'inst-fresh',
        }
      },
      requestTimeoutMs: 5000,
      startupTimeoutMs: 5000,
    })
  })
  t.after(() => hermes.close())

  // First roster({}) hits terminal bootstrapError.
  await assert.rejects(hermes.roster({}), /Sign in again/)
  assert.equal(connectAttempts, 1)

  // Once resolved, plain roster({}) (without restart/start) closes the failed client and connects cleanly.
  shouldFail = false
  const bots = await hermes.roster({})
  assert.equal(connectAttempts, 2)
  assert.deepEqual(
    bots.map((b) => b.id),
    ['default'],
  )
})

test('gateway.start_timeout does not overwrite active reconnecting state with offline unless failure is terminal', async (t) => {
  const events: DesktopEvent[] = []
  const stubs: (EventEmitter & { start(): void; drain(): void; kill(): void; request(): Promise<unknown> })[] = []
  const hermes = new Hermes(
    new Files(tmpdir()),
    (ev) => events.push(ev),
    () => {
      const stub = Object.assign(new EventEmitter(), {
        start() {},
        drain() {},
        kill() {},
        async request() {
          return {}
        },
      })
      stubs.push(stub)
      return stub as unknown as GatewayClient
    },
  )
  t.after(() => hermes.close())

  hermes.client('default')
  const connStates = () =>
    events
      .filter((e): e is Extract<DesktopEvent, { kind: 'connection' }> => e.kind === 'connection')
      .map((e) => e.state)

  // 1. Active reconnecting + ready-timer start_timeout -> remains reconnecting (no offline overwrite).
  stubs[0].emit('event', { type: 'gateway.reconnecting', payload: { attempt: 1, delay_ms: 1000 } })
  stubs[0].emit('event', { type: 'gateway.start_timeout', payload: { python: 'websocket', cwd: '', stderr_tail: '' } })
  await new Promise((r) => setImmediate(r))
  assert.deepEqual(connStates(), ['reconnecting'])

  // 2. Active reconnecting + non-terminal bootstrap retry (start_timeout followed synchronously by reconnecting) -> no offline flicker.
  stubs[0].emit('event', { type: 'gateway.start_timeout', payload: { python: 'gateway ensure', cwd: '', stderr_tail: '' } })
  stubs[0].emit('event', { type: 'gateway.reconnecting', payload: { attempt: 2, delay_ms: 2000 } })
  await new Promise((r) => setImmediate(r))
  assert.deepEqual(connStates(), ['reconnecting', 'reconnecting'])

  // 3. Active reconnecting + terminal bootstrap failure (start_timeout with NO subsequent reconnecting) -> transitions cleanly to offline.
  stubs[0].emit('event', { type: 'gateway.start_timeout', payload: { python: 'gateway ensure', cwd: '', stderr_tail: 'terminal' } })
  await new Promise((r) => setImmediate(r))
  assert.deepEqual(connStates(), ['reconnecting', 'reconnecting', 'offline'])
})

test('remote Hermes lists open compacted local chats by root while keeping tip metadata', async (t) => {
  const tip = { profile: 'jasper', id: 'segment', _lineage_root_id: 'local-project', title: 'Project notes',
    pinned: true, running: true, source: 'gui', message_count: 5 }
  const sessions = [tip, { ...tip, id: 'second', _lineage_root_id: 'ordinary' }]
  const hermes = new Hermes(new Files(tmpdir()), () => {}, () => {
    throw Error('Unexpected WebSocket fallback')
  }, undefined, async () => Response.json({ sessions }))
  t.after(() => hermes.close())
  for (const scope of ['stored', 'live'] as const) {
    const page = await hermes.sessions({ profile: 'jasper', scope })
    assert.deepEqual(page.sessions.map(r => [r.id, r.session_id, r.resolved_id]), [
      ['local-project', 'local-project', 'local-project'],
      ['ordinary', 'second', 'second'],
    ])
    assert.equal(page.sessions[0].title, tip.title)
    assert.equal(page.sessions[0].pinned, true)
  }
})
