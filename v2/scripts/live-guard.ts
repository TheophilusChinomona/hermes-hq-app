/**
 * The only supported way to send a message to a real Bot from a desktop test.
 *
 * The check runs in HQ's main process, where every send passes. A selector or
 * a caught error in a test script cannot route around it. Everything that is
 * not a known read is refused. One send is allowed at a time, for one exact
 * text, after the gateway, Bot and conversation are proven again. The first
 * refused send stops the run for good.
 */
import { build } from 'esbuild'
import { _electron as electron, type ElectronApplication, type Page } from 'playwright'
import { fileURLToPath } from 'node:url'

export type LiveTarget = {
  /** Saved gateway id. The empty id is this computer's own Hermes. */
  gateway: string
  /** authority_gateway_id, the stable identity of the installation that answers. */
  install: string
  profile: string
  /** Exact display name. A renamed Bot must be confirmed again. */
  name: string
  /** Exact id of the Bot's main conversation. */
  session: string
}
export type GuardReport = {
  stopped?: string
  permit?: 'armed' | 'checking' | 'sent' | 'delivered'
  sent: { profile: string; sid: string }[]
  refused: { action: string; profile?: string; sid?: string }[]
}
export class LiveStop extends Error {}

const proveKey = 'hqLiveGuard:prove'

export function checkTarget(target: LiveTarget) {
  for (const key of ['install', 'profile', 'name', 'session'] as const)
    if (typeof target[key] !== 'string' || !target[key].trim()) throw new LiveStop(`Name the exact ${key}. There is no default.`)
  if (typeof target.gateway !== 'string') throw new LiveStop('Name the exact gateway. There is no default.')
  if (target.profile === 'default') throw new LiveStop('The main Bot is never a test target.')
}

async function readPolicy() {
  // Reuse the app's own fail-closed read-only policy, not a second list.
  const result = await build({
    stdin: {
      contents: "export { allowsRead, allowsQuery } from './readOnly'",
      resolveDir: fileURLToPath(new URL('../src/shared', import.meta.url)),
      loader: 'ts',
    },
    bundle: true, format: 'iife', globalName: 'policy', platform: 'neutral', write: false,
  })
  return result.outputFiles[0].text
}

export async function installGuard(app: ElectronApplication, target: LiveTarget) {
  checkTarget(target)
  await app.evaluate(async ({ ipcMain }, { policySource, target, proveKey }) => {
    type Handler = (event: unknown, ...args: any[]) => unknown
    type State = { stopped?: string; permit?: { text: string; until: number; status: string }; sent: any[]; refused: any[] }
    const scope = globalThis as typeof globalThis & { hqLiveGuard?: State }
    if (scope.hqLiveGuard) throw Error('The live guard is already installed.')
    const handlers = (ipcMain as unknown as { _invokeHandlers?: Map<string, Handler> })._invokeHandlers
    // Playwright can connect while HQ is still starting. Take the boundary as
    // soon as it exists, before a window can use it.
    for (const until = Date.now() + 20000; handlers && !(handlers.has('hq:call') && handlers.has('hq:rpc') && handlers.has('hq:drop')) && Date.now() < until;)
      await new Promise((done) => setTimeout(done, 2))
    const call = handlers?.get('hq:call'), rpc = handlers?.get('hq:rpc'), win = handlers?.get('hq:window')
    if (!handlers || !call || !rpc) throw Error('HQ’s message boundary was not found.')
    const policy = new Function(policySource + ';return policy')()
    const state: State = (scope.hqLiveGuard = { sent: [], refused: [] })
    // Reads in the app's policy that still change the connection, local
    // recovery state or another program. A test never needs them.
    const never = new Set(['gatewayUse', 'gatewayAdd', 'gatewayRemove', 'gatewayRename', 'gatewayReadOnly', 'gatewayCancel',
      'openClawAdd', 'sshConnect', 'recoveryRemove', 'relaunch', 'external', 'openWorkspace', 'watchBrowser', 'browser',
      'gbrain', 'instructions', 'cloud', 'phone', 'hqImport', 'gatewayBackup', 'clawTool'])
    const stop = (reason: string) => {
      state.stopped ??= reason
      delete state.permit
      return Error('Live test stopped: ' + state.stopped)
    }
    const refuse = (action: string, profile?: string, sid?: string) => {
      state.refused.push({ action, profile, sid })
      return Error('Refused by the live test guard: ' + action)
    }
    const soon = async (work: unknown, what: string) => {
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        return await Promise.race([work, new Promise((_, no) => { timer = setTimeout(() => no(Error(what + ' timed out')), 15000) })]) as any
      } finally { clearTimeout(timer) }
    }
    const prove = async (event: unknown) => {
      const { gateway, install, profile, name, session } = target
      const need = (ok: unknown, reason: string) => { if (!ok) throw Error(reason) }
      const tabs = await soon(call(event, 'gatewayTabs', {}), 'Gateway check')
      need(tabs?.id === gateway, 'this window belongs to another gateway')
      const bots = await soon(call(event, 'roster', {}), 'Bot check')
      need(Array.isArray(bots), 'the Bot list is unavailable')
      const found = bots.filter((bot: any) => bot.id === profile)
      need(found.length === 1, 'the test Bot is missing')
      need(!found[0].primary && !found[0].members, 'the target is not an ordinary test Bot')
      need(found[0].name === name && bots.filter((bot: any) => bot.name === name).length === 1, 'the test Bot’s name changed or is not unique')
      // The installation answers this on its primary connection only. It is a read.
      const host = await soon(rpc(event, 'default', 'groups.capabilities', {}), 'Installation check')
      need(host?.authority_gateway_id === install, 'another Hermes installation answered')
      const main = await soon(call(event, 'preview', { profile }), 'Conversation check')
      need(main?.session === session, 'the test Bot’s conversation changed')
      need((await soon(call(event, 'verifySession', { profile, sid: session }), 'Session check')) === true, 'the test conversation is missing')
    }
    const proven = async (event: unknown) => {
      if (state.stopped) throw stop(state.stopped)
      try { await prove(event) } catch (error) { throw stop(error instanceof Error ? error.message : String(error)) }
      if (state.stopped) throw stop(state.stopped)
    }
    const send = async (event: unknown, input: any) => {
      const permit = state.permit
      const bad = (reason: string) => { state.refused.push({ action: 'send', profile: input?.profile, sid: input?.sid }); return stop(reason) }
      if (state.stopped) throw bad(state.stopped)
      if (!permit || permit.status !== 'armed' || permit.until < Date.now()) throw bad('a send was not armed')
      // Claim it before any await. A second Enter cannot reuse it.
      permit.status = 'checking'
      const plain = () => input.profile === target.profile && input.sid === target.session && input.text === permit.text &&
        Array.isArray(input.files) && !input.files.length &&
        !['fresh', 'queued', 'command', 'seedThread', 'project', 'roomThread', 'reviewedShare', 'mode', 'correctionOnly', 'voice', 'cardSource', 'threadNote', 'model'].some((key) => input[key])
      if (!plain()) throw bad('the message was addressed to another conversation')
      try { await proven(event) } catch (error) { state.refused.push({ action: 'send', profile: input.profile, sid: input.sid }); throw error }
      if (state.permit !== permit || !plain()) throw bad('the test changed while it was being checked')
      permit.status = 'sent'
      state.sent.push({ profile: input.profile, sid: input.sid })
      try {
        const receipt: any = await call(event, 'send', input)
        if (receipt?.sid !== target.session || receipt.status === 'unknown') throw Error('delivery was not confirmed')
        permit.status = 'delivered'
        return receipt
      } catch (error) { throw stop('the send failed: ' + (error instanceof Error ? error.message : String(error))) }
    }
    for (const channel of [...handlers.keys()]) handlers.set(channel, () => { throw refuse(channel) })
    if (win) handlers.set('hq:window', win)
    handlers.set('hq:call', async (event, key: string, payload: any) => {
      if (key === proveKey) return proven(event)
      if (key === 'send') return send(event, payload)
      if (never.has(key) || !policy.allowsRead(key, payload)) throw refuse(String(key), payload?.profile, payload?.sid)
      return call(event, key, payload)
    })
    handlers.set('hq:rpc', async (event, profile: string, method: string, params: unknown) => {
      if (!policy.allowsQuery(method, params)) throw refuse(String(method), profile)
      return rpc(event, profile, method, params)
    })
    const handle = ipcMain.handle.bind(ipcMain)
    ipcMain.handle = (channel) => handle(channel, () => { throw refuse(channel) })
    for (const channel of ['hq:terminal-input', 'hq:screen-data']) ipcMain.removeAllListeners(channel)
  }, { policySource: await readPolicy(), target, proveKey })
}

export class LiveChat {
  /** Test seam: runs after a send is armed and before Return is pressed. */
  beforeReturn?: () => Promise<unknown>
  private failed?: LiveStop
  constructor(readonly app: ElectronApplication, readonly page: Page, readonly target: LiveTarget) {}

  report(): Promise<GuardReport> {
    return this.app.evaluate(() => {
      const { stopped, permit, sent, refused } = (globalThis as any).hqLiveGuard
      return { stopped, permit: permit?.status, sent, refused }
    })
  }
  private async step<T>(work: () => Promise<T>): Promise<T> {
    if (this.failed) throw this.failed
    try { return await work() } catch (error) {
      // Latch both sides. Catching this error does not make the run usable.
      const reason = error instanceof Error ? error.message.split('\n')[0] : String(error)
      this.failed = new LiveStop(reason)
      await this.app.evaluate((_electron, reason) => {
        const guard = (globalThis as any).hqLiveGuard
        guard.stopped ??= reason
        delete guard.permit
      }, reason).catch(() => {})
      throw this.failed
    }
  }
  private async prove() {
    await this.page.evaluate((key) => window.hq.call(key as never, undefined as never), proveKey)
    const selected = this.page.locator('.bot-button[aria-current="page"]')
    const ids = await selected.evaluateAll((rows) => rows.map((row) => row.getAttribute('data-profile')))
    if (ids.length !== 1 || ids[0] !== this.target.profile) throw Error('Another chat is open.')
  }
  open(timeout = 45000) {
    return this.step(async () => {
      const row = this.page.locator(`.bot-button[data-profile=${JSON.stringify(this.target.profile)}]`)
      await row.click({ timeout })
      await this.page.locator(`.bot-button[data-profile=${JSON.stringify(this.target.profile)}][aria-current="page"]`).waitFor({ timeout: 10000 })
      await this.prove()
      await this.page.locator('#composer').waitFor({ timeout: 10000 })
    })
  }
  ask(text: string, want: string, timeout = 90000) {
    return this.step(async () => {
      if (text.includes(want)) throw Error('The expected reply must not appear in the prompt.')
      await this.prove()
      await this.app.evaluate((_electron, text) => {
        const guard = (globalThis as any).hqLiveGuard
        if (guard.stopped) throw Error(guard.stopped)
        guard.permit = { text, until: Date.now() + 30000, status: 'armed' }
      }, text)
      const box = this.page.locator('#composer')
      await box.fill(text)
      await this.beforeReturn?.()
      await box.press('Enter')
      const until = Date.now() + 60000
      for (;;) {
        const now = await this.report()
        if (now.stopped) throw Error(now.stopped)
        if (now.permit === 'delivered') break
        if (Date.now() > until) throw Error('The send was never confirmed.')
        await new Promise((done) => setTimeout(done, 50))
      }
      await this.page.locator('.chat .bubble').filter({ hasText: want }).last().waitFor({ timeout })
    })
  }
  see(text: string, timeout = 20000) {
    return this.step(async () => {
      await this.prove()
      await this.page.locator('.chat .bubble').filter({ hasText: text }).last().waitFor({ timeout })
    })
  }
}

/** Closes the app and returns only once its process is gone. */
async function closeForSure(app: ElectronApplication) {
  const child = app.process()
  const gone = () => child.exitCode !== null || child.signalCode !== null
  await Promise.race([app.close().catch(() => {}), new Promise((done) => setTimeout(done, 5000))])
  if (gone()) return
  const exited = new Promise((done) => child.once('exit', done))
  child.kill('SIGKILL')
  if (!gone()) await exited
}

export async function launchLive(options: Parameters<typeof electron.launch>[0], target: LiveTarget, launched?: (app: ElectronApplication) => void) {
  checkTarget(target)
  const app = await electron.launch(options)
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    launched?.(app)
    const install = async () => {
      // tsx names nested functions through this helper, and HQ has no copy of
      // it. Without it the guard cannot start. It only returns the function.
      await app.evaluate('globalThis.__name ??= (value) => value')
      await installGuard(app, target)
    }
    await Promise.race([install(), new Promise((_, no) => { timer = setTimeout(() => no(Error('installation timed out')), 40000) })])
    return new LiveChat(app, await app.firstWindow(), target)
  } catch (error) {
    // Without the guard nothing may use this window.
    await closeForSure(app)
    throw new LiveStop('The guard was not installed, so HQ was closed: ' + (error instanceof Error ? error.message.split('\n')[0] : error))
  } finally { clearTimeout(timer) }
}

/** The release check. Each step throws, so a failed open ends the run. */
export async function checkLiveChat(launch: () => Promise<LiveChat>) {
  // Each launch has its own record. Keep both, and keep them after a stop.
  const reports: (GuardReport | undefined)[] = []
  let chat = await launch()
  try {
    await chat.open()
    await chat.ask('What is 20 plus 23? Reply with only LIVE- followed by the number.', 'LIVE-43')
    await chat.ask('Add 1 to that number. Same format.', 'LIVE-44')
    await chat.ask('Use your terminal to run: echo tool-$((6*7)) . Then reply with only the output.', 'tool-42')
    reports.push(await chat.report())
    await chat.app.close()
    chat = await launch()
    await chat.open()
    await chat.see('tool-42')
    reports.push(await chat.report())
    return reports
  } catch (error) {
    reports.push(await chat.report().catch(() => undefined))
    throw Object.assign(error instanceof Error ? error : Error(String(error)), { reports })
  } finally {
    await closeForSure(chat.app)
  }
}
