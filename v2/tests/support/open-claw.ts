import { createServer, type RequestListener } from 'node:http'
import { once } from 'node:events'
import { WebSocketServer, type WebSocket } from 'ws'
import { expect, jasper, type Session } from './fixture'

export const sid = 'agent:main:main'
const side = 'agent:main:studio'
export const intro = 'The proofs are ready for your review.'
type Fields = Record<string, any>
export async function gateway(pair = true, readOnly = false, serve?: RequestListener) {
  const http = serve ? createServer(serve) : undefined
  const server = new WebSocketServer(http ? { server: http } : { host: '127.0.0.1', port: 0 })
  http?.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw Error('Expected loopback listener')
  const auth: Fields[] = []
  const calls: { method: string; params: Fields }[] = []
  const messages: Fields[] = [
    {
      role: 'assistant',
      timestamp: Date.now() - 60000,
      content: [
        { type: 'thinking', thinking: 'Private chain' },
        { type: 'text', text: intro },
      ],
    },
  ]
  const history = new Map<string, Fields[]>([
    [sid, messages],
    [side, [{ role: 'assistant', timestamp: Date.now(), content: 'The press arrives on Friday.' }]],
  ])
  let socket: WebSocket
  function event(event: string, payload: Fields) {
    socket.send(JSON.stringify({ type: 'event', event, payload }))
  }
  const methods: Record<string, (p: Fields) => unknown> = {
    health: () => ({ ok: true, version: '1.0' }),
    'agents.files.list': ({ agentId }) => ({ files: [{ name: 'SOUL.md', size: 10 }], agentId }),
    'agents.files.get': ({ name, agentId }) => ({
      file: { name, content: 'Fictional notes for ' + agentId },
    }),
    'agents.list': () => ({
      defaultId: 'main',
      mainKey: 'main',
      agents: [
        { id: 'main', identity: { name: 'Nova' }, model: { primary: 'sample/writer' } },
        { id: 'maple', name: 'Maple' },
      ],
    }),
    'sessions.list': () => ({
      sessions: [
        {
          agentId: 'main',
          key: sid,
          sessionId: 'one',
          updatedAt: Date.now() - 30000,
          lastMessagePreview: intro,
          modelProvider: 'sample',
          model: 'writer',
        },
        {
          agentId: 'main',
          key: side,
          sessionId: 'two',
          label: 'Studio notes',
          updatedAt: Date.now() - 60000,
        },
      ],
    }),
    'chat.history': ({ sessionKey }) => ({
      sessionKey,
      sessionId: sessionKey === sid ? 'one' : sessionKey === side ? 'two' : 'new-side-chat',
      messages: history.get(sessionKey) ?? [],
      sessionInfo: {
        key: sessionKey,
        agentId: sessionKey.split(':')[1],
        modelProvider: 'sample',
        model: 'writer',
      },
    }),
    'models.list': () => ({
      models: [
        { id: 'writer', provider: 'sample', name: 'Writer' },
        { id: 'proofreader', provider: 'sample', name: 'Proofreader' },
      ],
    }),
    'chat.send': ({ idempotencyKey, message, sessionKey }) => {
      const rows = history.get(sessionKey) ?? []
      rows.push({ role: 'user', timestamp: Date.now(), content: message })
      history.set(sessionKey, rows)
      return { runId: idempotencyKey, status: 'started' }
    },
    'approval.resolve': () => ({ applied: true }),
    'chat.abort': () => ({ aborted: true }),
    'sessions.patch': ({ key }) => ({ key, ok: true }),
    'sessions.create': ({ key }) => ({ key, sessionId: 'new-side-chat' }),
  }
  const streams = new Map<string, (ws: WebSocket, url: URL) => void>()
  server.on('connection', (ws, req) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    const stream = streams.get(url.pathname)
    if (stream) return stream(ws, url)
    socket = ws
    event('connect.challenge', { ts: Date.now(), nonce: 'hq-test-challenge' })
    ws.on('message', (raw) => {
      const { id, method, params } = JSON.parse(raw.toString())
      const reply = (payload: unknown) => ws.send(JSON.stringify({ type: 'res', id, ok: true, payload }))
      if (method === 'connect') {
        auth.push(params)
        if (params.auth?.token === 'pause-sign-in') return
        if (pair && auth.length === 1)
          return ws.send(
            JSON.stringify({
              type: 'res',
              id,
              ok: false,
              error: { code: 'NOT_PAIRED', details: { code: 'PAIRING_REQUIRED', requestId: 'pair-301' } },
            }),
          )
        return reply({
          type: 'hello-ok',
          protocol: 4,
          auth: {
            role: 'operator',
            scopes: readOnly ? ['operator.read'] : params.scopes,
            deviceToken: params.auth.password
              ? 'reenrolled-device'
              : (params.auth.deviceToken ?? 'fictional-device'),
          },
          features: { methods: Object.keys(methods) },
          policy: { tickIntervalMs: 60000 },
        })
      }
      calls.push({ method, params })
      if (!Object.hasOwn(methods, method))
        return ws.send(JSON.stringify({ type: 'res', id, ok: false, error: { code: 'UNAVAILABLE' } }))
      const result = methods[method](params)
      if (result instanceof Promise) void result.then(reply)
      else reply(result)
    })
  })
  return {
    address: 'ws://127.0.0.1:' + address.port,
    auth,
    streams,
    calls,
    methods,
    event,
    messages,
    disconnect(viewOnly = false) {
      readOnly = viewOnly
      socket.terminate()
    },
    async waitForDisconnect() {
      await expect.poll(() => server.clients.size, 'OpenClaw window releases its gateway connection').toBe(0)
    },
    close() {
      for (const ws of server.clients) ws.terminate()
      server.close()
      http?.close()
      http?.closeAllConnections()
    },
  }
}

export async function openStudio(
  { app, page, server }: Session,
  studio: Awaited<ReturnType<typeof gateway>>,
  management = false,
  expected = { title: 'Nova', message: intro },
) {
  await jasper(page)
  if (management)
    await app.evaluate(({ systemPreferences }) => {
      systemPreferences.canPromptTouchID = () => true
      systemPreferences.promptTouchID = async () => {}
    })
  await page.evaluate(
    ({ address, management }) =>
      window.hq.call('openClawAdd', {
        address,
        management,
        name: 'Print shop',
        method: 'token',
        secret: 'fictional-token',
      }),
    { address: studio.address, management },
  )
  await expect.poll(() => app.windows().length).toBe(2)
  const remote = app.windows().find((p) => p !== page)!
  remote.on('pageerror', (e) => server.errors.push(e.message))
  await expect(remote.locator('.chat-title')).toContainText(expected.title)
  await expect(remote.getByText(expected.message, { exact: true }).last()).toBeVisible()
  const win = await app.browserWindow(remote)
  try {
    await win.evaluate((w) => {
      w.setSize(520, 500)
      w.focus()
    })
  } finally {
    await win.dispose()
  }
  await remote.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  remote.setDefaultTimeout(7000)
  return remote
}
