import { test } from 'node:test'
import assert from 'node:assert/strict'
import { listings, marketCatalog, skillsInPage, type Listing } from '../electron/marketplace'
import {
  featuredPicks,
  hermesWords,
  installCommand,
  installNote,
  marketPage,
  nousSkills,
  platformWords,
  publisherCounts,
  qualityOfLife,
  readmeText,
  relatedListings,
  skillBody,
  skillFile,
  spotlight,
  splitDisclosure,
  starWords,
} from '../src/shared/market'
const skill = {
  name: 'Lighthouse',
  description: 'Check a page',
  source: 'NVIDIA',
  tags: ['lights'],
  installIdentifier: 'studio/lighthouse',
}
const plugin = {
  name: 'beacon',
  repo: 'https://github.com/studio/beacon',
  tier: 'verified',
  capabilities: { providesTools: ['pulse'], requiresEnv: ['BEACON_KEY'] },
}
test('Marketplace parses serialized chunks as data and rejects ambiguous catalog targets', () => {
  const record = JSON.stringify(skill)
  const html = [record.slice(0, 21), record.slice(21)]
    .map((c) => '<script>self.__next_f.push([1,' + JSON.stringify(c) + '])</script>')
    .join('')
  assert.deepEqual(skillsInPage(html), [skill])
  assert.equal(
    listings([skill, skill, { ...skill, source: 'Other', installIdentifier: 'example' }], 'Skill').length,
    1,
  )
  const entries = listings(
    [
      plugin,
      { ...plugin, name: 'x/y' },
      { ...plugin, name: 'no', repo: 'http://test.invalid' },
      { ...plugin, name: 'bad', repo: 'https://user:pass@example.test' },
    ],
    'Plugin',
  )
  assert.equal(entries.length, 1)
  assert.equal(entries[0].tier, 'Certified')
  assert.deepEqual(entries[0].requirements, ['BEACON_KEY'])
})
const known = new Set([
  'https://hermesagent.com',
  'https://nousresearch.github.io',
  'https://hermes-agent.nousresearch.com',
])
const moved = (location: string) => new Response(null, { status: 301, headers: { location } })
test('catalogs load from the current address, and the earlier one covers an outage', async (t) => {
  const seen: string[] = []
  let down = false
  t.mock.method(globalThis, 'fetch', async (raw: string) => {
    seen.push(raw)
    const url = new URL(raw)
    if (down && url.origin !== 'https://hermes-agent.nousresearch.com') throw Error('offline')
    if (url.pathname === '/marketplace') return new Response(JSON.stringify(skill))
    return Response.json([plugin])
  })
  assert.equal((await marketCatalog()({})).rows.length, 2)
  assert.deepEqual(seen.sort(), [
    'https://hermesagent.com/marketplace?kind=skills',
    'https://nousresearch.github.io/hermes-agent/docs/api/plugins.json',
  ])
  down = true
  const result = await marketCatalog()({})
  assert.equal(result.rows.length, 2)
  assert.deepEqual(result.unavailable, [])
})
test('redirects are followed only between the publisher addresses and never forever', async (t) => {
  const next = { location: 'https://nousresearch.github.io/hermes-agent/docs/api/new.json' }
  const seen: string[] = []
  t.mock.method(globalThis, 'fetch', async (raw: string) => {
    seen.push(raw)
    if (raw.includes('marketplace')) throw Error('offline')
    return raw.endsWith('/new.json') ? Response.json([plugin]) : moved(next.location)
  })
  assert.equal(
    (await marketCatalog()({})).rows.some((r) => r.kind === 'Plugin'),
    true,
  )
  for (const target of [
    'https://catalog.example.com/x',
    'http://hermesagent.com/x',
    'https://a:b@hermesagent.com/x',
    '',
  ]) {
    seen.length = 0
    next.location = target
    const result = await marketCatalog()({})
    assert.deepEqual(result.rows, [], target)
    assert.equal(result.unavailable.length, 2)
    assert.ok(
      seen.every((raw) => known.has(new URL(raw).origin) && raw.startsWith('https:')),
      target,
    )
  }
})
test('catalog caches are separate, refreshes coalesce and a failed refresh keeps the last good copy', async (t) => {
  let fail = false
  const request = t.mock.method(globalThis, 'fetch', async (raw: string, init: RequestInit) => {
    assert.ok(known.has(new URL(raw).origin), raw)
    assert.equal(init.credentials, 'omit')
    assert.equal(init.redirect, 'manual')
    if (fail) throw Error('offline')
    if (raw.includes('marketplace')) return new Response('<html></html>')
    return Response.json(raw.endsWith('plugins.json') ? [plugin] : [skill])
  })
  const catalog = marketCatalog()
  const [a, b] = await Promise.all([catalog({}), catalog({})])
  assert.equal(a.rows.length, 2)
  assert.equal(b.rows.length, 2)
  assert.equal(request.mock.calls.length, 4)
  await catalog({})
  assert.equal(request.mock.calls.length, 4)
  fail = true
  const last = await catalog({ refresh: true })
  assert.equal(last.unavailable.length, 2)
  assert.deepEqual(last.rows, a.rows)
})

const entry = (name: string, patch: object = {}) => ({
  name,
  repo: 'https://github.com/studio/' + name,
  tier: 'community',
  category: 'tools',
  maintainer: 'studio',
  ...patch,
})
const plugins = (...rows: object[]) => listings(rows, 'Plugin')
test('a listing keeps its version, needs and addresses, and drops ones this Mac may not read', () => {
  const [row, other] = plugins(
    entry('beacon', {
      version: '1.2.0',
      sha: 'b'.repeat(40),
      platforms: ['macos', 'linux'],
      requiresHermes: '>=0.21.3,<0.22',
      stars: 1799,
      category: 'web',
      capabilities: { requiresEnv: ['BEACON_KEY'] },
      docsUrl: 'https://example.com/docs',
      image: 'https://raw.githubusercontent.com/studio/beacon/a.png',
      readmeUrl: 'https://raw.githubusercontent.com/studio/beacon/README.md',
    }),
    entry('quiet', {
      sha: 'main',
      docsUrl: 'http://example.com',
      image: 'https://192.0.2.4/a.png',
      readmeUrl: 'https://raw.githubusercontent.com:8443/x',
    }),
  )
  assert.deepEqual(
    [row.version, row.sha, row.category, row.keys, row.docs],
    ['1.2.0', 'b'.repeat(40), 'Web & Browser', ['BEACON_KEY'], 'https://example.com/docs'],
  )
  assert.ok(row.image && row.readme)
  assert.deepEqual([other.sha, other.docs, other.image, other.readme], ['', '', '', ''])
  assert.equal(hermesWords(row.requiresHermes), '0.21.3 or newer, before 0.22')
  assert.equal(platformWords(row.platforms), 'macOS and Linux')
  assert.equal(platformWords([]), 'Every system Hermes runs on')
  assert.equal(installCommand(row), 'hermes plugins install beacon')
  assert.equal(installNote(row), 'It needs a key once it’s installed: BEACON_KEY.')
  assert.deepEqual([68262, 1799, 2000, 412].map(starWords), ['68k', '1.8k', '2k', '412'])
  assert.deepEqual(splitDisclosure('Plays music. Disclosure — sends titles.'), {
    about: 'Plays music.',
    disclosure: 'Sends titles.',
  })
})
test('a skill page has its command, website page and instructions', () => {
  const [row] = listings(
    [
      {
        ...skill,
        source: 'optional',
        slug: 'nous/finance/stocks',
        installIdentifier: 'official/finance/stocks',
      },
    ],
    'Skill',
  )
  assert.equal(installCommand(row), 'hermes skills install official/finance/stocks')
  assert.equal(
    marketPage(row),
    'https://hermes-agent.nousresearch.com/marketplace/skills/nous/finance/stocks',
  )
  assert.equal(
    row.readme,
    'https://raw.githubusercontent.com/NousResearch/hermes-agent/HEAD/optional-skills/finance/stocks/SKILL.md',
  )
  assert.equal(skillFile('studio/lighthouse'), '')
  assert.equal(skillFile('studio/../secrets/x'), '')
  assert.equal(skillBody('---\nname: Stocks\n---\n\nRead prices.'), 'Read prices.')
  assert.equal(
    readmeText('<p align="center"><b>Hi</b></p><!-- note -->\n`<b>` and\n```\n<div>\n```'),
    'Hi\n`<b>` and\n```\n<div>\n```',
  )
})
test('shelves pick what the website does', () => {
  const day = 86400000,
    now = Date.parse('2026-12-01')
  const rows = plugins(
    entry('a', { stars: 5 }),
    entry('b', { stars: 90, category: 'desktop' }),
    entry('c', { stars: 40, category: 'voice' }),
    entry('d', { featured: 2, stars: 900 }),
    entry('e', { featured: 1 }),
    entry('f', { maintainer: 'other', tier: 'official', stars: 1 }),
  )
  assert.deepEqual(
    qualityOfLife(rows).map((r) => r.name),
    ['b', 'a', 'f'],
  )
  const star = spotlight(rows)!
  assert.deepEqual([star.maker, star.picks.map((r) => r.name)], ['studio', ['d', 'b', 'c', 'a']])
  assert.equal(spotlight(rows.slice(-1)), undefined)
  const first = featuredPicks(rows, now).map((r) => r.name),
    next = featuredPicks(rows, now + 7 * day).map((r) => r.name)
  assert.deepEqual([...first].sort(), ['d', 'e'])
  assert.deepEqual(next, [...first].reverse())
  assert.deepEqual(
    featuredPicks(rows.slice(-1), now).map((r) => r.name),
    ['f'],
  )
  const { all, more } = relatedListings(rows, rows[0])
  assert.deepEqual([all.length, more.map((r) => r.name)], [5, ['b', 'c', 'd', 'e']])
})
test('skills are counted by publisher in the website’s order', () => {
  const rows: Listing[] = listings(
    ['OpenAI', 'NVIDIA', 'optional', 'NVIDIA'].map((source, i) => ({
      ...skill,
      source,
      installIdentifier: 'x/' + i,
    })),
    'Skill',
  )
  assert.deepEqual(publisherCounts([...rows, ...plugins(plugin)]), [
    ['optional', 1],
    ['NVIDIA', 2],
    ['OpenAI', 1],
  ])
  assert.equal(nousSkills(rows).length, 1)
})
test('the moved website is read at its new home, and a page is fetched by listing and never off its hosts', async (t) => {
  const png = Buffer.from('89504e470d0a1a0a0000000d', 'hex')
  const seen: string[] = []
  let hop = 'https://objects.githubusercontent.com/beacon.png'
  const listed = entry('beacon', {
    image: 'https://github.com/studio/beacon/raw/a.png',
    readmeUrl: 'https://raw.githubusercontent.com/studio/beacon/README.md',
  })
  t.mock.method(globalThis, 'fetch', async (raw: string, init: RequestInit) => {
    seen.push(raw)
    assert.equal(init.credentials, 'omit')
    const url = new URL(raw)
    if (url.hostname === 'hermes-agent.nousresearch.com') throw TypeError('unexpected redirect')
    if (raw === 'https://nousresearch.github.io/hermes-agent/docs/api/plugins.json')
      return Response.json([listed, entry('svg', { image: 'https://github.com/svg' })])
    if (url.hostname === 'hermesagent.com') return new Response(JSON.stringify(skill))
    assert.equal(init.redirect, 'manual')
    if (url.hostname === 'github.com')
      return url.pathname === '/svg'
        ? new Response('<svg/>')
        : new Response(null, { status: 302, headers: { location: hop } })
    if (raw === hop) return new Response(png)
    return new Response('# Beacon')
  })
  const market = marketCatalog()
  assert.equal(await market.readme({ kind: 'Plugin', identifier: 'beacon' }), '# Beacon')
  assert.equal(
    await market.picture({ kind: 'Plugin', identifier: 'beacon' }),
    'data:image/png;base64,' + png.toString('base64'),
  )
  assert.equal(await market.picture({ kind: 'Plugin', identifier: 'svg' }), '')
  hop = 'http://127.0.0.1/private'
  await assert.rejects(market.picture({ kind: 'Plugin', identifier: 'beacon' }))
  await assert.rejects(market.readme({ kind: 'Plugin', identifier: 'https://example.com' }), /no longer/)
  await assert.rejects(market.readme({ kind: 'Skill', identifier: 'studio/lighthouse' }), /nothing to read/)
  assert.ok(!seen.includes(hop) && !seen.some((url) => url.includes('example.com')))
})
test('a very long description keeps its paragraphs and the disclosure at its end', () => {
  const [row] = plugins(
    entry('long', { description: 'First.\r\n\n' + 'word '.repeat(5000) + '\nDisclosure — runs a lamp.' }),
  )
  assert.match(row.description, /^First\.\n\nword/)
  assert.equal(splitDisclosure(row.description).disclosure, 'Runs a lamp.')
})
