import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test, jasper } from './support/fixture'
test.skip(process.platform === 'linux', 'Cloud management in the Mac and Windows apps')
async function openCloud(app: ElectronApplication, page: Page, management = false, inline = false) {
  await jasper(page)
  await page.locator('#composer').fill('An unsent local draft')
  await app.evaluate(({ shell, BrowserWindow }, manage) => {
    const net = globalThis.fetch
    const board = {
      id: 'bot1', name: 'Marble', status: 'sleeping', disk_gb: 20, disk_options: [20, 40, 80],
      size: { key: 'small', cpus: 2, memoryMb: 2048 },
      env: { DEMO: 'server-only' } as Record<string, string>,
      version: '1.0', team: false, dashboardUrl: 'https://studio.agents.nousresearch.com',
    }
    const events: string[] = []
    Object.assign(globalThis, { cloudEvents: events })
    if (manage) {
      const load = BrowserWindow.prototype.loadURL
      BrowserWindow.prototype.loadURL = function (url, options) {
        if (url !== 'https://desk.agents.nousresearch.com/work') throw Error('Unexpected window')
        events.push('desktop')
        const { protocol } = this.webContents.session
        if (!protocol.isProtocolHandled('https')) {
          protocol.handle('https', (request) => {
            if (request.url !== 'https://desk.agents.nousresearch.com/work')
              return new Response('Forbidden', { status: 403 })
            return new Response('<h1>Fixture hosted desktop</h1>', {
              headers: { 'content-type': 'text/html; charset=utf-8' },
            })
          })
        }
        return load.call(this, url, options)
      }
    }
    let created = manage ? 'Marble' : '',
      account = 0
    shell.openExternal = async (raw) => {
      const url = new URL(raw)
      if (manage && ['https://portal.nousresearch.com/billing','https://portal.nousresearch.com/agents'].includes(raw)) {
        events.push(url.pathname)
        return
      }
      if (
        url.origin !== 'https://portal.nousresearch.com' ||
        url.pathname !== '/oauth/authorize' ||
        url.searchParams.get('code_challenge_method') !== 'S256'
      )
        throw Error()
      const callback = new URL(url.searchParams.get('redirect_uri')!)
      if (callback.hostname !== '127.0.0.1') throw Error()
      callback.searchParams.set('state', url.searchParams.get('state')!)
      callback.searchParams.set('code', 'synthetic-code')
      await net(callback.href)
    }
    globalThis.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input)
      if (manage && url.href === board.dashboardUrl + '/api/status')
        return Response.json({ webapp_url: 'https://desk.agents.nousresearch.com/work' })
      if (url.origin !== 'https://portal.nousresearch.com') throw Error()
      if (url.pathname === '/api/oauth/register') return Response.json({ client_id: 'demo-client' })
      if (url.pathname === '/api/oauth/token') {
        account++
        return Response.json({
          access_token: 'fixture-private-' + account,
          refresh_token: 'fixture-refresh',
          expires_in: 3600,
        })
      }
      if (
        url.pathname !== '/mcp' ||
        new Headers(init?.headers).get('authorization') !== 'Bearer fixture-private-' + account
      )
        throw Error()
      const { id, method, params } = JSON.parse(String(init?.body))
      const respond = (result: unknown) =>
        Response.json({ jsonrpc: '2.0', id, result }, { headers: { 'mcp-session-id': 'client-' + account } })
      if (method === 'initialize') return respond({ protocolVersion: '2025-06-18' })
      if (method === 'notifications/initialized') return new Response(null, { status: 202 })
      if (method === 'tools/list')
        return respond({
          tools: [
            { name: 'team_gateway', inputSchema: { properties: { action: { enum: ['status'] }, id: { type: 'string' } } } },
            {
              name: 'agents',
              inputSchema: {
                properties: { action: { enum: ['list', 'cost_estimate'] }, id: { type: 'string' } },
              },
            },
            {
              name: 'agent',
              inputSchema: {
                properties: {
                  action: { enum: ['create', 'start', 'resize', 'stop', 'restart', 'rename', 'update_env', 'update_image', 'set_feature', 'grow_disk', 'destroy'] },
                  disk_gb: { type: 'integer', enum: [20, 40, 60] },
                  enabled: { type: 'boolean' },
                  version: { type: 'string', enum: ['1.0', '1.1'] },
                  id: { type: 'string' },
                  name: { type: 'string', maxLength: 24 },
                  size: { type: 'string', enum: ['small', 'large'], default: 'small' },
                },
              },
            },
          ],
        })
      if (method !== 'tools/call') throw Error()
      const answer = (structuredContent: unknown) => respond({ structuredContent })
      const args = params.arguments
      if (params.name === 'team_gateway' && args.id === board.id && args.action === 'status')
        return answer({ team_gateway: { enabled: board.team, platforms: board.team ? ['Signal'] : [] } })
      if (params.name === 'agents') {
        if (params.arguments.action === 'cost_estimate') return answer({ monthly: 1.5 })
        return answer({
          org_name: 'Studio ' + account,
          balance_usd: '21.25',
          agents:
            created && account === 1
              ? manage ? [board] : [
                  {
                    id: 'bot1',
                    name: created,
                    env: { DEMO: 'server-only' },
                    size: { key: 'small', cpus: 2, memoryMb: 2048 },
                    status: 'running',
                    dashboardUrl: 'https://studio.agents.nousresearch.com',
                  },
                ]
              : [],
        })
      }
      if (
        params.arguments.action === 'create' &&
        params.arguments.name === 'Marble' &&
        !created &&
        params.arguments.size === 'small'
      ) {
        created = 'Marble'
        return answer({ id: 'bot1', name: created })
      }
      if (manage && account === 1 && created && params.name === 'agent' && args.id === board.id) {
        switch (args.action) {
          case 'start': case 'restart': board.status = 'running'; break
          case 'stop': board.status = 'stopped'; break
          case 'rename': board.name = args.name; break
          case 'resize': board.size.key = args.size; break
          case 'grow_disk': board.disk_gb = args.disk_gb; break
          case 'update_image': board.version = args.version; break
          case 'set_feature':
            if (args.feature_key !== 'relay') throw Error('Incorrect feature')
            board.team = args.enabled; break
          case 'update_env':
            if (args.deleted_keys?.[0] === 'LOCAL_ONLY') delete board.env.LOCAL_ONLY
            else if (args.env?.LOCAL_ONLY === 'fictional-sample') board.env.LOCAL_ONLY = args.env.LOCAL_ONLY
            else throw Error('Incorrect environment request')
            break
          case 'destroy': created = ''; break
          default: throw Error('Unexpected action')
        }
        events.push(args.action)
        return answer({ accepted: true })
      }
      throw Error('Unexpected action')
    }
  }, management)
  if (inline) {
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.getByRole('dialog', {name:'Settings'}).getByRole('button',{name:'General',exact:true}).click()
    await page.locator('.gateway-directory').getByRole('button', { name: /^Hermes Cloud/ }).click()
  } else {
    await page.getByRole('button', { name: 'More', exact: true }).click()
    await page.getByRole('button', { name: 'Gateways', exact: true }).click()
    await page.getByRole('button', { name: /^Hermes Cloud/ }).click()
  }
  const panel = page.locator('.cloud-dialog')
  await panel.getByRole('button', { name: 'Sign in with Nous' }).press('Enter')
  await expect(panel).toContainText('Studio 1')
  return panel
}
test('Escape during the initial Cloud check returns to the gateway button and preserves the draft', async ({
  hq: { app, page },
}) => {
  const panel = await openCloud(app, page)
  await panel.getByRole('button', { name: 'Done' }).click()
  await page.keyboard.press('Escape')
  // Hold just the next Cloud read until dismissal, independent of network timing.
  await app.evaluate(() => {
    const net = globalThis.fetch
    globalThis.fetch = async (input, init) => {
      if (!String(init?.body).includes('tools/call')) return net(input, init)
      globalThis.fetch = net
      const signal = init!.signal!
      signal.throwIfAborted()
      return new Promise<Response>((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      })
    }
  })
  const trigger = page.locator('.side-footer').getByRole('button', { name: /Switch gateway/ })
  await trigger.press('Enter')
  await page.getByRole('menuitem', { name: 'Hermes Cloud' }).press('Enter')
  await expect(panel.getByRole('status')).toContainText('Checking Hermes Cloud')
  await expect(panel.getByRole('button', { name: 'Sign in with Nous' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
  await expect(trigger).toBeFocused()
  await expect(page.locator('#composer')).toHaveValue('An unsent local draft')
})

test('Cloud sign-in, review and refresh use the authorized account without sharing gateway drafts', async ({
  hq: { app, page, resize },
}) => {
  const panel = await openCloud(app, page)
  await resize(520, 500)
  await panel.getByRole('button', { name: 'Create agent' }).click()
  await panel.getByLabel('Name', { exact: true }).fill('Marble')
  await panel.getByRole('button', { name: 'Review change' }).click()
  await expect(panel).toContainText('$21.25')
  const approve = panel.getByRole('button', { name: 'Confirm create agent' })
  await expect(approve).toBeDisabled()
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    expect(
      await panel.locator('.dialog-body').evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1)
  }
  await panel.getByLabel(/I reviewed the cost/).press('Space')
  await approve.press('Enter')
  // A finished agent goes straight to its sign-in. Stopping that leaves the agent and its details.
  await expect(panel).toContainText('Building Marble')
  await expect(panel.locator('.step-list li[data-state="active"]')).toContainText('Sign you in')
  await panel.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(panel.getByRole('alert')).toHaveText('Sign-in cancelled.')
  await expect(panel.getByRole('button', { name: 'Try Again' })).toBeVisible()
  await panel.getByRole('button', { name: 'Show your agents' }).click()
  await expect(panel).toContainText('2 CPUs')
  await expect(panel).toContainText('$1.5 per month')
  await expect(panel).not.toContainText(/fixture-private|server-only/)
  await panel.getByRole('button', { name: 'Delete agent' }).click()
  await panel.getByRole('button', { name: 'Review change' }).click()
  await expect(panel.getByRole('button', { name: 'Confirm delete agent' })).toBeDisabled()
  await panel.getByLabel('Type Marble to delete this agent').fill('Another')
  await expect(panel.getByRole('button', { name: 'Confirm delete agent' })).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(panel).toContainText('Agent details')
  await page.keyboard.press('Escape')
  await panel.getByRole('button', { name: 'Switch Cloud account' }).click()
  await expect(panel).toContainText('Studio 2')
  await expect(panel).not.toContainText('Marble')
  await panel.getByRole('button', { name: /Sign out of Hermes Cloud/ }).click()
  await expect(panel.getByRole('button', { name: 'Sign in with Nous' })).toBeVisible()
  await panel.getByRole('button', { name: 'Done' }).click()
  await page.keyboard.press('Escape')
  await expect(page.locator('#composer')).toHaveValue('An unsent local draft')
})

test('Cloud wake, hosted Desktop, compute, storage, team and lifecycle changes stay on the reviewed agent', async ({
  hq: { app, page, resize },
}, info) => {
  const panel = await openCloud(app, page, true)
  const button = (name: string) => panel.getByRole('button', { name, exact: true })
  const events = () => app.evaluate(() => (globalThis as typeof globalThis & { cloudEvents: string[] }).cloudEvents)
  const desktopAction = panel.getByRole('button', { name: /^Open hosted Desktop\b/ })
  await panel.getByRole('button', { name: /Marble/ }).click()
  await expect(desktopAction).toHaveCount(0)
  await expect(button('Connect to HQ')).toHaveCount(0)
  await expect(button('Stop agent')).toHaveCount(0)
  await expect(panel).toContainText('$1.5 per month')
  const review = async (label: string, options: { paid?: boolean; name?: string } = {}) => {
    await button('Review change').press('Enter')
    const confirm = button('Confirm ' + label.toLowerCase())
    await expect(confirm).toBeVisible()
    await expect(panel).not.toContainText(/server-only|fictional-sample|fixture-private/)
    if (options.paid) {
      await expect(confirm).toBeDisabled()
      await panel.getByLabel(/I reviewed the cost/).press('Space')
    }
    if (options.name) {
      await expect(confirm).toBeDisabled()
      await panel.getByLabel(/to delete this agent/).fill(options.name)
    }
    await confirm.press('Enter')
    await expect(panel).toContainText('Request accepted.')
  }
  await button('Start agent').click()
  await review('Start agent', { paid: true })
  await expect(button('Connect to HQ')).toBeEnabled()
  await expect(button('Start agent')).toHaveCount(0)
  const shown = app.waitForEvent('window')
  await expect(desktopAction).toContainText('until you sign out')
  await desktopAction.click()
  const desktop = await shown
  await expect(desktop.getByRole('heading')).toHaveText('Fixture hosted desktop')
  expect(await desktop.evaluate(() => ['hq','process','require'].filter(key => key in window))).toEqual([])
  expect(await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find(w => w.webContents.getURL() === 'https://desk.agents.nousresearch.com/work')!
    return BrowserWindow.getAllWindows().every(w => w === win || w.webContents.session !== win.webContents.session)
  })).toBe(true)
  await desktopAction.click()
  await expect.poll(events).toEqual(['start','desktop'])
  await page.bringToFront()
  await panel.getByRole('button', { name: /^Copy bots here/ }).click()
  await expect(panel).toContainText('Connect this hosted agent to HQ first')
  await button('Back').click()
  await resize(520, 500)
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await button('Change compute').click()
  await panel.getByRole('radio', { name: 'Large', exact: true }).check({ force: true })
  await review('Change compute', { paid: true })
  await expect(panel).toContainText('large')
  await button('Grow storage').click()
  const disk = panel.getByRole('combobox',{name:'Disk GB',exact:true})
  await expect(disk.locator('option')).toHaveText(['Choose…', '40'])
  await disk.selectOption('40')
  await review('Grow storage', { paid: true })
  await expect(panel).toContainText('40 GB storage')
  await expect(button('Grow storage')).toHaveCount(0)
  await button('Team Gateway').click()
  await expect(panel.getByRole('combobox',{name:'Team Gateway',exact:true})).toHaveValue('true')
  await review('Team Gateway')
  await expect(panel).toContainText('On · Signal')
  await page.screenshot({path: info.outputPath('cloud-management.png')})
  await button('Environment variables').click()
  await panel.getByLabel('Variable', {exact:true}).fill('LOCAL_ONLY')
  await panel.getByLabel('Value', {exact:true}).fill('fictional-sample')
  await review('Environment variables')
  await button('Environment variables').click()
  await panel.getByRole('combobox',{name:'Operation',exact:true}).selectOption('Remove')
  await panel.getByRole('combobox',{name:'Variable',exact:true}).selectOption('LOCAL_ONLY')
  await expect(panel.getByLabel('Value', {exact:true})).toHaveCount(0)
  await review('Environment variables')
  await button('Environment variables').click()
  await expect(panel).not.toContainText('LOCAL_ONLY')
  await button('Back').click()
  await button('Update Hermes').click()
  await panel.getByRole('combobox',{name:'Version',exact:true}).selectOption('1.1')
  await review('Update Hermes')
  await expect(panel).toContainText('1.1')
  await button('Rename agent').click()
  await panel.getByLabel('Name', {exact:true}).fill('Elm')
  await review('Rename agent')
  await expect(panel).toContainText('Elm')
  await button('Restart agent').click()
  await review('Restart agent')
  await button('Stop agent').click()
  await review('Stop agent')
  await expect(button('Start agent')).toBeVisible()
  await expect.poll(() => desktop.isClosed()).toBe(true)
  await panel.getByRole('button', {name: /Billing and spending/}).click()
  await button('Agents and team settings').click()
  await button('Delete agent').click()
  await review('Delete agent', { name: 'Elm' })
  await expect(panel).toContainText('No agents on this Cloud account.')
  await button('Switch Cloud account').click()
  await expect(panel).toContainText('Studio 2')
  expect(await events()).toEqual(['start', 'desktop', 'resize','grow_disk','set_feature','update_env','update_env','update_image','rename','restart','stop','/billing','/agents','destroy'])
})

test('Back and other clicks work while Hermes Cloud checks a starting agent in the background', async ({ hq: { app, page } }) => {
  test.setTimeout(90000)
  const panel = await openCloud(app, page, true)
  const button = (name: string) => panel.getByRole('button', { name, exact: true })
  await app.evaluate(() => {
    const g = globalThis as typeof globalThis & { slow?: boolean; inflight: number }
    const net = globalThis.fetch
    g.inflight = 0
    globalThis.fetch = async (input, init) => {
      const r = await net(input, init)
      if (!String(init?.body).includes('tools/call')) return r
      const text = (await r.text()).replaceAll('"status":"running"', '"status":"starting"')
      if (g.slow) {
        g.inflight++
        await new Promise((done) => setTimeout(done, 2500))
        g.inflight--
      }
      return new Response(text, { status: r.status, headers: r.headers })
    }
  })
  const slow = (on: boolean) => app.evaluate((_, on) => { (globalThis as never as { slow: boolean }).slow = on }, on)
  const checking = () => expect.poll(() => app.evaluate(() => (globalThis as never as { inflight: number }).inflight),
    { timeout: 15000, intervals: [50] }).toBeGreaterThan(0)
  await panel.getByRole('button', { name: /Marble/ }).click()
  await button('Start agent').click()
  await button('Review change').click()
  await panel.getByLabel(/I reviewed the cost/).press('Space')
  await slow(true)
  await button('Confirm start agent').click()
  await expect(panel).toContainText('Request accepted.', { timeout: 20000 })
  await checking()
  await expect(panel.locator('.gateway-wait')).toHaveCount(0)
  await panel.getByRole('button', { name: /^Refresh/ }).click()
  await expect.soft(panel.locator('.gateway-wait')).toBeVisible({ timeout: 1500 })
  await expect(panel.locator('.gateway-wait')).toHaveCount(0, { timeout: 20000 })
  await checking()
  await button('Back').click()
  await expect(button('Done')).toBeVisible({ timeout: 2000 })
})

test('Cloud can be reviewed inside General and returns to the original draft',async({hq:{app,page}})=>{
  const panel=await openCloud(app,page,false,true)
  await expect(panel).toHaveClass(/cloud-inline/)
  await expect(page.getByRole('dialog')).toHaveCount(1)
  await panel.getByRole('button',{name:'Done',exact:true}).click()
  await expect(panel).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.locator('#composer')).toHaveValue('An unsent local draft')
})

test('Agent Size from a Hermes Cloud Bot opens that agent, ready to change its compute', async ({ hq: { app, page, server } }) => {
  server.display.installed = false
  const panel = await openCloud(app, page, true)
  await panel.getByRole('button', { name: 'Done' }).click()
  await page.keyboard.press('Escape')
  await app.evaluate(({ ipcMain, BrowserWindow }) => {
    type Handler = (event: unknown, key: string, payload: unknown) => Promise<unknown>
    const handler = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })._invokeHandlers.get('hq:call')!
    BrowserWindow.getAllWindows()[0].webContents.ipc.handle('hq:call', async (event, key: string, payload: unknown) => {
      const answer = await handler(event, key, payload)
      return key === 'host' ? { ...(answer as object), cloudAgent: 'studio.agents.nousresearch.com' } : answer
    })
  })
  await page.reload()
  await jasper(page)
  await page.locator('.computer-card').click()
  await page.getByRole('button', { name: 'Agent Size…' }).click()
  await expect(panel).toContainText('Agent details')
  await expect(panel.getByRole('heading', { name: 'Marble' })).toBeVisible()
  await expect(panel.getByRole('button', { name: 'Change compute' })).toBeVisible()
  // Back shows the list and doesn't jump forward again.
  await panel.getByRole('button', { name: 'Back', exact: true }).click()
  await expect(panel.getByRole('button', { name: /^Marble/ })).toBeVisible()
})

test('agent sizes compare what they include and cost, and a new agent’s progress is there after closing', async ({ hq: { app, page, resize } }, info) => {
  test.setTimeout(90000)
  const panel = await openCloud(app, page)
  await app.evaluate(() => {
    const demo = globalThis as typeof globalThis & { building: string; signIns: number }
    demo.building = 'provisioning'
    demo.signIns = 0
    const next = globalThis.fetch
    globalThis.fetch = async (input, init) => {
      const url = String(input instanceof Request ? input.url : input)
      if (url.startsWith('https://studio.agents.nousresearch.com')) { demo.signIns++; throw Error('starting') }
      const body = typeof init?.body === 'string' ? init.body.replace('"size":"pro"', '"size":"small"') : init?.body
      const reply = await next(input, { ...init, body })
      if (!String(init?.body).includes('tools/')) return reply
      const text = (await reply.text()).replace('["small","large"],"default":"small"', '["standard","pro","max"],"default":"standard"')
        .replaceAll('"status":"running"', '"status":"' + demo.building + '"')
      return new Response(text, { status: reply.status, headers: reply.headers })
    }
  })
  await panel.getByRole('button', { name: /^Refresh/ }).click()
  await panel.getByRole('button', { name: 'Create agent' }).click()
  const max = panel.locator('.cloud-sizes label', { hasText: 'Max' })
  await expect(max).toContainText('8 GB · 4 CPUs · 100 GB disk')
  await expect(max).toContainText('Screen')
  await expect(max).toContainText('$2.50 a day while it runs$0.50 a day while stopped')
  await expect(panel.getByRole('radio', { name: 'Standard' })).toBeChecked()
  for (const [width, scheme] of [[1440, 'light'], [520, 'dark']] as const) {
    await resize(width, width === 520 ? 500 : 910)
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' })
    expect(await panel.locator('.dialog-body').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThan(2)
    await page.screenshot({ path: info.outputPath('sizes-' + scheme + '.png') })
  }
  await panel.getByRole('radio', { name: 'Standard' }).press('ArrowRight')
  await expect(panel.getByRole('radio', { name: 'Pro' })).toBeChecked()
  await panel.getByLabel('Name', { exact: true }).fill('Marble')
  await panel.getByRole('button', { name: 'Review change' }).click()
  await expect(panel).toContainText('About $1.08 a day while it runs.')
  await panel.getByLabel(/I reviewed the cost/).press('Space')
  await panel.getByRole('button', { name: 'Confirm create agent' }).click()
  await expect(panel.locator('.step-list li[data-state="active"]')).toContainText('Nous is getting a machine ready')
  await page.screenshot({ path: info.outputPath('building.png') })
  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
  await page.getByRole('dialog', { name: 'Gateways' }).getByRole('button', { name: /^Hermes Cloud/ }).click()
  await expect(panel).toContainText('Building Marble')
  const signIns = () => app.evaluate(() => (globalThis as typeof globalThis & { signIns: number }).signIns)
  expect(await signIns()).toBe(0)
  await app.evaluate(() => { (globalThis as typeof globalThis & { building: string }).building = 'running' })
  await expect(panel.locator('.step-list li[data-state="active"]')).toContainText('Sign you in', { timeout: 15000 })
  await expect.poll(signIns).toBeGreaterThan(0)
})
