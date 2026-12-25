import { expect, jasper, test } from './support/fixture'

test.use({ withAgent: true })

for (const [name, status, offered] of [
  ['is not installed', { supported: false }, false],
  ['is not connected', { supported: true, connected: false, move: true, password: true }, false],
  ['cannot move logins', { supported: true, connected: true, move: false, password: true }, false],
  ['cannot be reached', undefined, false],
  ['can move the login', { supported: true, connected: true, ours: true, move: true, password: true }, true],
] as const) {
  test('a login request offers 1Password only when it can help: it ' + name, async ({ hq: { app, page, server } }) => {
    await app.evaluate((_, status) => {
      const next = globalThis.fetch
      ;(globalThis as any).managerReads = []
      globalThis.fetch = async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input)
        if (!url.pathname.startsWith('/api/plugins/hermes-hq-push/vault/onepassword'))
          return next(input, init)
        ;(globalThis as any).managerReads.push([init?.method ?? 'GET', url.pathname, url.searchParams.get('profile')])
        return status ? Response.json(status) : new Response(null, { status: 404 })
      }
    }, status)
    await jasper(page)
    server.sockets.get('jasper')!.send(JSON.stringify({
      jsonrpc: '2.0', id: 'login', method: 'vault.save_login',
      params: { session_id: 'jasper-main', site: 'studio.example', origin: 'https://studio.example' },
    }))
    const card = page.getByRole('group', { name: 'Hermes request' })
    await expect(card.getByLabel('Login name')).toBeVisible()
    const link = card.getByRole('button', { name: 'Move login in 1Password…' })
    if (!offered) await expect(link).toHaveCount(0, { timeout: 1000 })
    const reads = () => app.evaluate(() => (globalThis as any).managerReads)
    await expect.poll(reads).toEqual([['GET', '/api/plugins/hermes-hq-push/vault/onepassword', 'jasper']])
    if (offered) await expect(link).toBeVisible()
    else {
      await page.waitForTimeout(300)
      await expect(link).toHaveCount(0)
    }
    // The ordinary fields stay usable and a failed check is not an error for the person.
    await expect(card.getByLabel('Login name')).toBeEditable()
    await expect(page.getByText(/could not|cannot complete|did not accept/i)).toHaveCount(0)
  })
}
