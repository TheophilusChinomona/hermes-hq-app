// An isolated local server and a loopback-only Studio fixture share profile and session names.
// replay.py supplies a separate temporary app home and the development Electron build.
import { join } from 'node:path'
import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import type { Notification as Alert } from 'electron'
import { test, expect, jasper, Fixture } from './support/fixture'
import { installStudio, base } from './support/studio'

test.use({ withWorkspace: true, withAgent: true })
type TestHost = typeof globalThis & { studioAttempts: number; accountAlerts: Alert[]; deniedStudio?: number }
const localText = 'Draft for the local client'
const remoteText = 'Draft for Studio only'
const sid = 'jasper-main'
const transfers = (fixture: Fixture) =>
  fixture.calls.filter((c) => ['prompt.submit', 'file.attach', 'image.attach_bytes'].includes(c.method))
const idOf = (page: Page) =>
  page.evaluate(async () => (await window.hq.call('gatewayList', undefined)).active)
const useGateway = (page: Page, id: string) => page.evaluate((id) => window.hq.call('gatewayUse', { id }), id)
const activeFiles = (page: Page) =>
  page.evaluate(async () =>
    (await window.hq.call('draftIndex', undefined)).flatMap((d) => d.labels.map((f) => f.name)),
  )
async function paste(page: Page, name: string, body: string) {
  await page.locator('#composer').evaluate(
    (el, { name, body }) => {
      const files = new DataTransfer()
      files.items.add(new File([body], name, { type: 'text/plain' }))
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: files, bubbles: true, cancelable: true }))
    },
    { name, body },
  )
  await expect.poll(() => activeFiles(page)).toEqual([name])
}
async function openStudio(app: ElectronApplication, local: Page, studio: Fixture) {
  await installStudio(app, studio)
  await app.evaluate(() => {
    ;(globalThis as TestHost).studioAttempts = 1
  })
  await jasper(local)
  await local.locator('#composer').fill(localText)
  await local.evaluate((address) => window.hq.call('gatewayAdd', { address, name: 'Studio' }), base)
  await expect.poll(() => app.windows().length).toBe(2)
  const remote = app.windows().find((w) => w !== local)!
  await jasper(remote)
  expect(await idOf(local)).toBe('')
  expect(await idOf(remote)).toBeTruthy()
  await expect(remote.locator('#composer')).toHaveValue('')
  await remote.locator('#composer').fill(remoteText)
  return remote
}
function finish(studio: Fixture) {
  for (const socket of studio.gateway.clients) socket.terminate()
  studio.gateway.close()
}

test('a gateway switch during upload never transfers the attachment or alert to the namesake chat', async ({
  hq: { app, page, server },
}) => {
  const studio = new Fixture()
  let complete!: (v: unknown) => void
  const paused = new Promise((resolve) => {
    complete = resolve
  })
  const answer = studio.answer.bind(studio)
  const response = {
    attached: true,
    path: '/Studio/files/only-studio.txt',
    ref_text: '@file:/Studio/files/only-studio.txt',
  }
  studio.answer = (profile, method, args) =>
    method === 'file.attach' ? paused : answer(profile, method, args)
  try {
    const remote = await openStudio(app, page, studio)
    const id = await idOf(remote)
    await paste(page, 'only-local.txt', 'Private local sample')
    await paste(remote, 'only-studio.txt', 'Private remote sample')
    await remote.getByRole('button', { name: 'Send message', exact: true }).click()
    await expect.poll(() => transfers(studio).map((c) => c.method)).toEqual(['file.attach'])
    await useGateway(remote, '')
    await expect(page.locator('#composer')).toHaveValue(localText)
    expect(await activeFiles(page)).toEqual(['only-local.txt'])
    expect(transfers(server)).toEqual([])
    complete(response)
    await expect.poll(() => transfers(studio).map((c) => c.method)).toEqual(['file.attach', 'prompt.submit'])
    const [upload, request] = transfers(studio)
    expect(upload.profile).toBe('jasper')
    expect(upload.params.session_id).toBe(sid)
    expect(upload.params.path).toBeUndefined()
    expect(upload.params.name).toBe('only-studio.txt')
    expect(Buffer.from(upload.params.data_url.split(',')[1], 'base64').toString()).toBe(
      'Private remote sample',
    )
    expect(request.profile).toBe('jasper')
    expect(request.params.session_id).toBe(sid)
    expect(request.params.text).toContain(remoteText)
    expect(request.params.text).toContain(response.path)
    expect(JSON.stringify(transfers(studio))).not.toContain('only-local.txt')
    await expect(remote.locator('.message').last()).toContainText('Received')
    // A notification for the same session ID in the background account must
    // navigate its own window, without ever entering macOS Notification Center.
    await app.evaluate(({ Notification }) => {
      const host = globalThis as TestHost
      host.accountAlerts = []
      Notification.isSupported = () => true
      Notification.prototype.show = function () {
        host.accountAlerts.push(this)
      }
      Notification.prototype.close = function () {
        this.emit('close')
      }
    })
    await remote.getByTitle('Scout', { exact: true }).click()
    await expect(remote.locator('.chat-title')).toContainText('Scout')
    await useGateway(remote, '')
    await page.getByTitle('Atlas', { exact: true }).click()
    await expect(page.locator('.chat-title')).toContainText('Atlas')
    await remote.evaluate(
      (sid) =>
        window.hq.call('notify', {
          sid,
          profile: 'jasper',
          title: 'Studio fixture',
          detail: 'Review the selected conversation',
          category: 'replies',
          eventId: 'shared-event',
        }),
      sid,
    )
    expect(
      await app.evaluate(() => {
        const a = (globalThis as TestHost).accountAlerts
        a.find((n) => n.title === 'Studio fixture')?.emit('click')
        return a.map((n) => n.title)
      }),
    ).toContain('Studio fixture')
    await expect(remote.locator('.chat-title')).toContainText('Jasper')
    expect(await idOf(remote)).toBe(id)
    await expect(page.locator('.chat-title')).toContainText('Atlas')
    await page.getByTitle('Jasper', { exact: true }).click()
    await expect(page.locator('#composer')).toHaveValue(localText)
    expect(await activeFiles(page)).toEqual(['only-local.txt'])
    expect(transfers(server)).toEqual([])
    expect(transfers(studio)).toHaveLength(2)
    const localCalls = JSON.stringify(server.calls)
    for (const remoteValue of ['fixture-access', 'fixture-refresh', 'only-studio.txt', remoteText])
      expect(localCalls).not.toContain(remoteValue)
    for (const localValue of ['only-local.txt', localText])
      expect(JSON.stringify(studio.calls)).not.toContain(localValue)
  } finally {
    complete(response)
    finish(studio)
  }
})

// These four tools now have gateway adapters. Give them distinctive results
// only on the selected remote Bot, so falling back to local data fails the check.
async function installStudioSettings(app: ElectronApplication) {
  await app.evaluate((_, base) => {
    const previous = globalThis.fetch
    const replies = new Map<string, unknown>([
      ['/api/pairing', { pending: [], approved: [{ platform: 'slack', user_id: 'studio-member' }] }],
      ['/api/messaging/platforms', { platforms: [{ id: 'slack', name: 'Studio messages' }] }],
      ['/api/webhooks', { enabled: true, subscriptions: [{ name: 'studio-news' }] }],
      ['/api/env', { STUDIO_EXAMPLE: { is_set: true, value: 'masked-studio-example' } }],
    ])
    globalThis.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input)
      if (url.origin !== base || !replies.has(url.pathname)) return previous(input, init)
      if (url.searchParams.get('profile') !== 'jasper' || (init?.method || 'GET') !== 'GET')
        return new Response(null, { status: 403 })
      return Response.json(replies.get(url.pathname))
    }
  }, base)
}

async function expectScopedTools(remote: Page) {
  const blocked = await remote.evaluate(async () => {
    const scope = { profile: 'jasper' }
    const checks = [
      window.hq.call('tasks', scope),
      window.hq.call('agentBoard', scope),
      window.hq.call('agentMemory', scope),
      window.hq.call('agentConfig', scope),
      window.hq.call('agentAdvanced', { ...scope, key: 'fallback_providers' }),
      window.hq.call('agentUsage', { ...scope, days: 1 }),
      window.hq.call('gatewayInfo', scope),
      window.hq.call('agentCommands', scope),
    ]
    return Promise.all(
      checks.map((p) =>
        p.then(
          () => false,
          (e) => String(e).includes('This tool requires a local Hermes installation.'),
        ),
      ),
    )
  })
  expect(blocked).toEqual(Array(8).fill(true))
  const [pairing, channels, hooks, environment] = await remote.evaluate(() => {
    const scope = { profile: 'jasper' }
    return Promise.all([
      window.hq.call('agentPairing', scope),
      window.hq.call('agentChannels', scope),
      window.hq.call('agentWebhooks', scope),
      window.hq.call('agentKeys', scope),
    ])
  })
  expect(pairing.items).toMatchObject([{ user: 'studio-member' }])
  expect(channels.items).toMatchObject([{ name: 'Studio messages' }])
  expect(hooks.items).toMatchObject([{ name: 'studio-news' }])
  expect(environment.fields).toMatchObject([{ key: 'STUDIO_EXAMPLE', present: true }])
  expect(JSON.stringify(environment)).not.toContain('masked-studio-example')
}
test('a read-only remote window blocks writes even when the local namesake can send', async ({
  hq: { app, page, server },
}) => {
  const studio = new Fixture()
  try {
    const remote = await openStudio(app, page, studio)
    await installStudioSettings(app)
    await expectScopedTools(remote)
    await remote.evaluate(() => window.hq.call('gatewayReadOnly', { enabled: true }))
    await remote.reload()
    await expect(remote.locator('#composer')).toHaveValue(remoteText)
    await expect(remote.getByRole('button', { name: 'Send message', exact: true })).toBeDisabled()
    await expectScopedTools(remote)
    const blocked = await remote.evaluate(() =>
      Promise.all(
        [
          window.hq.call('edit', { profile: 'jasper', changes: { name: 'Blocked' } }),
          window.hq.call('send', {
            profile: 'jasper',
            sid: 'jasper-main',
            id: 'blocked',
            text: 'Must not arrive',
            files: [],
          }),
          window.hq.rpc('jasper', 'session.interrupt', {
            session_id: 'jasper-main',
            execution_generation: 1,
          }),
          window.hq.call('taskListCreate', { profile: 'jasper', name: 'Blocked', rev: 1 }),
          window.hq.call('agentPairing', {
            profile: 'jasper',
            edit: { action: 'revoke', id: 'fixture', confirm: 'studio-member' },
          }),
          window.hq.call('agentChannels', {
            profile: 'jasper',
            edit: {
              id: 'slack',
              revision: 'fixture',
              enabled: false,
              changes: {},
              remove: [],
              confirm: 'slack',
            },
          }),
          window.hq.call('agentWebhooks', {
            profile: 'jasper',
            edit: { action: 'disable', name: 'studio-news', revision: 'fixture', confirm: 'studio-news' },
          }),
          window.hq.call('agentKeys', {
            profile: 'jasper',
            edit: { action: 'save', key: 'STUDIO_EXAMPLE', revision: 'fixture', value: 'blocked' },
          }),
        ].map((p) =>
          p.then(
            () => false,
            (e) =>
              String(e).includes('Read-only gateway')
                ? 'read-only'
                : String(e).includes('This tool requires a local Hermes installation.')
                  ? 'local only'
                  : 'unexpected error',
          ),
        ),
      ),
    )
    expect(blocked).toEqual([
      'read-only',
      'read-only',
      'read-only',
      'local only',
      'read-only',
      'read-only',
      'read-only',
      'read-only',
    ])
    await useGateway(remote, '')
    await page.locator('#composer').press('Enter')
    await expect.poll(() => transfers(server).length).toBe(1)
    expect(transfers(server)[0].params.text).toBe(localText)
    expect(
      studio.calls.filter((c) =>
        ['prompt.submit', 'session.interrupt', 'profiles.configure'].includes(c.method),
      ),
    ).toEqual([])
    await expect(remote.locator('#composer')).toHaveValue(remoteText)
  } finally {
    finish(studio)
  }
})

test('cold restart offline, revoked Studio access and reconnect keep separate drafts and file grants', async ({
  hq: { app, page, server, dir },
}) => {
  test.setTimeout(110000)
  const studio = new Fixture(),
    afterRestart = new Fixture()
  let next: ElectronApplication | undefined
  try {
    const remote = await openStudio(app, page, studio)
    const id = await idOf(remote)
    await paste(remote, 'only-studio.txt', 'Sample for Studio')
    await paste(page, 'only-local.txt', 'Sample for this Mac')
    for (const w of [page, remote]) {
      await expect
        .poll(() => w.evaluate(async () => (await window.hq.call('recentChats', undefined))?.selected))
        .toBe('jasper::')
    }
    await useGateway(remote, '')
    await app.close()
    server.offline = true
    const home = join(dir, '.hermes')
    next = await electron.launch({
      args: ['--use-mock-keychain', process.cwd()],
      env: {
        PATH: process.env.PATH || '/usr/bin:/bin',
        HOME: dir,
        TMPDIR: dir,
        HQ_BOT_TEST_HOME: dir,
        HQ_BOT_HERMES: join(dir, 'hermes'),
        HQ_BOT_WORKSPACE_FIXTURE: '1',
        HQ_BOT_NAME: 'Alex Morgan',
        HERMES_HOME: home,
        HERMES_KANBAN_HOME: home,
        HERMES_HQ_PUSH_DATA_DIR: join(home, 'plugin-data', 'hermes-hq-push'),
      },
    })
    await next.evaluate(({ Notification }) => {
      Notification.prototype.show = () => {}
    })
    const fresh = await next.firstWindow()
    await expect(fresh.locator('.cached-chat')).toContainText('Last saved')
    await expect(fresh.locator('#composer')).toHaveValue(localText)
    expect(await idOf(fresh)).toBe('')
    // The account can show its saved conversation offline, but the path
    // grants require a verified profile before the attachments can reopen.
    expect(await activeFiles(fresh)).toEqual([])
    await fresh.locator('#composer').press('Enter')
    expect(transfers(server)).toEqual([])
    server.offline = false
    await fresh.locator('.offline-toast').click()
    await expect(fresh.locator('.cached-chat')).toHaveCount(0)
    await expect(fresh.locator('#composer')).toHaveValue(localText)
    await expect.poll(() => activeFiles(fresh)).toEqual(['only-local.txt'])
    await installStudio(next, afterRestart)
    await next.evaluate(({}, base) => {
      const host = globalThis as TestHost
      host.deniedStudio = 0
      const normal = globalThis.fetch
      globalThis.fetch = async (input, init) => {
        const u = new URL(input instanceof Request ? input.url : input)
        if (u.origin !== base) throw Error('Unexpected destination')
        if (host.deniedStudio !== undefined) {
          host.deniedStudio++
          return new Response(null, { status: 401 })
        }
        return normal(input, init)
      }
    }, base)
    await useGateway(fresh, id)
    await expect.poll(() => next!.windows().length).toBe(2)
    const revoked = next.windows().find((w) => w !== fresh)!
    await expect.poll(() => next!.evaluate(() => (globalThis as TestHost).deniedStudio)).toBeGreaterThan(0)
    expect(await idOf(revoked)).toBe(id)
    expect(await activeFiles(revoked)).toEqual([])
    await expect(revoked.locator('body')).not.toContainText('only-local.txt')
    await expect(fresh.locator('#composer')).toHaveValue(localText)
    expect(
      await revoked.evaluate(() => window.hq.call('restoreFiles', { profile: 'jasper', key: 'jasper::' })),
    ).toEqual([])
    expect(transfers(server)).toEqual([])
    expect(transfers(afterRestart)).toEqual([])
    // Restore the synthetic provider with the same account and go through sign-in again.
    await revoked.close()
    await next.evaluate(() => {
      const host = globalThis as TestHost
      delete host.deniedStudio
      host.studioAttempts = 1
    })
    await fresh.evaluate((address) => window.hq.call('gatewayAdd', { address, name: 'Studio' }), base)
    await expect.poll(() => next!.windows().length).toBe(2)
    const restored = next.windows().find((w) => w !== fresh)!
    await expect(restored.locator('#composer')).toHaveValue(remoteText)
    expect(await idOf(restored)).toBe(id)
    await expect.poll(() => activeFiles(restored)).toEqual(['only-studio.txt'])
    expect(await activeFiles(fresh)).toEqual(['only-local.txt'])
    await expect(restored.locator('.attachment-tray')).toContainText('only-studio.txt')
    await expect(fresh.locator('.attachment-tray')).toContainText('only-local.txt')
    expect(transfers(afterRestart)).toEqual([])
    expect(transfers(server)).toEqual([])
    const localCalls = JSON.stringify(server.calls)
    for (const remoteValue of ['fixture-access', 'fixture-refresh', 'only-studio.txt', remoteText])
      expect(localCalls).not.toContain(remoteValue)
    for (const localValue of ['only-local.txt', localText])
      expect(JSON.stringify(studio.calls)).not.toContain(localValue)
  } finally {
    if (next) await next.close()
    finish(studio)
    finish(afterRestart)
  }
})
