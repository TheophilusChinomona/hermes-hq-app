import test from 'node:test'
import assert from 'node:assert/strict'
import { LinkWallet } from '../electron/linkWallet'
import { McpAccounts } from '../electron/mcpAccounts'
import { mcpCallback } from '../electron/mcpCallback'
import { allowsRead } from '../src/shared/readOnly'
test('MCP relay is bound to the exact callback, rejects wrong and duplicate states, consumes one reply', async (t) => {
  const received: unknown[] = []
  const listener = await mcpCallback(0, (answer) => received.push(answer))
  t.after(() => listener.close())
  assert.throws(() => listener.bind('https://demo.test/authorize?redirect_uri=wrong&state=sample'))
  listener.bind(
    'https://demo.test/authorize?state=sample&redirect_uri=' + encodeURIComponent(listener.redirect),
  )
  for (const query of [
    '?code=a',
    '?state=other&code=x',
    '?state=sample&state=sample&code=x',
    '?code=a&error=no&state=sample',
    '?state=sample&code=a&code=b',
  ]) {
    const r = await fetch(listener.redirect + query)
    assert.equal(r.status, 400)
  }
  assert.deepEqual(received, [])
  const r = await fetch(listener.redirect + '?code=a&state=sample&iss=studio')
  assert.equal(r.status, 200)
  assert.deepEqual(received, [{ state: 'sample', code: 'a', iss: 'studio' }])
  await assert.rejects(fetch(listener.redirect + '?code=a&state=sample'))
})
test('MCP browser handoff cancels at the owning gateway, rejects an unreviewed server and exposes no provider credentials', async (t) => {
  const calls: string[] = []
  let redirect = '',
    url = 'https://garden.example.test',
    profile = 'jasper'
  const accounts = new McpAccounts(
    async (bot, method, body) => {
      assert.equal(bot, profile)
      calls.push(method)
      if (method === 'mcp.servers.list')
        return {
          servers: [
            { name: 'garden', url, source: 'config', auth: 'oauth', enabled: true, tokens: 'hidden-token' },
            { name: 'shop', url, source: 'config' },
          ],
        }
      if (method === 'mcp.servers.oauth.start') {
        redirect = String(body.client_redirect_uri)
        return {
          session_id: 'hidden-session',
          auth_url:
            'https://login.example.test/?state=hidden-state&redirect_uri=' + encodeURIComponent(redirect),
        }
      }
      if (method === 'mcp.servers.oauth.cancel') return { ok: true }
      throw Error(method)
    },
    async () => {
      throw Error()
    },
    (owner) => owner,
    async () => {},
  )
  t.after(() => accounts.clear())
  const index = (await accounts.run({ profile, action: 'list' })).index!
  assert.ok(index.servers.every((s) => !s.shop))
  await assert.rejects(accounts.run({ profile, action: 'shop', revision: index.revision }))
  const q = { profile, action: 'start', name: 'garden', revision: index.revision } as const
  url = 'https://new.test'
  await assert.rejects(accounts.run(q), /changed/)
  url = 'https://garden.example.test'
  const login = (await accounts.run(q)).login!
  assert.doesNotMatch(JSON.stringify([index, login]), /hidden-/)
  await assert.rejects(
    accounts.run({ profile: 'other', action: 'open', ticket: login.ticket, host: login.host }),
  )
  await accounts.run({ profile, action: 'cancel', ticket: login.ticket })
  assert.equal(calls.at(-1), 'mcp.servers.oauth.cancel')
  await assert.rejects(fetch(redirect))
  assert.equal(allowsRead('mcpAccounts', q), false)
})
test('Link only opens verified link.com pages, limits card data and refuses stale wallet changes', async () => {
  let url = 'https://link.com.attacker.test/step',
    card = 'private-id'
  const opened: string[] = []
  const wallet = new LinkWallet(
    async (q) => {
      assert.equal(q.profile, 'default')
      if (q.path.endsWith('add-card')) return { url }
      return {
        supported: true,
        authenticated: true,
        cards: [{ id: card, brand: 'visa', last4: '0001', number: 'private-number' }, { last4: '123456789' }],
      }
    },
    () => 'gateway',
    async (page) => {
      opened.push(page)
    },
  )
  const data = (await wallet.run({ action: 'status' })).wallet!
  assert.equal(data.cards.length, 1)
  assert.doesNotMatch(JSON.stringify(data), /private-/)
  const q = { action: 'manage', revision: data.revision } as const
  await assert.rejects(wallet.run(q))
  url = 'https://app.link.com/settings/payment-methods'
  await wallet.run(q)
  assert.deepEqual(opened, [url])
  card = 'other'
  await assert.rejects(wallet.run({ action: 'disconnect', revision: data.revision }), /changed/)
  assert.equal(allowsRead('linkWallet', q), false)
})
