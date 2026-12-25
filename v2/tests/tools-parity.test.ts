import test from 'node:test'
import assert from 'node:assert/strict'
import { browserBlocked, browserSummary, chromeProfilesHelp } from '../src/shared/browserChoice'
import { browserChoice } from '../src/shared/watch'
import { cloudAgentHost } from '../src/shared/browserSetup'
import { agentAt, type CloudAgent } from '../src/shared/cloud'
import { macScreen, macScreenNotes } from '../src/shared/macScreen'
import { linksAt, linksIn, terminalLink } from '../src/shared/terminalLinks'
import { conflictWords, overTheirs, wholeDraft } from '../src/shared/nousTools'
import { allOn, lastLevels, setAllLevels, setAllOn } from '../src/shared/toolLevels'
import { shownSkills, skillCaption, unusedSkills } from '../src/shared/skillList'
import { bulkToolsets } from '../src/shared/gatewayTools'
import { allowsRead } from '../src/shared/readOnly'
import {
  changeTool,
  skillList,
  startToolSetup,
  toolOptions,
  toolSetupStatus,
} from '../electron/serviceSettings'
import { GatewayHttpError, type GatewayHttp, type HttpRequest } from '../electron/gatewayHttp'
import type { ToolLevel } from '../electron/mcpPolicies'
import { WatchBrowser } from '../electron/watch'
import { NousAccounts } from '../electron/nousAccounts'
import { JsonRpcGatewayError } from '../vendor/hermes/json-rpc-channel'

const choice = (row: Record<string, unknown>) =>
  browserChoice('otto', { schema: 'hermes-hq-browser.choice.v1', profile: 'otto', ...row })!

test('Bot info names the browser a Bot uses and why it can’t be changed', () => {
  assert.equal(browserSummary(choice({ changeable: true })), 'Its Own')
  assert.equal(
    browserSummary(choice({ changeable: true, mode: 'copy', source: { dir: 'Default', name: 'Demo' } })),
    'Copy of Demo',
  )
  for (const [blocked, word] of [
    ['cloud', 'Browser Use Cloud'],
    ['hosted', 'Hermes Cloud'],
    ['real_profile', 'Real Chrome'],
    ['off', 'Off'],
    ['fixed', 'Your Chrome'],
    ['remote', 'Another Computer'],
    ['something_new', 'Not Set Up'],
    ['', 'Not Set Up'],
  ])
    assert.equal(browserSummary(choice({ blocked })), word)
  assert.equal(browserBlocked(choice({ changeable: true }), 'Otto'), undefined)
  assert.equal(browserBlocked(choice({ blocked: 'cloud' }), 'Otto'), undefined)
  assert.equal(browserBlocked(choice({ blocked: 'hosted', hosted: true }), 'Otto'), undefined)
  assert.match(browserBlocked(choice({ blocked: 'no_browser' }), 'Otto')!, /^Otto doesn’t use a browser/)
})

test('unreadable Chrome sign-ins come with the Full Disk Access steps and the exact program', async () => {
  const watch = new WatchBrowser(
    async ({ path }) => {
      if (path.endsWith('/health'))
        return { installed: true, protocol: 3, features: { control: true, choice: true } }
      if (path.endsWith('/choice'))
        return { schema: 'hermes-hq-browser.choice.v1', profile: 'otto', changeable: true }
      return {
        supported: false,
        reason: 'no_access',
        program: '/Users/me/hermes/bin/python3\n',
        profiles: [],
      }
    },
    async () => {
      throw Error('unexpected dial')
    },
    () => {},
    () => false,
    () => 'fixture',
  )
  const data = await watch.config('otto', undefined, true)
  assert.equal(data.program, '/Users/me/hermes/bin/python3')
  const help = chromeProfilesHelp(data.reason, data.program)
  assert.match(
    help,
    /Full Disk Access, click \+, press Command-Shift-G and add “\/Users\/me\/hermes\/bin\/python3”, then quit/,
  )
  assert.match(chromeProfilesHelp('no_access'), /add Hermes’s Python, then/)
  assert.match(chromeProfilesHelp('no_chrome'), /isn’t installed/)
  assert.match(chromeProfilesHelp(), /Open Chrome there once/)
})

test('a live Mac screen says why control does nothing', () => {
  assert.equal(macScreen({}), undefined)
  assert.equal(macScreen({ installed: 'true' }), undefined)
  const ready = macScreen({ installed: true, control: true, helper: { tcc: { events: true } } })!
  assert.deepEqual(ready, { control: true, inputReady: true, locked: false, secureInput: false })
  assert.deepEqual(macScreenNotes(ready), [])
  assert.equal(
    macScreen({ installed: true, control: false, helper: { tcc: { events: true } } })!.inputReady,
    false,
  )
  const stuck = macScreen({ installed: true, control: false, helper: { locked: true, secure_input: true } })
  assert.equal(macScreenNotes(stuck).length, 3)
  assert.match(macScreenNotes(stuck)[1], /locked/)
})

test('a Hermes Cloud gateway finds its own agent by address', () => {
  assert.equal(
    cloudAgentHost('https://Studio.agents.nousresearch.com/work'),
    'studio.agents.nousresearch.com',
  )
  assert.equal(cloudAgentHost('https://agents.nousresearch.com.example.com'), undefined)
  assert.equal(cloudAgentHost(undefined), undefined)
  const agents = [{ id: 'a' }, { id: 'b', address: 'https://studio.agents.nousresearch.com' }] as CloudAgent[]
  assert.equal(agentAt(agents, 'studio.agents.nousresearch.com')?.id, 'b')
  assert.equal(agentAt(agents, 'other.agents.nousresearch.com'), undefined)
})

test('only plain web links open from the terminal', () => {
  assert.equal(terminalLink('https://example.com/device?code=1'), 'https://example.com/device?code=1')
  for (const bad of [
    '',
    'file:///etc/hosts',
    'javascript:alert(1)',
    'https://me:secret@example.com',
    'https://exa' + String.fromCharCode(0x202e) + 'mple.com',
    'https://example.com/' + String.fromCharCode(7),
    'https://example.com/' + 'a'.repeat(4096),
  ])
    assert.equal(terminalLink(bad), undefined, bad.slice(0, 30))
  assert.deepEqual(
    linksIn(
      'Open (https://example.com/a_(b)). Then http://example.com/x, or "https://example.com/q?a=1".',
    ).map((l) => l.text),
    ['https://example.com/a_(b)', 'http://example.com/x', 'https://example.com/q?a=1'],
  )
})

test('a link wrapped over rows and after wide characters keeps its place', () => {
  const cell = (chars: string, width = 1) => ({ getChars: () => chars, getWidth: () => width })
  const row = (cells: ReturnType<typeof cell>[], isWrapped = false) => ({
    isWrapped,
    length: cells.length,
    getCell: (x: number) => cells[x],
  })
  const letters = (text: string) => [...text].map((c) => cell(c))
  const rows = [
    row([cell('链', 2), cell('', 0), ...letters(' https://e')]),
    row(letters('xample.com/a'), true),
    row(letters('next line')),
  ]
  const buffer = { getLine: (y: number) => rows[y] }
  const expected = [{ text: 'https://example.com/a', start: { x: 4, y: 1 }, end: { x: 12, y: 2 } }]
  assert.deepEqual(linksAt(buffer, 1), expected)
  assert.deepEqual(linksAt(buffer, 2), expected)
  assert.deepEqual(linksAt(buffer, 3), [])
})

const tool = (slug: string, enabled: boolean, locked = false) => ({
  slug,
  enabled,
  locked,
  facet: 'read',
  deprecated: false,
})
test('a rules conflict compares every switch and never touches organization locks', () => {
  const mine = wholeDraft([tool('a', true), tool('b', true), tool('c', true), tool('d', false, true)], {
    b: false,
  })
  assert.deepEqual(mine, { a: true, b: false, c: true })
  const theirs = [
    tool('a', false),
    tool('b', true),
    tool('c', true),
    tool('d', true, true),
    tool('new', false),
  ]
  assert.deepEqual(overTheirs(theirs, mine), { a: true, b: false })
  // Released by the organization in the meantime: still not a choice this person made.
  assert.deepEqual(overTheirs([tool('d', true)], mine), {})
  assert.equal(
    conflictWords(theirs, mine),
    'They turned off 1 tool you have on, and left 1 tool on that you turned off. Your edits stay on screen; nothing was written.',
  )
  assert.equal(
    conflictWords(theirs, { a: false, b: true }),
    'Your edits stay on screen; nothing was written.',
  )
})

test('saving over newer Nous rules returns their version first and writes nothing', async () => {
  let revision = 'one',
    disabled: string[] = [],
    race = false
  const writes: unknown[] = []
  const service = new NousAccounts(
    async (_profile, method, q) => {
      if (method === 'connectors.accounts')
        return { accounts: [{ connector: 'mail', connection_id: 'demo', active: true, status: 'active' }] }
      if (method === 'connectors.tools')
        return {
          connector: 'mail',
          tools: [
            { slug: 'read', name: 'Read' },
            { slug: 'send', name: 'Send' },
          ],
        }
      if (method === 'connectors.policy.get')
        return { layers: [{ kind: 'member', revision, body: { mode: 'deny', tools: { mail: disabled } } }] }
      // Only a save counts as a write. Hermes 1.1 also lists the organization's own apps here.
      if (method !== 'connectors.policy.set') throw new Error('Unexpected call: ' + method)
      if (race) {
        race = false
        revision = 'raced'
        disabled = ['send']
        throw new JsonRpcGatewayError('conflict', { data: { reason: 'POLICY_CONFLICT' } })
      }
      writes.push(q.change)
      disabled = (q.change as { disabled_tools: string[] }).disabled_tools
      revision = 'saved' + writes.length
      return { revision }
    },
    () => 'owner',
    () => ['otto'],
    async () => {},
  )
  const base = { profile: 'otto', slug: 'mail' }
  const before = (await service.run({ ...base, action: 'list' })).view!
  // Someone else saved between reading and saving.
  revision = 'theirs'
  disabled = ['send']
  const first = await service.run({
    ...base,
    action: 'tools',
    revision: before.revision,
    changes: { read: false },
  })
  assert.equal(first.conflict?.policy?.tools[1].enabled, false)
  assert.deepEqual(writes, [])
  // And again, between HQ's own read and its write.
  race = true
  const second = await service.run({
    ...base,
    action: 'tools',
    revision: first.conflict!.revision,
    changes: { read: false, send: true },
  })
  assert.ok(second.conflict)
  assert.deepEqual(writes, [])
  const saved = await service.run({
    ...base,
    action: 'tools',
    revision: second.conflict!.revision,
    changes: { read: false, send: true },
  })
  assert.match(saved.message!, /updated and verified/)
  assert.deepEqual(writes, [{ type: 'tools', connector: 'mail', disabled_tools: ['read'] }])
  // Other account edits still ask for a refresh.
  await assert.rejects(
    service.run({ ...base, action: 'enable', revision: before.revision, enabled: false }),
    /changed/,
  )
})

const level = (name: string, value: ToolLevel, stored: ToolLevel = 'always_allow') => ({
  name,
  level: value,
  stored,
})
test('one choice sets every tool, and switching back on restores each tool’s own level', () => {
  const tools = [
    level('read', 'always_allow'),
    level('send', 'needs_approval', 'needs_approval'),
    level('erase', 'blocked', 'auto_review'),
  ]
  assert.equal(allOn(tools, {}), false)
  assert.deepEqual(setAllLevels(tools, { read: 'blocked' }, 'needs_approval'), {
    read: 'needs_approval',
    send: 'needs_approval',
    erase: 'needs_approval',
  })
  const draft = { read: 'auto_review' as const }
  const last = lastLevels(tools, draft, {})
  assert.deepEqual(last, { read: 'auto_review', send: 'needs_approval' })
  const off = setAllOn(tools, draft, last, false, true)
  assert.deepEqual(off, { read: 'blocked', send: 'blocked', erase: 'blocked' })
  const on = setAllOn(tools, off, lastLevels(tools, off, last), true, true)
  assert.deepEqual(on, { read: 'auto_review', send: 'needs_approval', erase: 'auto_review' })
  assert.equal(allOn(tools, on), true)
  // A gateway that can't ask leaves the tools that need asking off.
  assert.deepEqual(setAllOn(tools, off, {}, true, false), {
    read: 'always_allow',
    send: 'blocked',
    erase: 'blocked',
  })
})

test('skills search by what they do, sort by use, and only a real zero counts as unused', async () => {
  const http: GatewayHttp = async ({ path, profile }) => {
    assert.equal(path + profile, '/api/skillsotto')
    return {
      items: [
        {
          name: 'notes',
          description: 'Keeps\n a journal',
          category: 'pdf-tools',
          usage: 0,
          locked: true,
          enabled: true,
        },
        { name: 'atlas', description: 'Maps', usage: 30.6, enabled: true },
        { name: 'drafts', usage: 0, enabled: false },
        { name: 'older', enabled: true, usage: 'many' },
      ],
    }
  }
  const details = new Map((await skillList(http, { profile: 'otto' })).map((s) => [s.name, s]))
  const list = [
    { name: 'notes' },
    { name: 'atlas', enabled: true },
    { name: 'drafts', enabled: false },
    { name: 'older', enabled: true },
  ]
  assert.equal(skillCaption(details.get('notes')!), 'PDF Tools · Locked · Keeps a journal')
  assert.equal(skillCaption(details.get('atlas')!), 'General · Used 30 times · Maps')
  assert.deepEqual(
    shownSkills(list, details, '').map((s) => s.name),
    ['atlas', 'drafts', 'notes', 'older'],
  )
  assert.deepEqual(
    shownSkills(list, details, 'JOURNAL').map((s) => s.name),
    ['notes'],
  )
  assert.deepEqual(
    shownSkills(list, details, 'pdf tools').map((s) => s.name),
    ['notes'],
  )
  assert.deepEqual(
    shownSkills(list, new Map(), '').map((s) => s.name),
    ['notes', 'atlas', 'drafts', 'older'],
  )
  assert.deepEqual(
    unusedSkills(list, details).map((s) => s.name),
    ['notes'],
  )
  assert.deepEqual(unusedSkills(list, new Map()), [])
  assert.deepEqual(bulkToolsets([{ name: 'web' }, { name: 'discord_admin' }, { name: 'moa' }]), [
    { name: 'web' },
  ])
})

test('toolset setup keeps key pages, picks a service per job, removes keys and runs only a listed install', async () => {
  const sent: HttpRequest[] = []
  let missing = false
  const statuses: Record<string, unknown>[] = [
    { running: true, lines: ['Downloading', 'api_key=sk-abcdefghijklmnopqrstuvwxyz123456'] },
    { running: false, exit_code: 0, lines: ['Done', ''] },
  ]
  const http: GatewayHttp = async (q) => {
    if (q.method) sent.push(q)
    if (q.method === 'DELETE' && missing) throw new GatewayHttpError(404)
    if (q.path.endsWith('/post-setup')) return { ok: true, name: 'tools-post-setup' }
    if (q.path.startsWith('/api/actions/')) {
      assert.equal(q.path, '/api/actions/tools-post-setup/status')
      return statuses.shift()!
    }
    if (q.method === 'PUT') return { ok: true, name: 'web' }
    if (q.method) return { ok: true }
    return {
      name: 'web',
      active_search_backend: 'alpha',
      active_extract_backend: 'beta',
      providers: [
        {
          name: 'Alpha',
          is_active: true,
          web_backend: 'alpha',
          capabilities: ['search', 'extract', 'other'],
          post_setup: 'alpha-browser',
          env_vars: [
            {
              key: 'ALPHA_KEY',
              prompt: 'Alpha API Key',
              url: 'https://example.com/keys',
              is_set: true,
              default: 'sk-abcdefghijklmnopqrstuvwxyz123456',
            },
            { key: 'ALPHA_URL', url: 'http://example.com', default: 'https://example.com' },
          ],
        },
        { name: 'Beta', web_backend: 'beta', capabilities: ['extract'], env_vars: [] },
      ],
    }
  }
  const base = { profile: 'otto', name: 'web', provider: 'Alpha', active: 'Alpha' }
  const { providers, search, extract } = await toolOptions(http, base)
  assert.deepEqual(
    [search, extract, providers[0].can, providers[0].uses, providers[1].uses],
    ['alpha', 'beta', ['search', 'extract'], ['search'], ['extract']],
  )
  assert.deepEqual(providers[0].keys, [
    { name: 'ALPHA_KEY', set: true, prompt: 'Alpha API Key', url: 'https://example.com/keys', hint: '' },
    { name: 'ALPHA_URL', set: false, prompt: '', url: '', hint: 'https://example.com' },
  ])
  await changeTool(http, { ...base, kind: 'provider', capability: 'extract' })
  assert.deepEqual(sent.at(-1)?.body, { provider: 'Alpha', capability: 'extract' })
  await assert.rejects(
    changeTool(http, { ...base, provider: 'Beta', kind: 'provider', capability: 'search' }),
    /available/,
  )
  await assert.rejects(changeTool(http, { ...base, kind: 'unset', key: 'ALPHA_URL' }), /saved key/)
  await assert.rejects(changeTool(http, { ...base, kind: 'unset', key: 'OTHER' }), /saved key/)
  await changeTool(http, { ...base, kind: 'unset', key: 'ALPHA_KEY' })
  assert.deepEqual(
    [sent.at(-1)?.method, sent.at(-1)?.path, sent.at(-1)?.body],
    ['DELETE', '/api/env', { key: 'ALPHA_KEY' }],
  )
  missing = true
  assert.match((await changeTool(http, { ...base, kind: 'unset', key: 'ALPHA_KEY' })).message, /Removed/)
  await assert.rejects(startToolSetup(http, { ...base, setup: 'something-else' }), /changed/)
  await assert.rejects(startToolSetup(http, { ...base, provider: 'Beta', setup: '' }), /changed/)
  const { ticket } = await startToolSetup(http, { ...base, setup: 'alpha-browser' })
  assert.deepEqual(sent.at(-1)?.body, { key: 'alpha-browser' })
  await assert.rejects(toolSetupStatus(http, { profile: 'herald', ticket }), /again/)
  await assert.rejects(
    toolSetupStatus(async () => ({}), { profile: 'otto', ticket }),
    /again/,
  )
  const running = await toolSetupStatus(http, { profile: 'otto', ticket })
  assert.equal(running.running, true)
  assert.doesNotMatch(running.line, /abcdefghijklmnop/)
  assert.deepEqual(await toolSetupStatus(http, { profile: 'otto', ticket }), {
    running: false,
    done: true,
    line: 'Done',
  })
  await assert.rejects(toolSetupStatus(http, { profile: 'otto', ticket }), /again/)
  assert.equal(allowsRead('startToolSetup', {}), false)
  assert.equal(allowsRead('toolSetupStatus', {}), true)
  assert.equal(allowsRead('screenHealth', {}), true)
})
