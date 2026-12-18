import { _electron as electron } from 'playwright'
import { join } from 'node:path'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { expect, test } from './support/fixture'
import { macFixture } from './support/mac-fixture'

test.skip(process.platform !== 'darwin', 'Mac Notification Center')

test('a simulated cold notification launch restores its original chat after startup without an approval or send', async ({
  hq: { app, page, server, dir },
}) => {
  await app.evaluate(({ Notification }) => {
    Notification.isSupported = () => true
    Notification.prototype.show = function () {
      Object.assign(globalThis, { noticeIdentifier: this.id })
    }
    Notification.prototype.close = function () {
      this.emit('close')
    }
  })
  await page.locator('#composer').fill('Unrelated unsent text')
  await page.evaluate(() =>
    window.hq.call('notify', {
      profile: 'jasper',
      sid: 'jasper-main',
      category: 'approvals',
      eventId: 'request:example:1',
      title: 'Jasper',
      detail: 'Review only in the app.',
    }),
  )
  const key = await app.evaluate(() => (globalThis as { noticeIdentifier?: string }).noticeIdentifier)
  expect(key).toMatch(/^hq\.notice\.[a-f0-9-]{36}$/)
  const file = 'notification-routes.bin'
  const target = join(dir, 'restart')
  await mkdir(target)
  expect((await readFile(join(dir, file))).includes('jasper')).toBe(false)
  await copyFile(join(dir, file), join(target, file))
  const fixture = await macFixture(target)
  // Supply exactly the launch information macOS would provide on 'ready'
  // inside this isolated fixture. Never change system notification settings.
  const boot = join(fixture, 'electron', 'boot.cjs')
  await writeFile(
    boot,
    `
    const {app,Notification}=require('electron')
    Notification.prototype.show=function(){}
    const original=app.once.bind(app)
    app.once=function(name,callback){
      if(name!=='ready')return original(name,callback)
      return original(name,event=>callback(event,{identifier:${JSON.stringify(key)},actionIdentifier:'fixture.action'}))
    }
    require('./main.cjs')
  `,
  )
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    HQ_BOT_TEST_HOME: target,
    HQ_BOT_HERMES: join(dir, 'hermes'),
    HQ_BOT_NAME: 'Alex Morgan',
    HERMES_HOME: join(dir, '.hermes'),
    HERMES_HQ_PUSH_DATA_DIR: join(dir, '.hermes', 'plugin-data', 'hermes-hq-push'),
    HERMES_KANBAN_HOME: join(dir, '.hermes'),
  }
  delete env.ELECTRON_RUN_AS_NODE
  const next = await electron.launch({
    args: ['--use-mock-keychain', boot],
    env: env as Record<string, string>,
    timeout: 18000,
  })
  try {
    const chat = await next.firstWindow()
    await expect(chat.locator('.chat-title')).toContainText('Jasper', { timeout: 15000 })
    await expect(chat.locator('#composer')).toHaveValue('')
    await expect(page.locator('#composer')).toHaveValue('Unrelated unsent text')
    expect(
      server.calls.filter((c) => c.method === 'approval.respond' || c.method === 'prompt.submit'),
    ).toHaveLength(0)
    await expect(readFile(join(target, file))).rejects.toMatchObject({ code: 'ENOENT' })
  } finally {
    await next.close()
  }
})
