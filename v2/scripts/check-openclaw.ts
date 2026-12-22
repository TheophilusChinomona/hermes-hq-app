/**
 * Optional smoke test against a stock OpenClaw installation. Pass the path to
 * openclaw.mjs. Start a disposable loopback gateway with one fictional agent.
 * Use --setup to enroll with the stock CLI's limited pairing code.
 * Use --management with a generated token or password to exercise management views.
 * Without --turn no message is submitted. With --turn the only model is a
 * fictional HTTP server started by this process, with no external credentials.
 */
import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { createServer as createHTTPServer } from 'node:http'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { Files } from '../electron/files'
import { OpenClawChat } from '../electron/openClawChat'
import { createOpenClawCredentials, OpenClawTransport } from '../electron/openClawTransport'
import { openClawSetup } from '../src/shared/openClaw'
import { reviewStamp } from '../src/shared/sessionReview'
import type { DesktopEvent } from '../src/shared/types'

if (!process.argv[2])
  throw Error(
    'Usage: npx tsx scripts/check-openclaw.ts /path/to/openclaw.mjs [--password] [--setup] [--turn] [--management]',
  )
const cli = await realpath(process.argv[2])
const method = process.argv.includes('--password') ? 'password' : 'token'
const setup = process.argv.includes('--setup')
const turn = process.argv.includes('--turn')
const management = process.argv.includes('--management')
if (setup && management) throw Error('The limited setup code is for chat-only checks.')
const prompt = 'When does the fictional library close?'
const answer = 'The fictional library closes at six.'
const attachment = 'The fictional library closes at six each evening. Sample calendar 304.'
const modelID = 'library'
let received = 0
const model = createHTTPServer(async (req, res) => {
  if (req.method !== 'POST' || req.url !== '/v1/chat/completions') {
    res.writeHead(404).end()
    return
  }
  let body = ''
  try {
    for await (const chunk of req) {
      body += chunk
      if (body.length > 2 * 1024 * 1024) throw Error()
    }
    const data = JSON.parse(body)
    if (
      data.model !== modelID ||
      !Array.isArray(data.messages) ||
      !data.messages.some((m: { role: string }) => m.role === 'user' && JSON.stringify(m).includes(prompt)) ||
      !body.includes(attachment) ||
      !body.includes('schedule.txt')
    )
      throw Error()
  } catch {
    res.writeHead(400).end()
    return
  }
  received++
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' })
  const chunk = (delta: object, finish_reason: string | null = null) =>
    res.write(
      'data: ' +
        JSON.stringify({
          id: 'chatcmpl-fictional',
          object: 'chat.completion.chunk',
          created: Math.floor(Date.now() / 1000),
          model: modelID,
          choices: [{ index: 0, delta, finish_reason }],
        }) +
        '\n\n',
    )
  chunk({ role: 'assistant', content: 'The fictional library ' })
  await delay(180)
  chunk({ content: 'closes at six.' })
  chunk({}, 'stop')
  res.write(
    'data: ' +
      JSON.stringify({
        id: 'chatcmpl-fictional',
        object: 'chat.completion.chunk',
        created: Math.floor(Date.now() / 1000),
        model: modelID,
        choices: [],
        usage: { prompt_tokens: 12, completion_tokens: 7, total_tokens: 19 },
      }) +
      '\n\n',
  )
  res.end('data: [DONE]\n\n')
})
const root = await realpath(await mkdtemp(join(tmpdir(), 'hq-claw-')))
const secret = randomBytes(32).toString('base64url')
const config = join(root, 'openclaw.json')
const workspace = join(root, 'workspace')
try {
  if (turn) {
    model.listen(0, '127.0.0.1')
    await once(model, 'listening')
  }
  const local = model.address()
  if (turn) assert.ok(local && typeof local === 'object')
  const fixture =
    local && typeof local === 'object'
      ? {
          mode: 'replace',
          providers: {
            hqfixture: {
              baseUrl: 'http://127.0.0.1:' + local.port + '/v1',
              apiKey: 'disposable-fixture',
              api: 'openai-completions',
              models: [
                {
                  id: modelID,
                  name: 'Fictional library',
                  reasoning: false,
                  input: ['text'],
                  contextWindow: 128000,
                  maxTokens: 1024,
                },
              ],
            },
          },
        }
      : {}
  const reserved = createServer().listen(0, '127.0.0.1')
  await once(reserved, 'listening')
  const address = reserved.address()
  assert.ok(address && typeof address === 'object')
  const { port } = address
  reserved.close()
  await once(reserved, 'close')
  const url = 'ws://127.0.0.1:' + port

  if (management) {
    await mkdir(workspace, { recursive:true })
    await writeFile(join(workspace,'MEMORY.md'), '# Library\n\nThe windflower reading room has a skylight.\n')
    const catalog = join(root, 'catalog')
    const git = (...args:string[]) => promisify(execFile)('git', args, {
      env:{HOME:root, PATH:'/usr/bin:/bin', GIT_CONFIG_NOSYSTEM:'1'},
    })
    await git('init','--quiet',catalog)
    await writeFile(join(catalog,'hours.txt'),'Tuesday\n')
    await git('-C',catalog,'add','hours.txt')
    await git('-C',catalog,'-c','user.name=Library','-c','user.email=library@example.invalid','commit','--quiet','-m','Fixture hours')
  }
  await writeFile(
    config,
    JSON.stringify({
      gateway: {
        mode: 'local',
        bind: 'loopback',
        port,
        auth: { mode: method },
        controlUi: { enabled: false },
      },
      agents: {
        defaults: {
          workspace,
          ...(turn ? { model: { primary: 'hqfixture/' + modelID, fallbacks: [] }, skipBootstrap: true } : {}),
        },
        entries: { main: { name: 'Juniper' } },
      },
      tools: { deny: ['*'] },
      memory: { search: management ? { enabled:true, provider:'none' } : { enabled: false } },
      logging: { file: join(root, 'gateway.log') },
      models: { catalogRefresh: { enabled: false }, ...fixture },
      update: { checkOnStart: false },
      plugins: management ? { enabled:true, allow:['memory-core'], entries:{ 'memory-core':{enabled:true} } } : { enabled: false },
      browser: { enabled: false },
      cron: { enabled: false },
      discovery: { mdns: { mode: 'off' } },
    }),
    { mode: 0o600 },
  )
  const env = {
    HOME: root,
    USERPROFILE: root,
    TMPDIR: root,
    TMP: root,
    TEMP: root,
    PATH: dirname(process.execPath) + ':/usr/bin:/bin',
    XDG_CONFIG_HOME: join(root, 'config'),
    XDG_CACHE_HOME: join(root, 'cache'),
    XDG_DATA_HOME: join(root, 'data'),
    XDG_STATE_HOME: join(root, 'state'),
    SHELL: '/bin/sh',
    OPENCLAW_HOME: root,
    OPENCLAW_STATE_DIR: root,
    OPENCLAW_CONFIG_PATH: config,
    OPENCLAW_WORKSPACE_DIR: workspace,
    [method === 'password' ? 'OPENCLAW_GATEWAY_PASSWORD' : 'OPENCLAW_GATEWAY_TOKEN']: secret,
    OPENCLAW_SKIP_CHANNELS: '1',
    OPENCLAW_SKIP_PROVIDERS: '1',
    OPENCLAW_SKIP_CRON: '1',
    OPENCLAW_SKIP_GMAIL_WATCHER: '1',
    OPENCLAW_SKIP_CANVAS_HOST: '1',
    OPENCLAW_SKIP_BROWSER_CONTROL_SERVER: '1',
    OPENCLAW_SKIP_STARTUP_MODEL_PREWARM: '1',
    OPENCLAW_DISABLE_BONJOUR: '1',
    OPENCLAW_NO_AUTO_UPDATE: '1',
    OPENCLAW_NO_RESPAWN: '1',
    NODE_DISABLE_COMPILE_CACHE: '1',
  }
  const credentials = async () => {
    if (!setup) return createOpenClawCredentials({ [method]: secret, management })
    const { stdout } = await promisify(execFile)(
      process.execPath,
      [cli, 'qr', '--limited', '--setup-code-only', '--url', url],
      { cwd: root, env, timeout: 60000 },
    ).catch(() => {
      throw Error('OpenClaw could not generate a limited setup code for the test gateway.')
    })
    const { address, bootstrapToken } = openClawSetup(stdout)
    assert.equal(address, new URL(url).href)
    return createOpenClawCredentials({ bootstrapToken })
  }
  const client = new OpenClawTransport(url, await credentials())
  const gateway = spawn(
    process.execPath,
    [cli, 'gateway', 'run', '--bind', 'loopback', '--port', String(port)],
    {
      cwd: root,
      stdio: ['ignore', 'pipe', 'pipe'],
      env,
    },
  )
  const exited = once(gateway, 'close')
  let startup = ''
  for (const stream of [gateway.stdout, gateway.stderr])
    stream.on('data', (chunk) => {
      startup = (startup + chunk).slice(-4000)
    })
  try {
    const deadline = Date.now() + 120000
    while (!startup.includes('[gateway] ready')) {
      if (gateway.exitCode !== null || gateway.signalCode || Date.now() > deadline)
        throw Error('Test gateway did not start. ' + startup.replaceAll(secret, '[redacted]'))
      await delay(100)
    }
    const hello = await client.connect()
    assert.ok(client.credentials.deviceToken)
    assert.equal(client.credentials[method], undefined)
    assert.equal(client.credentials.bootstrapToken, undefined)
    console.log('OpenClaw', hello.server.version, setup ? 'setup' : method, 'paired with', hello.auth.scopes)
    const profile = 'main'
    const sid = 'agent:main:hq-demo'
    const created = await client.request<{ key: string }>('sessions.create', {
      key: sid,
      agentId: profile,
      idempotencyKey: 'demo',
    })
    assert.equal(created.key, sid)
    client.close()
    const events: Extract<DesktopEvent, { kind: 'chat' }>[] = []
    let grant = client.credentials
    const files = new Files(root, true)
    const chat = new OpenClawChat(
      (hooks) =>
        new OpenClawTransport(url, grant, {
          ...hooks,
          onCredentials: (device) => {
            grant = device
          },
        }),
      (event) => {
        if (event.kind === 'chat') events.push(event)
      },
      files,
    )
    try {
      const roster = await chat.roster()
      const bot = roster.find((entry) => entry.id === profile)
      assert.ok(bot?.primary)
      assert.equal(bot.session, 'agent:main:main')
      if (chat.catalogs?.usage) {
        const { groups, refreshing } = await chat.usageLimits({ profile })
        assert.equal(typeof refreshing, 'boolean')
        assert.ok(groups.every(g => g.windows.every(w => w.left >= 0 && w.left <= 100)))
        console.log('Read scoped OpenClaw usage.status on the disposable gateway.')
      } else {
        await assert.rejects(chat.usageLimits({ profile }), /does not offer/)
      }
      for (const scope of ['stored', 'live', 'archived', 'unread', 'pinned'] as const) {
        const result = await chat.sessions({ profile, scope })
        assert.ok(Array.isArray(result.sessions))
      }
      const history = await chat.open({ profile })
      assert.equal(history.sid, bot.session)
      assert.deepEqual(history.rows, [])
      const catalog = await chat.rpc(profile, 'model.options', { session_id: history.sid })
      assert.ok(catalog && 'providers' in catalog && Array.isArray(catalog.providers))
      assert.equal((await chat.open({ profile, sid })).sid, sid)
      await chat.rename({ profile, sid, title: 'A test chat' })
      const listing = await chat.sessions({ profile })
      assert.equal(listing.sessions.find((row) => row.id === sid)?.title, 'A test chat')
      for (const action of ['pin', 'unpin', 'archive', 'restore'] as const) {
        await chat.sessionAction({ profile, sid, action })
        const scope = action === 'pin' || action === 'unpin' ? 'pinned' : 'archived'
        const result = await chat.sessions({ profile, scope })
        assert.equal(
          result.sessions.some((row) => row.id === sid),
          action === 'pin' || action === 'archive',
          action,
        )
        await chat.sessions({ profile })
      }
      console.log(
        'HQ device reconnect, Bots, filters, history, model picker, rename, pin and archive passed.',
      )
      if (management) {
        const { checkManagement } = await import('./check-openclaw-tools')
        await checkManagement(chat, profile, sid)
        const { checkManagedChanges } = await import('./check-openclaw-changes')
        await checkManagedChanges(chat, profile, root)
      }
      if (turn) {
        assert.ok(catalog.providers.some((p) => p.slug === 'hqfixture' && p.models?.includes(modelID)))
        const existing = await chat.open({ profile, sid })
        await chat.modelChange({
          profile,
          sid,
          action: 'model',
          revision: existing.revision!,
          generation: existing.generation,
          provider: 'hqfixture',
          model: modelID,
        })
        const selected = await chat.open({ profile, sid })
        assert.equal(selected.model, modelID)
        assert.equal(selected.provider, 'hqfixture')
        await chat.modelChange({
          profile,
          sid,
          action: 'reset',
          revision: selected.revision!,
          generation: selected.generation,
        })
        console.log('HQ selected a model for an existing chat and restored the Bot default.')
        const path = join(root, 'schedule.txt')
        await writeFile(path, attachment)
        const result = await chat.send({
          profile,
          fresh: true,
          id: 'turn-demo',
          text: prompt,
          files: [await files.pick(path)],
        })
        assert.ok(['started', 'terminal'].includes(result.status))
        const messages = () =>
          events.filter((e) => e.profile === profile && e.sid === result.sid && e.run === result.run)
        const final = () => messages().find((e) => e.type === 'message.complete' || e.type === 'error')
        const deadline = Date.now() + 60000
        while (!final() && Date.now() < deadline) await delay(100)
        assert.equal(final()?.type, 'message.complete')
        assert.equal(final()?.payload.text, answer)
        assert.equal(messages()[0]?.type, 'message.start')
        assert.ok(messages().some((event) => event.type === 'message.delta'))
        assert.equal(received, 1)
        await chat.roster({ restart: true })
        const saved = await chat.open({ profile, sid: result.sid })
        assert.equal(saved.running, false)
        const document = saved.rows.find((row) => row.role === 'user')?.files?.[0]
        assert.equal(document?.name, 'schedule.txt')
        assert.equal(document.bytes, Buffer.byteLength(attachment))
        assert.equal(document.path, undefined)
        assert.deepEqual(
          saved.rows.filter((row) => row.role === 'user').map((row) => row.text),
          [prompt],
        )
        assert.deepEqual(
          saved.rows.filter((row) => row.role === 'assistant').map((row) => row.text),
          [answer],
        )
        console.log(
          'HQ sent a fictional document, streamed one reply and read back both messages and the attachment name after reconnecting.',
        )
        if (management) {
          const {checkUsage} = await import('./check-openclaw-tools')
          await checkUsage(chat,profile,result.sid,answer)
        }
        const find = async () =>
          (await chat.sessions({ profile, scope: 'unread' })).sessions.find((row) => row.id === result.sid)
        await chat.sessions({ profile })
        await chat.sessionAction({ profile, sid: result.sid, action: 'unread' })
        const unread = await find()
        assert.ok(unread)
        await chat.sessionAction({ profile, sid: result.sid, action: 'read', listed: reviewStamp(unread) })
        assert.equal(await find(), undefined)
        console.log('HQ marked the chat unread and acknowledged the same unread mark.')
      }
    } finally {
      chat.close()
    }
  } finally {
    client.close()
    gateway.kill('SIGTERM')
    const force = setTimeout(() => gateway.kill('SIGKILL'), 10000)
    try {
      await exited
    } finally {
      clearTimeout(force)
    }
  }
} finally {
  if (model.listening) {
    model.close()
    model.closeAllConnections()
  }
  await rm(root, { recursive: true, force: true })
}
