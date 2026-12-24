import { expect, jasper, test } from './support/fixture'

const sid = 'jasper-main'
const link = 'https://accounts.example.com/connect?state=demo'
type Data = Record<string, unknown>
const target = (name: string, display: string, state: string, more: Data = {}) => ({
  name, display, kind: 'connector', action: 'connect', state, ...more,
})

test.describe('a Bot asks for an app', () => {
  test('one click signs in and the Bot continues by itself', async ({ hq: { page, server, app, resize } }, info) => {
    let seq = 0
    const answers: Data[] = []
    const original = server.answer.bind(server)
    server.answer = (profile, method, params) => {
      if (method === 'connection.respond' || method === 'connectors.connect') {
        answers.push(params)
        return { status: 'ok', settled: false }
      }
      if (method === 'connectors.operation.wake') return { status: 'ok' }
      return original(profile, method, params)
    }
    const push = (type: string, targets: Data[], more: Data = {}) =>
      server.send('jasper', sid, 'connection.' + type, {
        op_id: 'op-card', seq: ++seq, deadline_at: Date.now() / 1000 + 600, timeout_seconds: 600, targets, settled: false,
        owner: { type: 'session', session_id: sid }, ...more,
      })
    await app.evaluate(({ shell }) => {
      const links: string[] = []
      ;(globalThis as typeof globalThis & { signInLinks: string[] }).signInLinks = links
      shell.openExternal = async (url) => void links.push(url)
    })
    const links = () => app.evaluate(() => (globalThis as typeof globalThis & { signInLinks: string[] }).signInLinks.length)
    await jasper(page)
    await page.locator('#composer').fill('Keep this draft')
    const card = page.getByRole('group', { name: 'Connection request' })
    const button = (name: string) => card.getByRole('button', { name, exact: true })
    const shot = async (name: string) => {
      for (const theme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' })
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
        await page.screenshot({ path: info.outputPath(`${name}-${theme}.png`), scale: 'css' })
      }
    }

    // The link is ready when the card opens, but only a click opens it.
    push('request', [target('googlecalendar', 'Google Calendar', 'initiated', { connect_url: link })])
    await expect(card).toContainText('Connect Google Calendar')
    await expect(card).toContainText('Jasper needs this to continue.')
    await expect(card).toContainText('Via Nous')
    await shot('ask')
    expect(await links()).toBe(0)
    await button('Connect').click()
    await expect.poll(links).toBe(1)
    await expect(card).toContainText('Finish signing in to Google Calendar')
    await shot('waiting')
    await button('Open again').click()
    await expect.poll(links).toBe(2)
    push('update', [target('googlecalendar', 'Google Calendar', 'connected')], { settled: true })
    await expect(card).toHaveCount(0)
    await expect(page.getByText('Google Calendar connected', { exact: true })).toBeVisible()
    await expect(page.locator('#composer')).toHaveValue('Keep this draft')
    expect(server.calls.some((c) => c.method === 'prompt.submit')).toBe(false)

    // Several apps, an expired sign-in and a one-time setup share the card.
    seq = 0
    const several = [
      target('gmail', 'Gmail', 'initiated', { action: 'reconnect', connect_url: link + '2' }),
      target('github', 'GitHub', 'pending', {
        kind: 'mcp', action: 'install', required_env: [{ name: 'GITHUB_TOKEN', prompt: 'Access token', required: true, secret: true, default: '' }],
      }),
    ]
    server.send('jasper', sid, 'connection.request', {
      op_id: 'op-two', seq: 1, deadline_at: Date.now() / 1000 + 600, timeout_seconds: 600, targets: several,
    })
    await expect(card).toContainText('Jasper needs 2 apps for this')
    await expect(card).toContainText('Your sign-in expired.')
    await shot('several')
    await button('Set up').click()
    await card.getByLabel('Access token').fill('demo-token')
    await resize(520, 500)
    await shot('setup')
    expect(await card.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    await card.locator('form').getByRole('button', { name: 'Install' }).or(card.locator('form').getByRole('button', { name: 'Connect' })).click()
    await expect.poll(() => answers.at(-1)?.result).toEqual({
      targets: [{ name: 'github', status: 'approved', env: { GITHUB_TOKEN: 'demo-token' } }],
    })
    // The sign-in link that follows the person's own click opens by itself.
    const before = await links()
    server.send('jasper', sid, 'connection.update', {
      op_id: 'op-two', seq: 2, deadline_at: Date.now() / 1000 + 600, settled: false, owner: { type: 'session', session_id: sid },
      targets: [several[0], { ...several[1], state: 'initiated', required_env: null, connect_url: link + '3' }],
    })
    await expect.poll(links).toBe(before + 1)
    server.send('jasper', sid, 'connection.update', {
      op_id: 'op-two', seq: 3, deadline_at: Date.now() / 1000 + 600, settled: false, owner: { type: 'session', session_id: sid },
      targets: [several[0], { ...several[1], state: 'failed', detail: 'GitHub did not accept that token.', required_env: null }],
    })
    await expect(card).toContainText('GitHub did not accept that token.')
    await shot('failed')
    await button('Try again').click()
    await expect.poll(() => answers.at(-1)?.connectors).toEqual(['github'])
    await button('Continue without them').click()
    await expect.poll(() => answers.at(-1)?.result).toEqual({ settled_by: 'continue' })
  })

  test('a sign-in link in a reply becomes a card that tells the Bot to carry on', async ({ hq: { page, server, app } }, info) => {
    await app.evaluate(({ shell }) => { shell.openExternal = async () => {} })
    await jasper(page)
    await page.locator('#composer').fill('Keep this draft')
    server.complete('jasper', 'I can add that once Notion is connected. [Connect Notion](https://connect.composio.dev/link/lk_demo)')
    const card = page.getByRole('group', { name: 'Connection request' })
    await expect(card).toContainText('Connect Notion')
    await expect(card).toContainText('Via Composio')
    await expect(card.getByRole('button', { name: 'I’m done' })).toHaveCount(0)
    await page.screenshot({ path: info.outputPath('link-ask.png'), scale: 'css' })
    await card.getByRole('button', { name: 'Connect', exact: true }).click()
    await expect(card).toContainText('Finish signing in to Notion')
    expect(server.calls.some((c) => c.method === 'prompt.submit')).toBe(false)
    await page.screenshot({ path: info.outputPath('link-waiting.png'), scale: 'css' })
    await card.getByRole('button', { name: 'I’m done' }).click()
    await expect.poll(() => server.calls.filter((c) => c.method === 'prompt.submit').length).toBe(1)
    await expect(card).toHaveCount(0)
    await expect(page.locator('#composer')).toHaveValue('Keep this draft')
  })
})
