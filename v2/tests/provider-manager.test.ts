import test from 'node:test'
import assert from 'node:assert/strict'
import {
  forgetProvider,
  managedProviders,
  providerOff,
  removal,
  removalCounts,
  turnProviders,
} from '../src/shared/managedProviders'
import { delegationPlugin, needsDelegationPlugin, type Routes } from '../src/shared/modelSetup'
import { keyPage, remoteEnvironment } from '../electron/environment'
import { addDesktopTheme } from '../electron/desktopTheme'
import { desktopThemeFailure } from '../src/shared/desktopThemes'
import { GatewayHttpError, type HttpRequest } from '../electron/gatewayHttp'
import { LinkBrowsers, readBrowsers, readWindowsBrowsers } from '../electron/linkBrowsers'

const field = (key: string, extra = {}) => ({
  key,
  label: '',
  category: 'provider',
  description: '',
  present: true,
  managed: false,
  password: true,
  channel: false,
  advanced: false,
  ...extra,
})
const endpoint = (id: string, source = 'providers') => ({
  id,
  name: 'Studio box',
  url: 'https://models.example.com',
  model: 'one',
  mode: '',
  discover: true,
  keySet: true,
  canClearKey: true,
  current: false,
  isDefault: false,
  source,
  revision: 'r',
})
const sources = {
  catalog: [
    { slug: 'maker', name: 'Maker', models: ['a', 'b'], key_env: 'MAKER_TOKEN' },
    { slug: 'custom:studio', name: 'Studio box', models: ['one'] },
    { slug: 'moa', name: 'Mixture', models: ['mix'] },
    { slug: 'quiet', name: 'Quiet', models: ['z'], authenticated: false },
  ],
  endpoints: [endpoint('studio')],
  fields: [
    field('MAKER_TOKEN'),
    field('ACME_API_KEY', { provider: 'acme-ai', label: 'Acme' }),
    field('UNSET_KEY', { present: false }),
    field('CHAT_TOKEN', { category: 'messaging' }),
  ],
  pool: [
    { provider: 'maker', id: 'p1', index: 1, manual: true },
    { provider: 'maker', id: 'p2', index: 2, manual: false },
  ],
  accounts: [
    { id: 'maker', name: 'Maker', connected: true, inherited: false, canDisconnect: true, version: 'v' },
    { id: 'portal', name: 'Portal', connected: true, inherited: true, canDisconnect: false, version: 'v' },
  ],
}

test('one provider is one row, however it was set up, and Remove takes only what is saved here', () => {
  const rows = managedProviders(sources, { providers: { 'acme-ai': 'My Acme' } })
  assert.deepEqual(
    rows.map((row) => [row.id, row.name]),
    [
      ['maker', 'Maker'],
      ['moa', 'Mixture'],
      ['acme-ai', 'My Acme'],
      ['portal', 'Portal'],
      ['custom:studio', 'Studio box'],
    ],
  )
  const plan = Object.fromEntries(rows.map((row) => [row.id, removal(row)]))
  assert.deepEqual(
    [plan.maker?.keys, plan.maker?.pool.map((entry) => entry.id), plan.maker?.account?.id],
    [['MAKER_TOKEN'], ['p1'], 'maker'],
  )
  assert.equal(plan['custom:studio']?.endpoint?.id, 'studio')
  assert.deepEqual([plan.moa, plan.portal], [undefined, undefined])
  assert.deepEqual(removalCounts(rows), { providers: 3, kept: 2, keys: 3, accounts: 1, endpoints: 1 })
  assert.equal(removal({ ...rows[4], endpoint: endpoint('studio', 'model') }), undefined)
})

test('keys of similar names stay with their own provider, and a saved address goes with its key', () => {
  const rows = managedProviders(
    {
      ...sources,
      catalog: [],
      endpoints: [],
      pool: [],
      accounts: [],
      fields: [
        field('OPENCODE_ZEN_API_KEY'),
        field('OPENCODE_GO_API_KEY'),
        field('KIMI_API_KEY'),
        field('KIMI_CN_API_KEY'),
        field('KIMI_BASE_URL', { password: false }),
        field('ACME_ONE_KEY', { provider: 'acme-one', label: 'Acme' }),
        field('ACME_TWO_KEY', { provider: 'acme-two', label: 'Acme' }),
        field('DEEPSEEK_API_KEY', { present: false }),
        field('DEEPSEEK_BASE_URL', { present: false, password: false }),
        field('PORCUPINE_KEY'),
      ],
    },
    {},
  )
  assert.deepEqual(
    rows.map((row) => [row.id, row.keys]),
    [
      ['acme-one', ['ACME_ONE_KEY']],
      ['acme-two', ['ACME_TWO_KEY']],
      ['kimi-cn', ['KIMI_CN_API_KEY']],
      ['kimi', ['KIMI_API_KEY', 'KIMI_BASE_URL']],
      ['opencode-go', ['OPENCODE_GO_API_KEY']],
      ['opencode-zen', ['OPENCODE_ZEN_API_KEY']],
    ],
  )
})

test('several providers turn off and on without touching their models, and a removed one is forgotten', () => {
  const start = {
    hidden: ['maker::a'],
    models: { 'maker::a': 'Small', 'moa::mix': 'Blend' },
    providers: { maker: 'M' },
    extra: { maker: ['c'] },
    later: 1,
  }
  const off = turnProviders(start, ['maker', 'moa'], true)
  assert.deepEqual([providerOff(off, 'MAKER'), providerOff(off, 'moa')], [true, true])
  assert.deepEqual(turnProviders(off, ['maker', 'moa'], false).hidden, ['maker::a'])
  assert.deepEqual(forgetProvider(off, 'maker'), {
    providers: {},
    extra: {},
    models: { 'moa::mix': 'Blend' },
    hidden: ['moa::*'],
    later: 1,
  })
})

test('Subagents asks for the official plugin only while its modes are missing', () => {
  const routes = (available: boolean, extra = {}) =>
    ({
      backend: 'default',
      blocked: '',
      legacy: false,
      backends: ['model_map', 'profile_routes'].map((name) => ({ name, available })),
      ...extra,
    }) as unknown as Routes
  assert.equal(needsDelegationPlugin(routes(false)), true)
  assert.equal(needsDelegationPlugin(routes(true)), false)
  assert.equal(needsDelegationPlugin(routes(true, { backend: 'model_map', blocked: 'Not loaded.' })), true)
  assert.equal(needsDelegationPlugin(routes(false, { legacy: true })), false)
  const row = { name: 'advanced-delegation', key: 'catalog/advanced-delegation', enabled: false }
  assert.deepEqual(
    [delegationPlugin([]), delegationPlugin([row]), delegationPlugin([{ ...row, enabled: true }])],
    [{ kind: 'missing' }, { kind: 'off', key: row.key }, { kind: 'waiting' }],
  )
})

test('a key page is offered only for a plain https address', async () => {
  assert.equal(keyPage(' https://maker.example.com/keys '), 'https://maker.example.com/keys')
  for (const bad of [
    'http://maker.example.com',
    'https://me:pw@maker.example.com',
    'javascript:alert(1)',
    '',
    7,
  ])
    assert.equal(keyPage(bad), undefined)
  const { fields } = await remoteEnvironment(
    async () => ({
      MAKER_KEY: { is_set: false, provider: 'maker', url: 'https://maker.example.com/keys' },
      OTHER: { is_set: false, provider: '../x', url: 'file:///etc' },
    }),
    () => 'owner',
  )({ profile: 'otto' })
  assert.deepEqual(
    fields.map(({ provider, url }) => [provider, url]),
    [
      ['maker', 'https://maker.example.com/keys'],
      [undefined, undefined],
    ],
  )
})

test('the desktop themes are written to one fixed file, and only Hermes’s own yes counts', async () => {
  const add = async (reply: (q: HttpRequest) => Record<string, unknown>, text = 'theme()') => {
    const calls: HttpRequest[] = []
    const result = await addDesktopTheme(
      async (q) => {
        calls.push(q)
        return reply(q)
      },
      async () => text,
    )
    return { result, calls }
  }
  const good = await add(() => ({ ok: true }))
  assert.deepEqual(good.result, { added: true })
  assert.deepEqual(
    good.calls.map((q) => [q.path, q.body]),
    [
      ['/api/files/mkdir', { path: '~/.hermes/desktop-plugins/hermes-hq-theme' }],
      [
        '/api/fs/write-text',
        { path: '~/.hermes/desktop-plugins/hermes-hq-theme/plugin.js', content: 'theme()' },
      ],
    ],
  )
  assert.deepEqual((await add(() => ({}))).result, { added: false, status: -1 })
  const old = await add(() => {
    throw new GatewayHttpError(404)
  })
  assert.deepEqual([old.result, old.calls.length], [{ added: false, status: 404 }, 1])
  assert.deepEqual(
    (
      await add(() => {
        throw Error('offline')
      })
    ).result,
    { added: false, status: 0 },
  )
  await assert.rejects(
    add(() => ({ ok: true }), ' '),
    /missing/,
  )
  assert.match(desktopThemeFailure(500), /HTTP %@/)
})

test(
  'a chosen browser opens the page, and the default one takes over when it is gone',
  { skip: process.platform !== 'darwin' },
  async () => {
    const listed = readBrowsers(
      JSON.stringify([
        { id: 'com.example.fox', name: 'Fox\n' },
        { id: 'com.example.fox', name: 'Again' },
        { id: '-b bad', name: 'Bad' },
        { id: 'com.example.none' },
      ]),
    )
    assert.deepEqual(listed, [{ id: 'com.example.fox', name: 'Fox' }])
    assert.deepEqual(readBrowsers('not json'), [])
    const ran: string[][] = []
    const fell: string[] = []
    let gone = false
    const browsers = new LinkBrowsers(
      async (url) => {
        fell.push(url)
      },
      async (file, args) => {
        ran.push([file, ...args])
        if (gone) throw Error('gone')
        return ''
      },
    )
    await browsers.open('https://example.com/', 'com.example.fox')
    gone = true
    await browsers.open('https://example.com/a', 'com.example.fox')
    await browsers.open('https://example.com/b', '--args')
    await browsers.open('https://example.com/c')
    assert.deepEqual(ran, [
      ['/usr/bin/open', '-b', 'com.example.fox', 'https://example.com/'],
      ['/usr/bin/open', '-b', 'com.example.fox', 'https://example.com/a'],
    ])
    assert.deepEqual(fell, ['https://example.com/a', 'https://example.com/b', 'https://example.com/c'])
  },
)

test('Windows browsers come from the list of installed programs, without Internet Explorer or odd entries', () => {
  const row = (id: string, name: unknown, command: unknown) => ({ id, name, command })
  assert.deepEqual(
    readWindowsBrowsers(JSON.stringify([
      row('Example Fox-308046B0', 'Example Fox', '"C:\\Program Files\\Fox\\fox.exe"'),
      row('Example Fox-308046B0', 'Again', '"C:\\fox.exe"'),
      row('Plain', 'Plain', 'C:\\Program Files\\Plain\\plain.exe --open'),
      row('IEXPLORE.EXE', 'Internet Explorer', '"C:\\Program Files\\Internet Explorer\\iexplore.exe"'),
      row('Share', 'Share', '"\\\\server\\share\\x.exe"'),
      row('None', 'None', null),
      row('Nameless', null, '"C:\\x.exe"'),
    ])),
    [
      { id: 'Example Fox-308046B0', name: 'Example Fox', file: 'C:\\Program Files\\Fox\\fox.exe' },
      { id: 'Plain', name: 'Plain', file: 'C:\\Program Files\\Plain\\plain.exe' },
    ],
  )
  assert.deepEqual(readWindowsBrowsers('not json'), [])
})

test('on Windows a chosen browser gets the page, and the default one takes over when it is gone',
  { skip: process.platform !== 'win32' }, async () => {
    assert((await new LinkBrowsers(async () => {}).list()).length, 'Windows always has Edge')
    const ran: string[][] = []
    const fell: string[] = []
    let gone = false
    const browsers = new LinkBrowsers(async (url) => void fell.push(url), undefined, {
      read: async () => JSON.stringify([{ id: 'Fox', name: 'Fox', command: '"C:\\fox.exe"' }]),
      start: async (file, args) => {
        if (gone) throw Error('gone')
        ran.push([file, ...args])
      },
    })
    await browsers.open('https://example.com/', 'Fox')
    gone = true
    await browsers.open('https://example.com/a', 'Fox')
    await browsers.open('https://example.com/b', 'Missing')
    await browsers.open('mailto:someone', 'Fox')
    assert.deepEqual(ran, [['C:\\fox.exe', 'https://example.com/']])
    assert.deepEqual(fell, ['https://example.com/a', 'https://example.com/b', 'mailto:someone'])
  })
