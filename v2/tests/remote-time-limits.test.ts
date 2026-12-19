import assert from 'node:assert/strict'
import test, { mock } from 'node:test'
import { createRemoteSession, type RemoteCredentials } from '../electron/remoteAuth'
import { gatewayHttp } from '../electron/gatewayHttp'
import { gatewaySpeech } from '../electron/speech'
import { MediaStreams } from '../electron/mediaStreams'
import { RemoteFiles } from '../electron/remoteFiles'

const base = 'https://studio.example.invalid/hq'
const signedIn: RemoteCredentials = {
  base,
  accessToken: 'fixture-access',
  refreshToken: 'fixture-refresh',
  userId: '42',
  obtainedAt: Date.now() / 1000,
  expiresAt: Date.now() / 1000 + 3600,
}
const password: RemoteCredentials = {
  ...signedIn,
  accessToken: '',
  refreshToken: '',
  expiresAt: 0,
  provider: 'basic',
  cookies: { hermes_session_at: 'fixture-session' },
}
// Time runs 100 times faster, for the app's limits and the gateway's work alike.
const real = { timeout: AbortSignal.timeout, fetch: globalThis.fetch }
function studio(reply: (path: string) => { seconds: number; body: unknown }) {
  mock.method(AbortSignal, 'timeout', (ms: number) => real.timeout.call(AbortSignal, Math.ceil(ms / 100)))
  mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const { seconds, body } = reply(new URL(url).pathname.slice('/hq'.length))
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, seconds * 10)
      init.signal?.addEventListener('abort', () => {
        clearTimeout(timer)
        reject(init.signal!.reason)
      })
    })
    return Response.json(body)
  })
}
test.afterEach(() => {
  mock.restoreAll()
  mock.timers.reset()
})

test('a reply that needs longer than 20 seconds arrives within the limit set for that feature', async () => {
  studio(() => ({
    seconds: 24,
    body: { ok: true, data_url: 'data:audio/mpeg;base64,' + Buffer.from('ID3fixture').toString('base64') },
  }))
  const session = createRemoteSession(signedIn, async () => {})
  const client = {}
  const http = gatewayHttp({ client: () => client } as never, session.authenticatedFetch)
  assert.ok(await gatewaySpeech(http, { profile: 'atlas', text: 'Fictional long reply' }))
})
test('a call without its own limit still stops at 20 seconds, and each limit is reported as a delay', async () => {
  studio(() => ({ seconds: 60, body: {} }))
  const session = createRemoteSession(signedIn, async () => {})
  await assert.rejects(session.authenticatedFetch('/api/status'), /took too long/)
  await assert.rejects(
    session.authenticatedFetch('/api/status', { signal: AbortSignal.timeout(30000) }),
    /took too long/,
  )
  const stop = new AbortController()
  const pending = session.authenticatedFetch('/api/status', { signal: stop.signal })
  stop.abort()
  await assert.rejects(pending, /cancel/i)
})
test('a long request on a password sign-in does not hold up the next one for its whole limit', async () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  const finish = new Map<string, () => void>()
  mock.method(globalThis, 'fetch', (url: string) => {
    const path = new URL(url).pathname.slice('/hq'.length)
    return new Promise<Response>((resolve) => finish.set(path, () => resolve(Response.json({}))))
  })
  const settle = () => new Promise(setImmediate)
  const { signal } = new AbortController()
  const session = createRemoteSession(password, async () => {})
  const slow = session.authenticatedFetch('/api/slow', { signal })
  const next = session.authenticatedFetch('/api/next', { signal })
  await settle()
  assert.deepEqual([...finish.keys()], ['/api/slow'])
  mock.timers.tick(20000)
  await settle()
  assert.deepEqual([...finish.keys()], ['/api/slow', '/api/next'])
  for (const done of finish.values()) done()
  assert.ok((await slow).ok && (await next).ok)
})
test('playback stops waiting if the gateway never answers, but not once the file is arriving', async () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  let silent = true
  let signal: AbortSignal | undefined
  const media = new MediaStreams()
  const files = new RemoteFiles(
    async () => ({ size: 5, stamp: 'one' }),
    async (_, init) => {
      signal = init!.signal!
      if (silent) return new Promise((_, reject) => signal!.addEventListener('abort', () => reject(Error('late'))))
      return new Response('123', { status: 206, headers: { 'content-range': 'bytes 1-3/5', 'content-length': '3' } })
    },
    media,
    () => 'alice',
  )
  const ref = { profile: 'atlas', sid: 'studio', path: '/design/clip.mp4' }
  files.allow(ref)
  const preview = await files.preview(ref)
  const play = () => media.serve(new Request(preview.data!, { headers: { Range: 'bytes=1-3' } }))
  const waiting = play()
  await new Promise(setImmediate)
  mock.timers.tick(20000)
  assert.equal((await waiting).status, 502)
  silent = false
  const playing = await play()
  mock.timers.tick(60000)
  assert.equal(signal!.aborted, false)
  assert.equal(await playing.text(), '123')
  media.clear()
})
