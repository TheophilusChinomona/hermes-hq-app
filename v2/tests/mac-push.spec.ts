import { _electron as electron } from 'playwright'
import { createCipheriv, createHash, randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { mkdir, writeFile } from 'node:fs/promises'
import { expect, test } from './support/fixture'
import { settingsButton, settingsGateway, openSettingsResult } from './support/settings-gateway'
import { base } from './support/studio'
import { macFixture } from './support/mac-fixture'

test.skip(process.platform !== 'darwin', 'Mac Notification Center')
test.use({ withMacServices: true })
type Mock = typeof globalThis & {
  pushFixture: {
    permission: string
    requests: number
    registered: number
    unregistered: number
    receive: (raw: string) => void
  }
  pushCalls: string[]
  pushRecord: { account: string; seal: string }
}
function envelope(key: string, account: string) {
  const secret = Buffer.from(key, 'base64')
  const iv = randomBytes(12)
  const code = createCipheriv('aes-256-gcm', secret, iv)
  code.setAAD(Buffer.from('dispatch-push seal v1'))
  const message = JSON.stringify({
    dispatch: {
      kind: 'approval',
      account,
      profile: 'jasper',
      session: 'jasper-main',
      request: 'ignore',
      token: 'ignore',
    },
  })
  const box = Buffer.concat([iv, code.update(message), code.final(), code.getAuthTag()]).toString('base64')
  return { v: 1, kid: createHash('sha256').update(secret).digest('hex').slice(0, 16), box }
}

test('Mac push asks before sharing, respects category choices and opens a sealed alert only on its gateway', async ({
  hq,
}) => {
  const { app, page } = hq
  const actions = () => app.evaluate(() => (globalThis as Mock).pushCalls)
  await settingsGateway(
    hq,
    async (app) => {
      await app.evaluate(({}, base) => {
        const fixture = globalThis as Mock
        fixture.pushCalls = []
        fixture.pushFixture.permission = 'denied'
        const next = globalThis.fetch
        globalThis.fetch = async (input, init) => {
          const url = new URL(input instanceof Request ? input.url : input)
          const path = '/api/plugins/hermes-hq-push/'
          if (url.origin !== base || !url.pathname.startsWith(path)) return next(input, init)
          if (new Headers(init?.headers).get('authorization') !== 'Bearer fixture-access')
            return new Response(null, { status: 403 })
          const endpoint = url.pathname.slice(path.length)
          if (endpoint === 'status')
            return Response.json({ ok: true, seal: true, macPushTopics: ['com.hqbot.preview2.mac'] })
          if (!/^devices\/[a-f0-9-]{36}$/.test(endpoint)) return next(input, init)
          if (init?.method === 'PUT') {
            const body = JSON.parse(String(init.body))
            if (
              !body.macProfiles ||
              body.macProfiles.jasper !== 0 ||
              body.token !== 'b'.repeat(64) ||
              body.previews !== false ||
              body.topic !== 'com.hqbot.preview2.mac'
            )
              return new Response(null, { status: 400 })
            fixture.pushRecord = body
            fixture.pushCalls.push(body.kinds.approval ? 'enable' : 'mute approval')
          } else if (init?.method === 'DELETE') fixture.pushCalls.push('remove')
          return Response.json({ ok: true })
        }
      }, base)
    },
    async (remote) => {
      const toggle = remote.getByRole('switch', { name: 'Notify when closed' })
      const review = remote.getByRole('dialog', { name: 'Notify when closed' })
      const confirm = () => review.getByRole('button', { name: 'Enable push' }).click()
      await openSettingsResult(remote, 'Notifications')
      await expect(toggle).toHaveAttribute('aria-checked', 'false')
      await toggle.focus()
      await remote.keyboard.press('Space')
      await expect(review).toContainText('Studio')
      await expect(review.getByRole('button', { name: 'Cancel' })).toBeFocused()
      await remote.screenshot({ path: 'test-results/push-review-dark.png', scale: 'css' })
      await remote.keyboard.press('Escape')
      await expect(review).toBeHidden()
      expect(await app.evaluate(() => (globalThis as Mock).pushFixture.requests)).toBe(0)
      await toggle.click()
      await confirm()
      await expect(remote.getByRole('alert')).toContainText('System Settings')
      expect(await actions()).toEqual([])
      await app.evaluate(() => {
        ;(globalThis as Mock).pushFixture.permission = 'allowed'
      })
      await toggle.click()
      await confirm()
      await expect(toggle).toHaveAttribute('aria-checked', 'true')
      await expect.poll(actions).toEqual(['enable'])
      await expect(remote.locator('body')).not.toContainText('b'.repeat(64))
      const saved = await app.evaluate(() => {
        const { account, seal } = (globalThis as Mock).pushRecord
        return { account, seal }
      })
      const status = await remote.evaluate(() => window.hq.call('macPush', { action: 'status' }))
      expect(JSON.stringify(status)).not.toContain(saved.seal)
      expect(JSON.stringify(status)).not.toContain(saved.account)
      await remote.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
      await expect(remote.getByText(/Apple push is on/)).toBeVisible()
      await remote.screenshot({ path: 'test-results/push-enabled-light.png', scale: 'css' })
      await remote.keyboard.press('Escape')
      await settingsButton(remote, 'Show sidebar').click()
      await remote.getByTitle('Atlas', { exact: true }).click()
      await expect(remote.locator('.chat-title')).toContainText('Atlas')
      await page.locator('#composer').fill('Unrelated unsent draft')
      const receive = (account: string) =>
        app.evaluate(
          ({}, seal) =>
            (globalThis as Mock).pushFixture.receive(
              JSON.stringify({
                seal,
                at: Date.now(),
                identifier: 'fixture',
              }),
            ),
          envelope(saved.seal, account),
        )
      await receive('f'.repeat(64))
      await expect(remote.locator('.chat-title')).toContainText('Atlas')
      await receive(saved.account)
      await expect(remote.locator('.chat-title')).toContainText('Jasper')
      await expect(page.locator('#composer')).toHaveValue('Unrelated unsent draft')
      await settingsButton(remote, 'Settings').click()
      await settingsButton(remote, 'Settings navigation').click()
      await settingsButton(remote, 'Notifications').click()
      await remote.getByRole('switch', { name: 'Approval requests' }).click()
      await expect.poll(actions).toEqual(['enable', 'mute approval'])
      await toggle.click()
      await expect(toggle).toHaveAttribute('aria-checked', 'false')
      await expect.poll(actions).toEqual(['enable', 'mute approval', 'remove'])
      expect(await app.evaluate(() => (globalThis as Mock).pushFixture.unregistered)).toBe(1)
    },
  )
})

test('one switch covers a gateway whose window is closed and lists every gateway', async ({ hq }, info) => {
  const { app, page } = hq
  const calls = () => app.evaluate(() => (globalThis as Mock).pushCalls)
  await settingsGateway(
    hq,
    async (app) => {
      await app.evaluate(({}, base) => {
        const fixture = globalThis as Mock
        fixture.pushCalls = []
        const next = globalThis.fetch
        globalThis.fetch = async (input, init) => {
          const url = new URL(input instanceof Request ? input.url : input)
          if (url.origin !== base || !url.pathname.startsWith('/api/plugins/hermes-hq-push/'))
            return next(input, init)
          if (init?.method) fixture.pushCalls.push(init.method === 'GET' ? 'check' : init.method)
          return Response.json({ ok: true, seal: true, macPushTopics: ['com.hqbot.preview2.mac'] })
        }
      }, base)
    },
    async (remote) => {
      await openSettingsResult(remote, 'Notifications')
      await expect(remote.getByRole('switch', { name: 'Notify when closed' })).toBeEnabled()
      await remote.close()
      await page.bringToFront()
      await openSettingsResult(page, 'Notifications')
      const toggle = page.getByRole('switch', { name: 'Notify when closed' })
      const row = (name: string) =>
        page.locator('.row').filter({ has: page.getByText(name, { exact: true }) })
      await toggle.click()
      const review = page.getByRole('dialog', { name: 'Notify when closed' })
      await expect(review.getByRole('listitem')).toHaveText(['Local Hermes', 'Studio'])
      await page.screenshot({ path: info.outputPath('review.png'), scale: 'css' })
      // Other features read the add-on's status too. Nothing is registered before the review.
      expect(await calls()).toContain('check')
      expect(await calls()).not.toContain('PUT')
      await review.getByRole('button', { name: 'Enable push' }).click()
      await expect(toggle).toHaveAttribute('aria-checked', 'true')
      await expect(row('Studio')).toContainText('Sending alerts')
      await expect(row('Gateways sending alerts')).toContainText('of 2')
      expect((await calls()).filter((call) => call === 'PUT')).toHaveLength(1)
      for (const colorScheme of ['dark', 'light'] as const) {
        await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
        await row('Studio').scrollIntoViewIfNeeded()
        await page.screenshot({ path: info.outputPath(colorScheme + '.png'), scale: 'css' })
      }
      await toggle.click()
      await expect(toggle).toHaveAttribute('aria-checked', 'false')
      await expect(row('Studio')).toHaveCount(0)
      expect((await calls()).filter((call) => call === 'DELETE')).toHaveLength(1)
    },
  )
})

test('a sealed notification cold launch selects the original chat without answering or sending', async ({
  hq: { page, app, dir, server },
}) => {
  test.setTimeout(60000)
  const target = join(dir, 'push-restart')
  await mkdir(target)
  const home = join(dir, '.hermes')
  const account = createHash('sha256')
    .update(JSON.stringify(['local', home]))
    .digest('hex')
  const seal = randomBytes(32).toString('base64')
  const store = [
    {
      gateway: '',
      scope: account,
      profile: 'jasper',
      device: '1'.repeat(36),
      seal,
      enabled: true,
      topic: 'com.hqbot.preview2.mac',
      profiles: { jasper: 0 },
      generations: { jasper: '' },
      kinds: { turnDone: true, approval: true, input: false },
    },
  ]
  const protectedData = await app.evaluate(
    ({ safeStorage }, data) => safeStorage.encryptString(data).toString('base64'),
    JSON.stringify(store),
  )
  await writeFile(join(target, 'mac-push.bin'), Buffer.from(protectedData, 'base64'))
  const fixture = await macFixture(target)
  const boot = join(fixture, 'electron', 'push-boot.cjs')
  const launch = {
    identifier: 'test-id',
    actionIdentifier: 'com.apple.UNNotificationDefaultActionIdentifier',
    userInfo: { seal: envelope(seal, account) },
  }
  await writeFile(
    boot,
    [
      'const {app,Notification}=require("electron")',
      'Notification.prototype.show=function(){}',
      'const original=app.once.bind(app)',
      'const notice=' + JSON.stringify(launch),
      'app.once=(name,callback)=>name==="ready"?original(name,event=>callback(event,{...notice,date:Date.now()/1000})):original(name,callback)',
      'require("./main.cjs")',
    ].join('\n'),
  )
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    HQ_BOT_TEST_HOME: target,
    HQ_BOT_HERMES: join(dir, 'hermes'),
    HERMES_HOME: home,
    HERMES_HQ_PUSH_DATA_DIR: join(home, 'plugin-data', 'hermes-hq-push'),
    HERMES_KANBAN_HOME: home,
    HQ_BOT_NAME: 'Alex Morgan',
  }
  delete env.ELECTRON_RUN_AS_NODE
  await page.locator('#composer').fill('Keep this draft')
  const next = await electron.launch({
    args: ['--use-mock-keychain', boot],
    env: env as Record<string, string>,
    timeout: 18000,
  })
  try {
    const chat = await next.firstWindow()
    await expect(chat.locator('.chat-title')).toContainText('Jasper', { timeout: 15000 })
    await expect(page.locator('#composer')).toHaveValue('Keep this draft')
    expect(server.calls.filter((c) => ['approval.respond', 'prompt.submit'].includes(c.method))).toHaveLength(
      0,
    )
  } finally {
    await next.close()
  }
})
