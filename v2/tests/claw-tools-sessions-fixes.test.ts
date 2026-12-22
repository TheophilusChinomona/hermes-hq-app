import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { X509Certificate } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { custodianApprovals } from '../electron/claw/approvals'
import { decisionInfo } from '../electron/claw/decision'
import { Page, type ClawWire } from '../electron/claw/page'
import { checkSessionReply } from '../electron/claw/sessionCatalog'
import { sessionEdits } from '../electron/claw/sessionEdits'
import { quoteUpload } from '../electron/claw/terminal'
import { widgetView, type WidgetView } from '../electron/claw/widget'
import { workbench } from './support/claw-tools'
import type { Data } from '../electron/claw/fields'
import type { LiveData } from '../src/shared/clawLive'

const key = 'agent:otto:notes'
const session = { key, agentId: 'otto', label: 'Notes', sessionId: 'notes-1', lifecycleRevision: 'r7' }

test('H-14 & M-25: decisionInfo surfaces all context layers, takes earliest expiry and validates nested kinds', () => {
  const futureFar = Date.now() + 300_000
  const futureNear = Date.now() + 60_000
  const info = decisionInfo(
    {
      id: 'req-1',
      kind: 'exec',
      sessionKey: key,
      commandText: 'echo item',
      cwd: '/Users/me/item',
      host: 'item.example.com',
      nodeId: 'node-item',
      scope: { kind: 'item-scope' },
      expiresAtMs: futureFar,
      commandAnalysis: { warningLines: ['warn-item'] },
      request: {
        id: 'req-1',
        command: 'echo request',
        cwd: '/Users/me/request',
        host: 'request.example.com',
        nodeId: 'node-request',
        scope: { kind: 'request-scope' },
        expiresAt: new Date(futureNear).toISOString(),
        commandAnalysis: { warningLines: [] },
        presentation: {
          commandText: '',
          commandPreview: 'echo req-shown',
          cwd: '/Users/me/req-shown',
          host: 'req-shown.example.com',
          nodeId: 'node-req-shown',
          scope: { kind: 'participant-session-grant' },
          commandAnalysis: { warningLines: ['warn-req-shown'] },
          allowedDecisions: ['allow-once', 'deny'],
        },
      },
      presentation: {
        commandText: '',
        cwd: '/Users/me/shown',
        host: 'shown.example.com',
        nodeId: 'node-shown',
        scope: { kind: 'shown-scope' },
        commandAnalysis: { warningLines: ['warn-shown'] },
        allowedDecisions: ['allow-once', 'deny'],
      },
    },
    'exec',
  )
  assert.equal(info.invalid, false)
  assert.equal(info.command, 'echo request')
  for (const snippet of [
    'echo item',
    'echo request',
    'echo req-shown',
    '/Users/me/item',
    '/Users/me/request',
    '/Users/me/req-shown',
    '/Users/me/shown',
    'item.example.com',
    'request.example.com',
    'req-shown.example.com',
    'shown.example.com',
    'node-item',
    'node-request',
    'node-req-shown',
    'node-shown',
    'warn-item',
    'warn-req-shown',
    'warn-shown',
    'item-scope',
    'request-scope',
    'shown-scope',
    'participant-session-grant',
  ])
    assert.ok(info.detail.includes(snippet), 'Missing in detail: ' + snippet)
  assert.equal(info.expiresAt, Date.parse(new Date(futureNear).toISOString()))
  assert.equal(info.expired, false)
  assert.deepEqual(info.choices, ['deny'])

  // Empty allowedDecisions intersection produces no choices.
  const emptyAllowed = decisionInfo(
    {
      id: 'req-empty',
      request: { id: 'req-empty', allowedDecisions: [] },
      presentation: { allowedDecisions: ['allow-once', 'deny'] },
    },
    'exec',
  )
  assert.deepEqual(emptyAllowed.choices, [])

  // Earliest expiry across shown/request layers triggers expiry even when item.expiresAtMs is later.
  const expiredShown = decisionInfo(
    {
      id: 'req-exp',
      expiresAtMs: futureFar,
      presentation: { expiresAtMs: Date.now() - 1000 },
    },
    'exec',
  )
  assert.equal(expiredShown.expired, true)

  // Present zero/invalid expiry fails closed.
  const zeroExpiry = decisionInfo(
    { id: 'req-zero', expiresAtMs: futureFar, request: { expiresAt: '' } },
    'exec',
  )
  assert.equal(zeroExpiry.expiresAt, 0)
  assert.equal(zeroExpiry.expired, true)

  // Nested request.kind and presentation.kind mismatches mark invalid.
  assert.equal(
    decisionInfo({ id: 'req-k1', kind: 'exec', request: { kind: 'plugin' } }, 'exec').invalid,
    true,
  )
  assert.equal(
    decisionInfo(
      { id: 'req-k2', kind: 'exec', request: { presentation: { kind: 'system-agent' } } },
      'exec',
    ).invalid,
    true,
  )
})

test(
  'H-15: ClawWindows TLS pin check strips IPv6 brackets and lowercases hostnames',
  { skip: process.platform !== 'darwin' },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'hq-win-tls-'))
    const keyFile = join(dir, 'key.pem')
    const certFile = join(dir, 'cert.pem')
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    execFileSync(
      '/usr/bin/openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-keyout',
        keyFile,
        '-out',
        certFile,
        '-days',
        '1',
        '-subj',
        '/CN=gateway.example.com',
      ],
      { stdio: 'ignore' },
    )
    const pem = readFileSync(certFile)
    const cert = new X509Certificate(pem)
    const pin = cert.fingerprint256
    let verifyProc:
      | ((req: { hostname: string; certificate: { data: string } }, reply: (code: number) => void) => void)
      | undefined
    const fakeSite = {
      setCertificateVerifyProc(fn: typeof verifyProc) {
        verifyProc = fn
      },
      setPermissionCheckHandler() {},
      setPermissionRequestHandler() {},
      setDevicePermissionHandler() {},
      setDisplayMediaRequestHandler() {},
      on() {},
      webRequest: { onBeforeRequest() {} },
      protocol: { handle() {}, unhandle() {} },
      async fetch() {
        return new Response('ok', { status: 200 })
      },
      async clearData() {},
      async closeAllConnections() {},
    }
    const stubKey = '__hqWinTlsStub'
    const g = globalThis as Record<string, unknown>
    g[stubKey] = {
      BrowserWindow: class {
        isDestroyed() {
          return true
        }
        destroy() {}
      },
      dialog: {},
      session: { fromPartition: () => fakeSite },
    }
    t.after(() => {
      delete g[stubKey]
    })
    const hooks = registerHooks({
      resolve(specifier, context, nextResolve) {
        if (specifier === 'electron') return { url: 'hq-test://electron', shortCircuit: true }
        return nextResolve(specifier, context)
      },
      load(url, context, nextLoad) {
        if (url === 'hq-test://electron') {
          return {
            format: 'module',
            shortCircuit: true,
            source: `const s = globalThis.${stubKey}; export const BrowserWindow = s.BrowserWindow; export const dialog = s.dialog; export const session = s.session;`,
          }
        }
        return nextLoad(url, context)
      },
    })
    let ClawWindows: typeof import('../electron/claw/windows').ClawWindows
    try {
      ;({ ClawWindows } = await import('../electron/claw/windows'))
    } finally {
      hooks.deregister()
    }
    const check = (hostname: string, certPem = pem.toString('utf8')) => {
      let code = 999
      assert.ok(verifyProc, 'verifyProc should be installed')
      verifyProc!({ hostname, certificate: { data: certPem } }, (result) => {
        code = result
      })
      return code
    }
    const ipv6 = new ClawWindows(() => ({
      base: 'wss://[::1]:18789',
      device: { privateKey: 'mock-private-key', tlsFingerprint: pin },
    }))
    await ipv6.download('/proof.txt', new AbortController().signal)
    assert.equal(check('::1'), 0)
    assert.equal(check('[::1]'), 0)
    assert.equal(check('127.0.0.1'), -2)

    const dns = new ClawWindows(() => ({
      base: 'wss://Gateway.Example.COM:18789',
      device: { privateKey: 'mock-private-key', tlsFingerprint: pin },
    }))
    await dns.download('/proof.txt', new AbortController().signal)
    assert.equal(check('gateway.example.com'), 0)
    assert.equal(check('GATEWAY.EXAMPLE.COM'), 0)
    assert.equal(check('other.example.com'), -2)
  },
)

test('H-17 & M-26: sessionGit prefers pending shared PR over final personal result and validates confirmation account', async () => {
  const options: Data = {
    personal: { generation: 'g1', state: 'connected', account: { accountId: 42, login: 'herald' } },
    shared: { accountId: 17, login: 'otto', source: 'gh' },
    repository: { fullName: 'example/studio' },
    pendingPersonal: { result: { status: 'failed', requestId: 'p-old', message: 'Old error' } },
    latestShared: { result: { status: 'publishing', requestId: 's-live', message: 'Working' } },
  }
  const a = workbench({
    'sessions.list': () => ({ sessions: [{ ...session, agentId: 'main', key: 'agent:main:notes' }] }),
    'sessions.github.options': () => options,
    'sessions.github.status': ({ requestId }) => ({
      result: { status: 'needs_confirmation', requestId },
      confirmation: confirmationState,
    }),
    'sessions.github.publish': () => ({ status: 'needs_confirmation', requestId: 'p-new' }),
    'sessions.github.confirm': () => ({ result: { status: 'published', requestId: 's-confirm' } }),
  })
  const confirmationState: Data = {
    generation: '',
    account: {},
    requestDigest: 'digest-1',
    repository: 'example/studio',
    branch: 'feat',
    baseBranch: 'main',
  }
  const openDetail = async () =>
    (await a.service.run({ action: 'page', section: 'sessionWorkspace', profile: 'main', sessionKey: 'agent:main:notes' }))
      .panel!
  const blocked = await a.visit(await openDetail(), 'GitHub pull request')
  assert.match(JSON.stringify(blocked), /Publication pending/)
  assert.ok(!a.actions(blocked).some((c) => c.label === 'Publish pull request'))

  // Guard also blocks publish when pending shared request appears between render and confirm.
  options.latestShared = {}
  const ready = await a.visit(await openDetail(), 'GitHub pull request')
  options.latestShared = { result: { status: 'requested', requestId: 's-race' } }
  await assert.rejects(a.apply(ready, 'Publish pull request'), /in progress/)
  assert.equal(a.sent('sessions.github.publish').length, 0)

  // M-26: incomplete confirmation account or empty generation disables Confirm publication.
  options.pendingPersonal = {}
  options.latestShared = { result: { status: 'needs_confirmation', requestId: 's-confirm' } }
  for (const bad of [
    { generation: '', account: { accountId: 42, login: 'herald' } },
    { generation: 'g1', account: {} },
    { generation: 'g1', account: { accountId: 42.5, login: 'herald' } },
    { generation: 'g1', account: { accountId: 42, login: '   ' } },
  ]) {
    Object.assign(confirmationState, bad)
    const statusPage = await a.visit(await a.visit(await openDetail(), 'GitHub pull request'), 'Check status')
    assert.ok(!a.actions(statusPage).some((c) => c.label === 'Confirm publication'))
  }
  Object.assign(confirmationState, { generation: 'g1', account: { accountId: 42, login: 'herald' } })
  const validStatus = await a.visit(await a.visit(await openDetail(), 'GitHub pull request'), 'Check status')
  assert.ok(a.actions(validStatus).some((c) => c.label === 'Confirm publication'))
})

test('M-27 & M-28: quoteUpload escapes PowerShell curly quotes and post-attach resize failure keeps terminal alive', async () => {
  assert.equal(
    quoteUpload('C:\\Users\\me\\\u2018a\u2019b\u201ac\u201bd', 'pwsh.exe'),
    "'C:\\Users\\me\\\u2018\u2018a\u2019\u2019b\u201a\u201ac\u201b\u201bd'",
  )
  assert.equal(quoteUpload("C:\\O\u2019Brien's.txt", 'powershell'), "'C:\\O\u2019\u2019Brien''s.txt'")

  const term = { sessionId: 't1', title: 'Shell', shell: 'zsh', owner: 'operator', attached: false }
  const packets: LiveData[] = []
  const a = workbench(
    {
      'terminal.list': () => ({ sessions: [term] }),
      'terminal.open': () => term,
      'terminal.attach': () => ({ sessionId: 't1', buffer: 'Ready', seq: 5 }),
      'terminal.resize': () => {
        throw Error('Resize unsupported')
      },
      'terminal.input': () => ({ ok: true }),
    },
    { live: ({ data }) => packets.push(data) },
  )
  const screen = await a.apply(await a.visit(await a.open('liveWorkspace'), 'Terminal'), 'New terminal')
  await a.stream(screen, { action: 'resize', size: { cols: 100, rows: 30 } })
  await a.stream(screen, { action: 'start' })
  assert.equal(
    packets.some((p) => p.kind === 'status' && (p.phase === 'stopped' || p.phase === 'ended')),
    false,
  )
  await a.stream(screen, { action: 'keys', value: 'ls\n' })
  assert.deepEqual(a.sent('terminal.input'), [{ sessionId: 't1', data: 'ls\n' }])
})

test('M-29: widget prompt.send refreshes after confirmation and matches instanceId', async () => {
  const sessionKey = 'agent:main:board'
  const ref = { agentId: 'main', sessionKey }
  const widget = {
    name: 'notes',
    instanceId: 'inst-2',
    revision: 1,
    grantState: 'granted',
    frameUrl: '/widget',
    viewTicket: 'ticket-1',
  }
  const widgets: Data[] = [
    { ...widget, instanceId: 'inst-1', viewTicket: 'wrong-instance' },
    widget,
  ]
  const order: string[] = []
  const wire: ClawWire = {
    epoch: 'e1',
    valid: () => true,
    supports: () => true,
    allows: () => true,
    request: async (method, params) => {
      if (method === 'board.get') {
        order.push('board.get')
        return { sessionKey, revision: 1, widgets }
      }
      if (method === 'board.prompt.authorize') {
        order.push('authorize:' + String(params.ticket))
        return { confirmationRequired: false }
      }
      if (method === 'chat.send') {
        order.push('chat.send')
        return { ok: true }
      }
      throw Error('Unexpected RPC ' + method)
    },
  }
  const page = new Page(
    'main',
    wire,
    {
      approve: async () => {},
      open: async () => {},
      gateway: () => 'wss://gateway.example.com',
    },
    () => true,
  )
  const view = widgetView(page, ref, widget)
  await view.invoke('prompt.send', { text: 'Hello' }, async () => {
    order.push('confirm')
  })
  assert.deepEqual(order, ['authorize:ticket-1', 'confirm', 'board.get', 'chat.send'])

  // Changing instanceId during confirmation blocks chat.send.
  order.length = 0
  await assert.rejects(
    view.invoke('prompt.send', { text: 'Hello again' }, async () => {
      order.push('confirm')
      widgets[1] = { ...widget, instanceId: 'inst-3' }
    }),
    /Widget changed/,
  )
  assert.deepEqual(order, ['authorize:ticket-1', 'confirm', 'board.get'])

  // Duplicate (name, instanceId) entries fail closed.
  widgets[1] = widget
  widgets.push({ ...widget, viewTicket: 'duplicate' })
  await assert.rejects(
    view.invoke('prompt.send', { text: 'Duplicate check' }, async () => {}),
    /Widget changed/,
  )
})

test('M-29: dashboards open and report actions resolve duplicate widget names by instanceId', async () => {
  const sessionKey = 'agent:main:board'
  const opened: WidgetView[] = []
  const widgets: Data[] = [
    {
      name: 'notes',
      title: 'Notes One',
      instanceId: 'inst-1',
      revision: 1,
      grantState: 'granted',
      frameUrl: '/widget-1',
      viewTicket: 'ticket-1',
      props: { blocks: [{ type: 'text', title: 'First report', text: 'Alpha' }] },
    },
    {
      name: 'notes',
      title: 'Notes Two',
      instanceId: 'inst-2',
      revision: 1,
      grantState: 'granted',
      frameUrl: '/widget-2',
      viewTicket: 'ticket-2',
      props: { blocks: [{ type: 'text', title: 'Second report', text: 'Beta' }] },
    },
  ]
  const a = workbench(
    {
      'sessions.list': () => ({ sessions: [{ key: sessionKey, title: 'Board' }] }),
      'board.get': () => ({ sessionKey, revision: 1, tabs: [{ tabId: 'main', title: 'Main' }], widgets }),
      'board.prompt.authorize': () => ({ confirmationRequired: false }),
      'chat.send': () => ({ ok: true }),
    },
    {
      gateway: () => 'wss://gateway.example.com',
      widget: async (input) => {
        opened.push(input)
      },
    },
  )
  const board = await a.visit(await a.open('dashboards'), 'Open dashboard')
  const afterOpen = await a.apply(board, 'Open widget', {}, 1)
  assert.equal(opened.length, 1)
  assert.equal(opened[0].url, 'https://gateway.example.com/widget-2')
  await opened[0].invoke('prompt.send', { text: 'Ping second' }, async () => {})
  assert.deepEqual(a.sent('board.prompt.authorize'), [{ ticket: 'ticket-2' }])

  const secondReport = await a.visit(afterOpen, 'Read report', {}, 1)
  assert.match(JSON.stringify(secondReport), /Second report/)
  assert.doesNotMatch(JSON.stringify(secondReport), /First report/)
})

test('M-30 & L-17: workshop rejects non-array supportFiles, empty skillName override and unknown kinds', async () => {
  let supportFiles: unknown = [{ path: 'refs/guide.md' }]
  let proposalKind: unknown = 'update'
  let knownKind: unknown = 'update'
  let knownSkillName: unknown = 'Ivy'
  let recordSkillName: unknown = 'Ivy'
  let readMode: 'ok' | 'throw' | 'missing' = 'ok'
  const a = workbench({
    'skills.proposals.list': () => ({
      proposals: [
        {
          id: 'prop-1',
          title: 'Ivy',
          skillName: knownSkillName,
          status: 'pending',
          ...(knownKind !== undefined ? { kind: knownKind } : {}),
        },
      ],
      installedSkills: [{ name: 'Ivy' }],
    }),
    'skills.proposals.inspect': () => ({
      content: 'Updated instructions',
      revisionHash: 'rev-1',
      ...(supportFiles !== undefined ? { supportFiles } : {}),
      record: {
        status: 'pending',
        ...(proposalKind !== undefined ? { kind: proposalKind } : {}),
        ...(recordSkillName !== undefined ? { skillName: recordSkillName } : {}),
      },
    }),
    'skills.workshop.read': () => {
      if (readMode === 'throw') throw Error('Read failed')
      if (readMode === 'missing') return {}
      return { content: '' }
    },
    'skills.proposals.apply': () => ({ ok: true }),
  })
  const review = () => a.open('workshop').then((p) => a.visit(p, 'Review Ivy'))

  // M-30: invalid entries and non-array supportFiles (object, string, null, number) hide Apply/Edit draft.
  for (const files of [
    [{ path: 'refs/guide.md' }],
    [{ path: 'refs/guide.md', content: 42 }],
    [{ path: '   ', content: 'ok' }],
    ['not-an-object'],
    { 'refs/guide.md': 'ok' },
    'invalid',
    null,
    123,
  ]) {
    supportFiles = files
    const page = await review()
    assert.ok(!a.actions(page).some((c) => c.label === 'Apply proposal' || c.label === 'Edit draft'))
    if (!Array.isArray(files)) assert.match(JSON.stringify(page), /invalid support file data/)
  }

  // Omitted supportFiles stays valid.
  supportFiles = undefined
  readMode = 'ok'
  assert.ok(a.actions(await review()).some((c) => c.label === 'Apply proposal'))

  // L-17: update proposal cannot apply when baseline read fails or omits content string.
  supportFiles = [{ path: 'refs/guide.md', content: 'ok' }]
  for (const mode of ['throw', 'missing'] as const) {
    readMode = mode
    const page = await review()
    assert.ok(!a.actions(page).some((c) => c.label === 'Apply proposal'))
    assert.match(JSON.stringify(page), /Could not load the installed skill/)
  }

  // L-17: empty record.skillName must NOT mask known.skillName and flip isUpdate to false.
  recordSkillName = ''
  knownSkillName = 'Ivy'
  readMode = 'throw'
  assert.ok(!a.actions(await review()).some((c) => c.label === 'Apply proposal'))

  // L-17: missing skillName on update or omitted kind disables Apply.
  knownSkillName = ''
  recordSkillName = ''
  readMode = 'ok'
  assert.ok(!a.actions(await review()).some((c) => c.label === 'Apply proposal'))
  proposalKind = undefined
  knownKind = undefined
  assert.ok(!a.actions(await review()).some((c) => c.label === 'Apply proposal'))

  // L-17: unknown or disagreeing proposal kind or disagreeing skillName disables Apply.
  knownSkillName = 'Ivy'
  recordSkillName = 'Ivy'
  for (const [k1, k2, n2] of [
    ['replace', 'replace', 'Ivy'],
    ['delete', 'delete', 'Ivy'],
    ['', '', 'Ivy'],
    ['update', 'create', 'Ivy'],
    ['update', 'update', 'Wren'],
  ] as const) {
    knownKind = k1
    proposalKind = k2
    recordSkillName = n2
    assert.ok(!a.actions(await review()).some((c) => c.label === 'Apply proposal'))
  }

  // L-17: re-read returning non-string content when previous was '' rejects apply.
  knownKind = 'update'
  proposalKind = 'update'
  knownSkillName = 'Ivy'
  recordSkillName = 'Ivy'
  readMode = 'ok'
  const loaded = await review()
  assert.ok(a.actions(loaded).some((c) => c.label === 'Apply proposal'))
  readMode = 'missing'
  await assert.rejects(a.apply(loaded, 'Apply proposal'), /installed skill changed/)
  assert.equal(a.sent('skills.proposals.apply').length, 0)

  // Create proposals still allow Apply without reading an installed baseline.
  knownKind = 'create'
  proposalKind = 'create'
  readMode = 'throw'
  const created = await review()
  assert.ok(a.actions(created).some((c) => c.label === 'Apply proposal'))
})

test('L-13: approvalQueue watches only selected and authorized approval families', async () => {
  const wire: ClawWire = {
    epoch: 'e1',
    valid: () => true,
    supports: (method) => method === 'openclaw.approval.list' || method === 'plugin.approval.list',
    allows: (_grant, method) => method === 'openclaw.approval.list',
    request: async () => ({ items: [] }),
  }
  const page = new Page('otto', wire, { approve: async () => {}, open: async () => {} }, () => true)
  await custodianApprovals(page)
  assert.deepEqual(
    [...page.events],
    ['openclaw.approval.requested', 'openclaw.approval.resolved', 'openclaw.approval.removed'],
  )

  const denied = new Page(
    'otto',
    { ...wire, allows: () => false },
    { approve: async () => {}, open: async () => {} },
    () => true,
  )
  await custodianApprovals(denied)
  assert.equal(denied.events.size, 0)
  assert.equal(denied.refreshAfter, undefined)
})

test('L-14: questions treats zero, empty, NaN and non-numeric expiresAtMs as expired', async () => {
  const base = { questions: [{ questionId: 'q1', question: 'Color?' }] }
  const rows: Data[] = [
    { ...base, id: 'zero', expiresAtMs: 0 },
    { ...base, id: 'empty', expiresAtMs: '' },
    { ...base, id: 'bad', expiresAtMs: 'later' },
    { ...base, id: 'nan', expiresAtMs: Number.NaN },
    { ...base, id: 'open', expiresAtMs: null },
    { ...base, id: 'future', expiresAtMs: Date.now() + 60_000 },
  ]
  const a = workbench({
    'question.list': () => ({ items: rows }),
    'question.resolve': () => ({ ok: true }),
  })
  const page = await a.open('questions')
  const openLinks = a.actions(page).filter((c) => c.label === 'Open question')
  assert.equal(openLinks.length, 2)
  const valid = await a.visit(page, 'Open question', {}, 0)
  assert.ok(a.actions(valid).some((c) => c.label === 'Submit answers'))
})

test('L-15: checkSessionReply validates d.key, d.sessionKey, fork alias agreement and agentId', async () => {
  assert.throws(() => checkSessionReply({ key: 'agent:otto:other' }, key), /different session/)
  assert.throws(
    () => checkSessionReply({ key: 'agent:otto:other', sessionKey: key }, key),
    /different session/,
  )
  assert.throws(
    () => checkSessionReply({ key, sessionKey: 'agent:juno:notes' }, key, true),
    /different session/,
  )
  assert.throws(
    () => checkSessionReply({ key: 'agent:otto:first', sessionKey: 'agent:otto:second' }, key, true),
    /different session/,
  )
  assert.throws(() => checkSessionReply({ key, agentId: '' }, key), /different session/)
  assert.doesNotThrow(() => checkSessionReply({ key }, key))
  assert.doesNotThrow(() => checkSessionReply({ key: 'agent:otto:fork' }, key, true))
  assert.doesNotThrow(() =>
    checkSessionReply({ key: 'agent:otto:first', sessionKey: 'agent:otto:first' }, key, true),
  )

  // End-to-end sessionHistory fork rejects conflicting same-agent destination aliases.
  const mainKey = 'agent:main:notes'
  const a = workbench({
    'sessions.list': () => ({ sessions: [{ key: mainKey, agentId: 'main', label: 'Notes' }] }),
    'chat.history': () => ({ messages: [{ role: 'user', id: 'm1', content: 'Hello' }] }),
    'sessions.fork': () => ({ key: 'agent:main:first', sessionKey: 'agent:main:second' }),
  })
  const detail = (
    await a.service.run({ action: 'page', section: 'sessionWorkspace', profile: 'main', sessionKey: mainKey })
  ).panel!
  const history = await a.visit(detail, 'Branches and history')
  await assert.rejects(a.apply(history, 'Fork here'), /different session/)
})

test('L-16: sessionEdits sends OpenClaw 2026.12.17 per-RPC payloads and handles compacted: false', async () => {
  const mainKey = 'agent:main:notes'
  const entry = {
    key: mainKey,
    agentId: 'main',
    label: 'Notes',
    sessionId: 'notes-9',
    lifecycleRevision: 'r4',
  }
  const nonEmptyString = (v: unknown) => typeof v === 'string' && v.length > 0
  const checkClosed = (params: Data, allowed: string[]) => {
    for (const k of Object.keys(params)) assert.ok(allowed.includes(k), 'Unexpected param key: ' + k)
    assert.ok(nonEmptyString(params.key), 'key must be non-empty string')
    if ('agentId' in params) assert.ok(nonEmptyString(params.agentId), 'agentId must be non-empty string')
  }
  let compactReply: Data = { ok: true, compacted: true }
  const a = workbench({
    'sessions.list': () => ({ sessions: [entry] }),
    'sessions.compact': (params) => {
      checkClosed(params, ['key', 'agentId', 'maxLines'])
      return compactReply
    },
    'sessions.reset': (params) => {
      checkClosed(params, ['key', 'agentId', 'reason', 'expectedSessionId'])
      if ('expectedSessionId' in params) assert.ok(nonEmptyString(params.expectedSessionId))
      return { reset: true }
    },
    'sessions.delete': (params) => {
      checkClosed(params, [
        'key',
        'agentId',
        'deleteTranscript',
        'purge',
        'expectedSessionId',
        'expectedLifecycleRevision',
        'expectedSessionUpdatedAt',
        'emitLifecycleHooks',
        'archivedOnly',
      ])
      return { deleted: true }
    },
  })
  const open = async () =>
    (await a.service.run({ action: 'page', section: 'sessionWorkspace', profile: 'main', sessionKey: mainKey }))
      .panel!
  let page = await open()
  page = await a.apply(page, 'Compact session')
  page = await a.apply(page, 'Reset session')
  await a.apply(page, 'Delete session')
  assert.deepEqual(a.sent('sessions.compact'), [{ key: mainKey, agentId: 'main' }])
  assert.deepEqual(a.sent('sessions.reset'), [
    { key: mainKey, agentId: 'main', expectedSessionId: 'notes-9' },
  ])
  assert.deepEqual(a.sent('sessions.delete'), [
    { key: mainKey, agentId: 'main', expectedSessionId: 'notes-9', expectedLifecycleRevision: 'r4' },
  ])

  // Verify compacted: false returns a no-change / pending notice and omits changedSession.
  const changed: [string, string][] = []
  const runCompact = async (reply: Data) => {
    const wire: ClawWire = {
      epoch: 'e1',
      valid: () => true,
      supports: () => true,
      allows: () => true,
      changedSession: (k, action) => {
        changed.push([k, action])
      },
      request: async (method) => {
        if (method === 'sessions.list') return { sessions: [entry] }
        return reply
      },
    }
    const p = new Page('main', wire, { approve: async () => {}, open: async () => {} }, () => true)
    sessionEdits(p, entry, undefined, () => ({ title: '', draw: () => {} }))
    const control = [...p.controls.values()].find((c) => c.view.label === 'Compact session')!
    assert.equal(control.op.kind, 'edit')
    return (await control.op.complete({}) as { notice: string }).notice
  }
  assert.equal(
    await runCompact({ ok: true, compacted: false, reason: 'Already short' }),
    'Session was not compacted: Already short',
  )
  assert.equal(
    await runCompact({ ok: true, compacted: false, result: { details: { pending: true } } }),
    'Compaction started. Check back shortly.',
  )
  assert.deepEqual(changed, [])
  compactReply = { ok: true, compacted: true }
  assert.equal(await runCompact(compactReply), 'Compact session completed.')
  assert.deepEqual(changed, [[mainKey, 'history']])
})

test('M-30 & L-17 (Round 3): workshop revalidates supportFiles, kind, target and installed skill name before Apply', async () => {
  let inspectReply: Data = {}
  let readReply: Data = { name: 'Ivy', content: 'Old' }
  const known: Data = { id: 'prop-2', title: 'Ivy', skillName: 'Ivy', status: 'pending', kind: 'create' }
  const a = workbench({
    'skills.proposals.list': () => ({ proposals: [known], installedSkills: [{ name: 'Ivy' }] }),
    'skills.proposals.inspect': () => inspectReply,
    'skills.workshop.read': () => readReply,
    'skills.proposals.apply': () => ({ ok: true }),
  })
  const openReview = () => a.open('workshop').then((p) => a.visit(p, 'Review Ivy'))

  // Create -> update flip under the exact same revisionHash rejects Apply.
  known.kind = 'create'
  inspectReply = {
    content: 'Draft',
    revisionHash: 'same-hash',
    supportFiles: [{ path: 'refs/guide.md', content: 'ok' }],
    record: { id: 'prop-2', status: 'pending', kind: 'create', skillName: 'Ivy' },
  }
  const createPage = await openReview()
  inspectReply = {
    ...inspectReply,
    record: { id: 'prop-2', status: 'pending', kind: 'update', skillName: 'Ivy' },
  }
  await assert.rejects(a.apply(createPage, 'Apply proposal'), /proposal changed/)

  // Support file mutation / corruption under the exact same revisionHash rejects Apply.
  for (const badFiles of [
    { 'refs/guide.md': 'ok' },
    [{ path: 'refs/guide.md' }],
    [{ path: 'refs/guide.md', content: 'tampered' }],
  ]) {
    inspectReply = {
      content: 'Draft',
      revisionHash: 'same-hash',
      supportFiles: [{ path: 'refs/guide.md', content: 'ok' }],
      record: { id: 'prop-2', status: 'pending', kind: 'create', skillName: 'Ivy' },
    }
    const page = await openReview()
    inspectReply = { ...inspectReply, supportFiles: badFiles }
    await assert.rejects(a.apply(page, 'Apply proposal'), /proposal changed/)
  }

  // Update proposal: mismatched installed skill name disables Apply on initial read and rejects on pre-apply re-read.
  known.kind = 'update'
  inspectReply = {
    content: 'Draft',
    revisionHash: 'same-hash',
    supportFiles: [{ path: 'refs/guide.md', content: 'ok' }],
    record: { id: 'prop-2', status: 'pending', kind: 'update', skillName: 'Ivy' },
  }
  readReply = { name: 'Wren', content: 'Old' }
  assert.ok(!a.actions(await openReview()).some((c) => c.label === 'Apply proposal'))

  readReply = { name: 'Ivy', content: 'Old' }
  const updatePage = await openReview()
  // Target skillName changed under same hash.
  inspectReply = {
    ...inspectReply,
    record: { id: 'prop-2', status: 'pending', kind: 'update', skillName: 'Wren' },
  }
  await assert.rejects(a.apply(updatePage, 'Apply proposal'), /proposal changed/)

  // update -> create flip under same hash.
  inspectReply = {
    ...inspectReply,
    record: { id: 'prop-2', status: 'pending', kind: 'create', skillName: 'Ivy' },
  }
  await assert.rejects(a.apply(updatePage, 'Apply proposal'), /proposal changed/)

  // Installed skill name changed on pre-apply re-read.
  inspectReply = {
    ...inspectReply,
    record: { id: 'prop-2', status: 'pending', kind: 'update', skillName: 'Ivy' },
  }
  readReply = { name: 'Wren', content: 'Old' }
  await assert.rejects(a.apply(updatePage, 'Apply proposal'), /installed skill changed/)
  assert.equal(a.sent('skills.proposals.apply').length, 0)
})

test('L-17 (Round 4): workshop rejects removing record or identity fields under same hash and allows consistent absence', async () => {
  const baseRecord: Data = { id: 'prop-4', status: 'pending', kind: 'update', skillName: 'Ivy' }
  const baseInspect: Data = {
    content: 'Draft',
    revisionHash: 'same-hash',
    supportFiles: [{ path: 'refs/guide.md', content: 'ok' }],
    record: baseRecord,
  }
  let inspectReply: Data = baseInspect
  let readReply: Data = { name: 'Ivy', content: 'Old' }
  const known: Data = { id: 'prop-4', title: 'Ivy', skillName: 'Ivy', status: 'pending', kind: 'update' }
  const a = workbench({
    'skills.proposals.list': () => ({ proposals: [known], installedSkills: [{ name: 'Ivy' }] }),
    'skills.proposals.inspect': () => inspectReply,
    'skills.workshop.read': () => readReply,
    'skills.proposals.apply': () => ({ ok: true }),
  })
  const openReview = () => a.open('workshop').then((p) => a.visit(p, 'Review Ivy'))

  // 1. Removing entire reviewed proposal record.
  inspectReply = baseInspect
  readReply = { name: 'Ivy', content: 'Old' }
  let page = await openReview()
  inspectReply = { content: 'Draft', revisionHash: 'same-hash', supportFiles: baseInspect.supportFiles }
  await assert.rejects(a.apply(page, 'Apply proposal'), /proposal changed/)

  // 2–4. Removing individual identity fields (id, kind, skillName) from record.
  for (const field of ['id', 'kind', 'skillName'] as const) {
    inspectReply = baseInspect
    readReply = { name: 'Ivy', content: 'Old' }
    page = await openReview()
    const stripped = { ...baseRecord }
    delete stripped[field]
    inspectReply = { ...baseInspect, record: stripped }
    await assert.rejects(a.apply(page, 'Apply proposal'), /proposal changed/)
  }

  // 5. Removing previously supplied installed skill name.
  inspectReply = baseInspect
  readReply = { name: 'Ivy', content: 'Old' }
  page = await openReview()
  readReply = { content: 'Old' }
  await assert.rejects(a.apply(page, 'Apply proposal'), /installed skill changed/)
  assert.equal(a.sent('skills.proposals.apply').length, 0)

  // 6. Mutating record.scan from clean to critical under the exact same revisionHash.
  inspectReply = {
    ...baseInspect,
    record: { ...baseRecord, scan: { state: 'ok', critical: 0 } },
  }
  readReply = { name: 'Ivy', content: 'Old' }
  page = await openReview()
  inspectReply = {
    ...baseInspect,
    record: { ...baseRecord, scan: { state: 'blocked', critical: 2 } },
  }
  await assert.rejects(a.apply(page, 'Apply proposal'), /proposal changed/)
  assert.equal(a.sent('skills.proposals.apply').length, 0)

  // Consistent absence across both reviewed and pre-apply reads remains allowed.
  inspectReply = {
    ...baseInspect,
    record: { status: 'pending', kind: 'update', skillName: 'Ivy' },
  }
  readReply = { content: 'Old' }
  page = await openReview()
  await a.apply(page, 'Apply proposal')
  assert.equal(a.sent('skills.proposals.apply').length, 1)
})

test('L-15 (Round 3): Fork session rejects conflicting same-agent aliases from sessions.create', async () => {
  const mainKey = 'agent:main:notes'
  const sessionsList: Data[] = [{ key: mainKey, agentId: 'main', label: 'Notes' }]
  let createReply: Data = { key: 'agent:main:first', sessionKey: 'agent:main:second' }
  const a = workbench({
    'sessions.list': () => ({ sessions: sessionsList }),
    'sessions.create': () => createReply,
  })
  const open = async () =>
    (await a.service.run({ action: 'page', section: 'sessionWorkspace', profile: 'main', sessionKey: mainKey }))
      .panel!
  await assert.rejects(a.apply(await open(), 'Fork session'), /different session/)

  createReply = { key: 'agent:main:first', sessionKey: 'agent:main:first' }
  sessionsList.push({ key: 'agent:main:first', agentId: 'main', label: 'Fork' })
  const result = await a.apply(await open(), 'Fork session')
  assert.match(result.notice || '', /Session forked/)
})
