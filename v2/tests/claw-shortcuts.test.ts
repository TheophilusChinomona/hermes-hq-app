import { test } from 'node:test'
import assert from 'node:assert/strict'
import { workbench } from './support/claw-tools'
import { browserFrame, browserLink } from '../electron/claw/browserImages'
import { nodeCommand } from '../electron/claw/pairing'
import { canOpenAgent } from '../src/shared/availability'
import { completions, type ClawPanel } from '../src/shared/clawTools'
import type { LivePacket, ShellTab } from '../src/shared/clawLive'
import type { Data } from '../electron/claw/fields'

const ok = () => ({ ok: true })
const rowsOf = (panel: ClawPanel, title: string) => panel.groups.find((g) => g.title === title)?.rows ?? []

function shells() {
  const make = (sessionId: string, more: Data = {}): Data => ({
    sessionId,
    title: sessionId,
    shell: 'zsh',
    owner: 'operator',
    attached: false,
    ...more,
  })
  let sessions = [make('press'), make('ink', { attached: true }), make('bot', { owner: 'agent:main' })]
  const packets: LivePacket[] = []
  let failList = false
  const a = workbench(
    {
      'terminal.list': () => {
        if (failList) throw Error('Offline')
        return { sessions }
      },
      'terminal.open': () => {
        const opened = make('fresh')
        sessions = [...sessions, opened]
        return opened
      },
      'terminal.attach': ({ sessionId }) => ({
        sessionId,
        buffer: 'From ' + sessionId,
        seq: 5 + String(sessionId).length,
      }),
      'terminal.input': ok,
      'terminal.resize': ok,
      'terminal.close': ({ sessionId }) => {
        sessions = sessions.filter((s) => s.sessionId !== sessionId)
        return { ok: true }
      },
    },
    { live: (packet) => void packets.push(structuredClone(packet)) },
  )
  const tabs = () => {
    const last = packets.map((p) => p.data).findLast((d) => d.kind === 'shells')
    return last?.kind === 'shells' ? last : undefined
  }
  const brief = (t: ShellTab) => [t.id, t.open, t.live, t.agent]
  return {
    a,
    packets,
    tabs,
    brief,
    fail: (on: boolean) => {
      failList = on
    },
    edit: (change: (all: Data[]) => Data[]) => {
      sessions = change(sessions)
    },
    begin: async () => a.apply(await a.visit(await a.open('liveWorkspace'), 'Terminal'), 'Attach'),
  }
}
const settle = () => new Promise<void>((done) => setImmediate(done))

test('A terminal page keeps several shells connected and routes input to the one named', async () => {
  const { a, packets, tabs, brief, begin } = shells()
  const page = await begin()
  assert.equal(page.live?.kind === 'terminal' && page.live.shell, 'press')
  await a.stream(page, { action: 'start' }, 'press')
  await a.stream(page, { action: 'tabs' })
  assert.deepEqual(tabs()!.tabs.map(brief), [
    ['press', true, true, false],
    ['ink', false, true, false],
    ['bot', false, true, true],
  ])
  const before = a.state.approvals
  await a.stream(page, { action: 'takeShell', value: 'ink' })
  assert.equal(a.state.approvals, before + 1)
  assert.equal(tabs()!.front, 'ink')
  await a.stream(page, { action: 'start' }, 'ink')
  // Going back to one that is still ours asks nothing and reconnects nothing.
  await a.stream(page, { action: 'takeShell', value: 'press' })
  assert.equal(a.state.approvals, before + 1)
  await a.stream(page, { action: 'keys', value: 'a' }, 'press')
  await a.stream(page, { action: 'keys', value: 'b' }, 'ink')
  assert.deepEqual(a.sent('terminal.input'), [
    { sessionId: 'press', data: 'a' },
    { sessionId: 'ink', data: 'b' },
  ])
  assert.deepEqual(
    a.sent('terminal.attach').map((d) => d.sessionId),
    ['press', 'ink'],
  )
  a.event('terminal.data', { sessionId: 'press', data: '!', seq: 11 })
  const output = packets.filter((p) => p.data.kind === 'output').at(-1)!
  assert.equal(output.shell, 'press')
  await assert.rejects(a.stream(page, { action: 'keys', value: 'x' }, 'bot'), /not open here/)
  await assert.rejects(
    a.service.stream({ profile: 'main', page: page.id, input: { action: 'start' }, shell: 4 as never }),
    /changed/,
  )
  await a.service.run({ profile: 'main', action: 'back', page: page.id })
  assert.equal(a.listeners.size, 0)
  assert.equal(a.sent('terminal.close').length, 0)
})

test('A shell another operator takes asks again, and one that changed or was declined is left alone', async () => {
  const { a, tabs, begin, edit } = shells()
  const page = await begin()
  await a.stream(page, { action: 'start' }, 'press')
  await a.stream(page, { action: 'tabs' })
  a.event('terminal.exit', { sessionId: 'press', reason: 'detached' })
  await settle()
  const first = tabs()!.tabs[0]
  assert.deepEqual([first.open, first.live, first.run], [false, true, 0])
  a.state.approve = false
  await assert.rejects(a.stream(page, { action: 'takeShell', value: 'press' }), /cancelled/)
  a.state.approve = true
  await a.stream(page, { action: 'takeShell', value: 'press' })
  assert.deepEqual([tabs()!.tabs[0].open, tabs()!.tabs[0].run], [true, 1])
  edit((all) => all.map((s) => (s.sessionId === 'ink' ? { ...s, owner: 'agent:maple' } : s)))
  await assert.rejects(a.stream(page, { action: 'takeShell', value: 'ink' }), /ownership changed/)
  await assert.rejects(a.stream(page, { action: 'takeShell', value: 'missing' }), /no longer listed/)
  assert.equal(a.sent('terminal.attach').length, 1)
  a.service.clear()
})

test('Closing a tab ends a live shell after approval and only hides one that ended', async () => {
  const { a, tabs, begin, edit, fail } = shells()
  const page = await begin()
  await a.stream(page, { action: 'start' }, 'press')
  await a.stream(page, { action: 'newShell' })
  assert.equal(tabs()!.front, 'fresh')
  await assert.rejects(a.stream(page, { action: 'hideShell', value: 'press' }), /still running/)
  // Our own connection changed the shell’s listing since it was read.
  edit((all) => all.map((s) => (s.sessionId === 'press' ? { ...s, attached: true } : s)))
  const approvals = a.state.approvals
  await a.stream(page, { action: 'endShell', value: 'press' })
  assert.equal(a.state.approvals, approvals + 1)
  assert.deepEqual(a.sent('terminal.close'), [{ sessionId: 'press' }])
  assert.ok(!tabs()!.tabs.some((t) => t.id === 'press'))
  edit((all) => all.filter((s) => s.sessionId !== 'fresh'))
  a.event('terminal.exit', { sessionId: 'fresh', exitCode: 0 })
  await settle()
  const ended = tabs()!.tabs.find((t) => t.id === 'fresh')!
  assert.deepEqual([ended.open, ended.live], [true, false])
  fail(true)
  await a.stream(page, { action: 'hideShell', value: 'fresh' })
  assert.match(tabs()!.error!, /list the other terminals/)
  assert.ok(!tabs()!.tabs.some((t) => t.id === 'fresh'))
  assert.equal(a.sent('terminal.close').length, 1)
  a.service.clear()
})

test('Too much output during a replay offers Reconnect, and a failed list leaves the shell closable', async () => {
  const { a, packets, tabs, begin, fail, brief } = shells()
  const page = await begin()
  let release = () => {}
  const attach = a.methods['terminal.attach']
  a.methods['terminal.attach'] = async (params) => {
    await new Promise<void>((done) => (release = done))
    return attach(params)
  }
  const first = a.stream(page, { action: 'start' }, 'press')
  await settle()
  for (let i = 0; i < 2100; i++) a.event('terminal.data', { sessionId: 'press', data: 'x' })
  const status = () => packets.map((p) => p.data).findLast((d) => d.kind === 'status')
  assert.deepEqual(status()?.kind === 'status' && status()?.phase, 'stopped')
  release()
  await first
  assert.equal(
    packets.some((p) => p.data.kind === 'output'),
    false,
  )
  a.methods['terminal.attach'] = attach
  await a.stream(page, { action: 'retry' }, 'press')
  assert.equal(packets.filter((p) => p.data.kind === 'output').length, 1)
  fail(true)
  await a.stream(page, { action: 'tabs' })
  assert.deepEqual(tabs()!.tabs.map(brief), [['press', true, true, false]])
  await assert.rejects(a.stream(page, { action: 'endShell', value: 'press' }), /Offline/)
  fail(false)
  await a.stream(page, { action: 'endShell', value: 'press' })
  assert.equal(a.sent('terminal.close').length, 1)
  // The closing screen still reports its last output and size.
  await a.stream(page, { action: 'ack', bytes: 4 }, 'press')
  await a.stream(page, { action: 'resize', size: { cols: 80, rows: 24 } }, 'press')
  a.service.clear()
})

test('Copy and Open use the whole page address without showing it to the window', async () => {
  const packets: LivePacket[] = []
  const copied: string[] = [],
    opened: string[] = []
  const tab = { targetId: 'A', url: 'http://paper.example/proof?sheet=2#top' }
  const image = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64',
  )
  const a = workbench(
    {
      'browser.request': (q) =>
        q.path === '/'
          ? { running: true }
          : q.path === '/tabs'
            ? { tabs: [tab] }
            : q.path === '/screenshot'
              ? { data: image.toString('base64') }
              : { ok: true },
    },
    {
      gateway: () => 'wss://sample.example/',
      live: (packet) => void packets.push(packet),
      copy: async (value) => void copied.push(value),
      browse: async (url) => void opened.push(url),
    },
  )
  const watch = async () => a.apply(await a.visit(await a.open('liveWorkspace'), 'Browser'), 'Watch tab')
  const view = await watch()
  await a.stream(view, { action: 'start' })
  await a.stream(view, { action: 'copyAddress' })
  await a.stream(view, { action: 'openAddress' })
  assert.deepEqual([copied, opened], [[tab.url], [tab.url]])
  assert.doesNotMatch(JSON.stringify([view, packets]), /sheet=2|#top/)
  tab.url = 'file:///Users/me/private'
  const local = await watch()
  await assert.rejects(a.stream(local, { action: 'openAddress' }), /no web address/)
  assert.equal(browserLink('javascript:alert(1)'), '')
  assert.equal(browserLink('https://user:pass@example.com'), '')
  assert.equal(browserLink('about:blank'), '')
  const meta = Buffer.from(JSON.stringify({ url: 'https://example.org/a?b=1' }))
  const frame = Buffer.concat([Buffer.alloc(4), meta, image])
  frame.writeUInt32BE(meta.length)
  assert.equal(browserFrame(frame)!.link, 'https://example.org/a?b=1')
  a.service.clear()
})

test('The onboarding wizard starts the gateway’s setup flow, and only with management access', async () => {
  const a = workbench({
    'wizard.start': () => ({
      sessionId: 'one',
      step: { id: 'welcome', type: 'confirm', title: 'Welcome', message: 'Start?' },
    }),
    'wizard.next': () => ({ done: true, status: 'done' }),
    'wizard.cancel': ok,
    'models.list': () => ({ models: [] }),
  })
  const step = await a.apply(await a.open('providers'), 'Run full CLI onboarding wizard…')
  assert.deepEqual(a.sent('wizard.start'), [{ flow: 'setup' }])
  assert.equal(step.title, 'Welcome')
  assert.match((await a.apply(step, 'Continue setup', { answer: 'yes' })).notice!, /Setup complete/)
  a.state.admin = false
  assert.ok(!a.actions(await a.open('providers')).some((c) => /onboarding/.test(c.label)))
})

test('Test in chat opens a new chat with the previewed model and sends nothing', async () => {
  const started: unknown[] = []
  const a = workbench(
    { 'webSearch.status': () => ({ providers: [], route: { kind: 'managed', testable: true } }) },
    { newChat: (profile, model) => void started.push([profile, model]) },
  )
  const panel = await a.open('search')
  await a.apply(panel, 'Test in chat')
  const preview = await a.visit(await a.open('search'), 'Preview another model', {
    model: 'sample/writer/large',
  })
  await a.apply(preview, 'Test in chat')
  assert.deepEqual(started, [
    ['main', undefined],
    ['main', { provider: 'sample', id: 'writer/large' }],
  ])
  assert.ok(a.calls.every((c) => c.method === 'webSearch.status'))
})

test('Configuration lists problems and applies the file on disk only when it is the one reviewed', async () => {
  let state: Data = {
    hash: 'h1',
    path: '/Users/me/.openclaw/openclaw.json',
    configRevisionHash: 'aaaabbbbccccdddd',
    appliedConfigHash: '1111222233334444',
    writeError: 'Disk is full',
    raw: '{ "a": "__OPENCLAW_REDACTED__" }',
    sourceConfig: { a: true },
    warnings: [{ path: 'tools.web', message: 'Slow provider' }, 'Plain warning'],
    issues: [{ path: 'agents.mode', message: 'Unknown mode', allowedValues: ['fast', 'careful'] }],
    legacyIssues: [{ path: 'agent.model', message: 'Moved to agents.defaults' }, { nothing: true }],
  }
  const a = workbench({ 'config.get': () => state, 'config.apply': ok, 'config.patch': ok })
  const panel = await a.open('configuration')
  assert.deepEqual(
    rowsOf(panel, 'Needs attention').map((r) => [r.title, r.detail]),
    [['Disk is full', 'Config write error']],
  )
  assert.deepEqual(
    rowsOf(panel, 'Validation issues').map((r) => [r.title, r.detail]),
    [['Unknown mode', 'agents.mode · Allowed: fast, careful']],
  )
  assert.deepEqual(
    rowsOf(panel, 'Warnings & legacy').map((r) => [r.title, r.detail]),
    [
      ['Slow provider', 'tools.web'],
      ['Plain warning', ''],
      ['agent.model · Moved to agents.defaults', 'Outdated setting'],
    ],
  )
  assert.deepEqual(
    rowsOf(panel, 'Configuration')
      .slice(1, 4)
      .map((r) => [r.title, r.detail]),
    [
      ['File', '/Users/me/.openclaw/openclaw.json'],
      ['On disk', 'aaaa…dddd'],
      ['Running', '1111…4444'],
    ],
  )
  const review = await a.review(panel, 'Apply changes')
  assert.ok(review.sensitive)
  state = { ...state, hash: 'h2' }
  await assert.rejects(a.confirm(panel, review.token), /Configuration changed/)
  assert.equal(a.sent('config.apply').length, 0)
  await a.apply(await a.open('configuration'), 'Apply changes')
  assert.deepEqual(a.sent('config.apply'), [{ raw: '{ "a": "__OPENCLAW_REDACTED__" }', baseHash: 'h2' }])
  const pending = await a.open('configuration')
  a.methods['config.apply'] = () => {
    a.state.epoch = 'restarted'
    throw Error('Connection lost.')
  }
  await assert.rejects(a.apply(pending, 'Apply changes'), /refresh to verify whether changes were applied/)
  // Saved, though the gateway could not load it.
  a.methods['config.apply'] = () => {
    throw Object.assign(Error('Reload failed.'), { persistedConfig: true })
  }
  assert.match(
    (await a.apply(await a.open('configuration'), 'Apply changes')).notice!,
    /^Saved to disk, but live reload did not finish/,
  )
  // The gateway restarts, comes back after a moment and reports what it runs. The change is sent once.
  const sent = a.sent('config.apply').length
  const again = await a.open('configuration')
  a.methods['config.apply'] = () => {
    a.state.epoch = 'back again'
    a.methods['config.get'] = () => {
      state = { ...state, hash: 'h4', appliedConfigHash: String(state.configRevisionHash) }
      a.methods['config.get'] = () => state
      throw Error('Still starting.')
    }
    throw Error('Connection lost.')
  }
  const applied = await a.apply(again, 'Apply changes')
  assert.equal(applied.notice, 'Configuration applied (gateway restarted).')
  assert.ok(!a.actions(applied).some((c) => c.label === 'Apply changes'))
  assert.equal(a.sent('config.apply').length, sent + 1)
  state = {
    hash: 'h3',
    valid: false,
    sourceConfig: {},
    configRevisionHash: 'same',
    appliedConfigHash: 'same',
  }
  const invalid = await a.open('configuration')
  assert.match(rowsOf(invalid, 'Configuration status')[0].title, /configuration is invalid/)
  assert.ok(!a.actions(invalid).some((c) => c.label === 'Apply changes'))
})

test('MCP commands are ready to copy, with a sign-in command for each OAuth server', async () => {
  const a = workbench({
    'config.get': () => ({
      hash: 'a',
      sourceConfig: {
        mcp: {
          servers: {
            press: { url: 'https://mcp.example.com', auth: 'oauth' },
            local: { command: 'printer' },
          },
        },
      },
    }),
    'config.patch': ok,
  })
  const panel = await a.open('mcp')
  assert.deepEqual(
    rowsOf(panel, 'MCP operator commands').map((r) => r.copy?.text),
    [
      'openclaw mcp status --verbose',
      'openclaw mcp doctor --probe',
      'openclaw mcp login <name>',
      'openclaw mcp reload',
    ],
  )
  assert.deepEqual(
    rowsOf(panel, 'Configured servers').map((r) => r.copy),
    [{ label: 'Copy login command', text: 'openclaw mcp login press' }, undefined],
  )
})

test('A node invitation offers its command privately and counts down until it expires', async () => {
  assert.equal(
    nodeCommand('node', 'abc', 'https://hq.example/j/abc'),
    'openclaw node run --pair "https://hq.example/j/abc"',
  )
  assert.equal(nodeCommand('voice-node', 'abc', ''), 'openclaw node run --pair "abc"')
  assert.equal(nodeCommand('limited', 'abc', ''), undefined)
  for (const code of ['a"; rm', 'a$(x)', 'a`x`', 'a\\', 'a b', 'a\nb'])
    assert.equal(nodeCommand('node', code, ''), undefined)
  const commands: (string | undefined)[] = []
  let expiresAtMs = Date.now() + 60_000
  const a = workbench(
    {
      'device.pair.setupCode': () => ({ setupId: 's', setupCode: 'private-code', expiresAtMs }),
      'device.pair.setupStatus': () => ({}),
    },
    { reveal: async (_title, _code, _qr, command) => void commands.push(command) },
  )
  const next = await a.apply(await a.open('pairing'), 'Pair a new device', { access: 'node' })
  assert.deepEqual(commands, ['openclaw node run --pair "private-code"'])
  assert.doesNotMatch(JSON.stringify(next), /private-code/)
  assert.equal(next.groups[0].rows[0].until, expiresAtMs)
  assert.ok(next.refreshAfter)
  expiresAtMs = Date.now() - 1
  const late = await a.apply(await a.open('pairing'), 'Pair a new device', { access: 'limited' })
  assert.equal(commands[1], undefined)
  assert.equal(late.groups[0].rows[0].title, 'Expired')
  assert.equal(late.refreshAfter, undefined)
})

test('Method suggestions fit what is typed', () => {
  const all = Array.from({ length: 30 }, (_, i) => 'press.' + i).concat('config.get', 'config.set')
  assert.equal(completions(all, '').length, 20)
  assert.deepEqual(completions(all, 'CONFIG'), ['config.get', 'config.set'])
  assert.deepEqual(completions(all, 'config.get'), [])
  assert.equal(completions(all, 'press').length, 12)
  assert.deepEqual(completions(undefined, 'a'), [])
})

test('A bot’s own page links only to the OpenClaw pages this gateway has', () => {
  const host = { engine: 'openclaw', clawCatalogs: { skills: false, tools: [] } } as unknown as Parameters<
    typeof canOpenAgent
  >[0]
  assert.equal(canOpenAgent(host, 'system', 'skillManager') ?? false, false)
  assert.equal(canOpenAgent(host, 'system', 'wiki'), false)
  assert.equal(canOpenAgent(host, 'system', 'dreaming'), true)
})
