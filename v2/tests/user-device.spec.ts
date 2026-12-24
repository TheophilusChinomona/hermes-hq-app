import type { ElectronApplication, Page } from '@playwright/test'
import { expect, jasper, test, type Fixture } from './support/fixture'
import { openSettingsResult, settingsGateway } from './support/settings-gateway'

test.skip(process.platform !== 'darwin', 'Only a Mac can be used by a remote Bot')

type Answer = { result?: { denied?: boolean; grant?: string }; error?: { code: number } }
/** A Studio gateway that can use a person's own computer, and a Bot that asks to. */
function machine(studio: Fixture) {
  const answers = new Map<string, Answer>()
  const offers: ({ device_id: string } | null)[] = []
  const normal = studio.answer.bind(studio)
  studio.answer = (profile, method, params) => {
    if (method !== 'client.capabilities') return normal(profile, method, params)
    if ('device' in params) offers.push(params.device)
    return { device_bridge: true, device_bridge_profiles: true, device_bridge_connections: true }
  }
  studio.gateway.on('connection', (socket) => {
    socket.on('message', (data) => {
      const frame = JSON.parse(String(data))
      if (!frame.method && frame.id) answers.set(frame.id, frame)
    })
  })
  const send = (frame: object) => studio.sockets.get('jasper')!.send(JSON.stringify({ jsonrpc: '2.0', ...frame }))
  const sid = 'jasper-main'
  const device = () => offers.filter((offer) => !!offer).at(-1)!.device_id
  return {
    answers,
    offers,
    ask: (id: string) => send({
      id,
      method: 'device.authorize',
      params: { device_id: device(), session_id: sid, profile: 'jasper', tool: 'terminal', summary: 'Run a command', detail: 'ls ~/Desktop' },
    }),
    run: (id: string) => send({
      id,
      method: 'device.exec',
      params: { device_id: device(), session_id: sid, profile: 'jasper', grant: 'made-up', exec_id: id, command: 'true' },
    }),
    cancel: (id: string) => send({ method: 'event', params: { type: 'request.cancel', session_id: sid, payload: { id, method: 'device.authorize', reason: 'timeout' } } }),
  }
}
/** Answer the native question about the switch, and count how often it was asked. */
const reply = (app: ElectronApplication, button: 0 | 1) => app.evaluate(({ dialog }, value) => {
  const kept = globalThis as typeof globalThis & { deviceQuestions?: string[] }
  kept.deviceQuestions ??= []
  dialog.showMessageBoxSync = ((_win: unknown, options: Electron.MessageBoxSyncOptions) => {
    kept.deviceQuestions!.push(options.message)
    return value
  }) as typeof dialog.showMessageBoxSync
}, button)
const questions = (app: ElectronApplication) =>
  app.evaluate(() => (globalThis as typeof globalThis & { deviceQuestions?: string[] }).deviceQuestions ?? [])
const card = (page: Page) => page.getByRole('group', { name: 'Use of this Mac' })

test('a remote Bot asks once in its chat and has a switch', async ({ hq }) => {
  let bot!: ReturnType<typeof machine>
  await settingsGateway(
    hq,
    async (_app, studio) => { bot = machine(studio) },
    async (page) => {
      await expect.poll(() => bot.offers.length).toBeGreaterThan(0)
      bot.run('refused')
      await expect.poll(() => bot.answers.get('refused')?.error?.code).toBeTruthy()

      // A request that runs out takes its card away.
      bot.ask('late')
      await expect(card(page)).toContainText('Studio')
      bot.cancel('late')
      await expect(card(page)).toBeHidden()

      bot.ask('first')
      await expect(card(page)).toContainText('ls ~/Desktop')
      await expect(card(page)).toContainText('run commands, read and change files')
      // The answer is in view in the smallest window without scrolling the card.
      await expect(card(page).getByRole('button', { name: 'Allow', exact: true })).toBeInViewport({ ratio: 1 })
      await card(page).getByRole('button', { name: 'Allow', exact: true }).click()
      await expect.poll(() => bot.answers.get('first')?.result?.grant).toBeTruthy()
      await expect(card(page)).toBeHidden()

      await openSettingsResult(page, 'Tool rules')
      const toggle = page.getByRole('switch', { name: 'Run commands on this Mac' })
      await expect(toggle).toBeChecked()
      await toggle.click()
      await expect(toggle).not.toBeChecked()
      bot.ask('second')
      await expect.poll(() => bot.answers.get('second')?.result?.denied).toBe(true)

      // On asks in a native window. Cancel leaves the switch off.
      await reply(hq.app, 0)
      await toggle.click()
      await expect.poll(() => questions(hq.app)).toHaveLength(1)
      await expect(toggle).toBeEnabled()
      await expect(toggle).not.toBeChecked()
      await reply(hq.app, 1)
      await toggle.click()
      await expect(toggle).toBeChecked()
      const asked = await questions(hq.app)
      expect(asked).toHaveLength(2)
      expect(asked[1]).toMatch(/@jasper.* on Studio to use this Mac\?$/)
      bot.ask('third')
      await expect.poll(() => bot.answers.get('third')?.result?.grant).toBeTruthy()
    },
  )
})

test('a reload keeps this Mac on offer', async ({ hq }) => {
  let bot!: ReturnType<typeof machine>
  await settingsGateway(
    hq,
    async (_app, studio) => { bot = machine(studio) },
    async (page) => {
      await expect.poll(() => bot.offers.length).toBeGreaterThan(0)
      const shell = await hq.app.browserWindow(page)
      await shell.evaluate((win) => win.setSize(1200, 800))
      await shell.dispose()
      await page.waitForFunction(() => innerWidth === 1200)
      await page.reload()
      await jasper(page)
      await expect.poll(() => bot.offers.at(-1)?.device_id).toBeTruthy()
      bot.ask('after')
      await card(page).getByRole('button', { name: 'Allow', exact: true }).click()
      await expect.poll(() => bot.answers.get('after')?.result?.grant).toBeTruthy()
    },
  )
})

test('Don’t Allow is remembered', async ({ hq }) => {
  let bot!: ReturnType<typeof machine>
  await settingsGateway(
    hq,
    async (_app, studio) => { bot = machine(studio) },
    async (page) => {
      await expect.poll(() => bot.offers.length).toBeGreaterThan(0)
      bot.ask('first')
      await card(page).getByRole('button', { name: 'Don’t Allow' }).click()
      await expect.poll(() => bot.answers.get('first')?.result?.denied).toBe(true)
      bot.ask('second')
      await expect.poll(() => bot.answers.get('second')?.result?.denied).toBe(true)
      await expect(card(page)).toBeHidden()
    },
  )
})

test('a Bot on this Mac has no such switch', async ({ hq }) => {
  await openSettingsResult(hq.page, 'Tool rules')
  expect(await hq.page.evaluate(() => window.hq.call('userDevice', { profile: 'default', action: 'status' }))).toEqual({ offered: false })
  await expect(hq.page.getByText('Run commands on this Mac')).toBeHidden()
})
