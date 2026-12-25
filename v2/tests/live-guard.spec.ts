import { test, expect, _electron as electron, type Page } from '@playwright/test'
import { execFile } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { Fixture } from './support/fixture'
import { close, liveGateway, remove, target, writes } from './support/live-gateway'
import { checkLiveChat, launchLive, type LiveChat, type LiveTarget } from '../scripts/live-guard'

// The real desktop app against a loopback gateway with fictional Bots. Every
// case keeps its own folder: the app's data and each request the gateway got.

test.skip(process.platform === 'win32', 'The live check runs from a Mac')

type Rig = { server: Fixture; env: Record<string, string>; launch: (t?: LiveTarget) => Promise<LiveChat>; chat: LiveChat; onCall: (fn: (profile: string, method: string) => void) => void }
async function rig(name: string, work: (rig: Rig) => Promise<void>, start = true) {
  const { server, dir, env, onCall } = await liveGateway(name)
  let chat: LiveChat | undefined
  const launch = async (t = target) => {
    chat = await launchLive({ args: ['--use-mock-keychain', process.cwd()], env, timeout: 30000 }, t)
    await chat.app.evaluate(({ Notification }) => { Notification.prototype.show = () => {} })
    await chat.page.locator('.bot-entry').first().waitFor({ timeout: 30000 })
    return chat
  }
  try {
    if (start) await launch()
    await work({ server, env, launch, get chat() { return chat! }, onCall })
  } finally {
    const guard = await chat?.report().catch(() => undefined)
    await writeFile(join(dir, 'evidence.json'), JSON.stringify({ case: name, target, guard, writes: writes(server), calls: server.calls }, null, 1))
    await chat?.app.close().catch(() => {})
    close(server)
    console.log('Kept', dir)
  }
}
const row = (page: Page, id: string) => page.locator(`.bot-button[data-profile="${id}"]`)
/** What the original script did: ignore the failure and type into whatever is open. */
const carryOn = async (page: Page) => {
  const box = page.locator('#composer')
  await box.fill('What is 20 plus 23?')
  await box.press('Enter')
  await page.waitForTimeout(800)
}
async function stopped(rig: Rig, work: Promise<unknown>, reason: RegExp) {
  await expect(work).rejects.toThrow(reason)
  // The stop holds even when a script catches it, asks again or types itself.
  await expect(rig.chat.open()).rejects.toThrow(reason)
  await expect(rig.chat.ask('Add 1 to that number. Same format.', 'LIVE-44')).rejects.toThrow(reason)
  await row(rig.chat.page, 'default').click()
  await expect(rig.chat.page.locator('.bot-button[aria-current="page"]')).toHaveAttribute('data-profile', 'default')
  await carryOn(rig.chat.page)
  expect(writes(rig.server)).toEqual([])
  const report = await rig.chat.report()
  expect(report.sent).toEqual([])
  // The late attempt reached the boundary and was refused there.
  expect(report.refused.some((r) => r.action === 'send' && r.profile === 'default')).toBe(true)
}

test('sends the release check to the proven Bot only, including after a reopen', async () => {
  await rig('allowed', async ({ server, launch }) => {
    await checkLiveChat(launch)
    expect(writes(server).map(({ profile, method, sid }) => [profile, method, sid])).toEqual(
      Array(3).fill(['toast', 'prompt.submit', 'toast-main']))
    // The Jobs count reads each Bot once a launch, also when a chat opens another Bot's connection.
    const lists = server.calls.filter((call) => call.method === 'cron.manage').map(({ profile, params }) => params.profile ?? profile)
    expect(lists.sort()).toEqual(server.profiles.flatMap(({ name }) => [name, name]).sort())
  }, false)
})
test('control: without the guard, the original script writes to the main Bot', async () => {
  await rig('control-unguarded', async ({ server, env }) => {
    remove(server, 'toast')
    const app = await electron.launch({ args: ['--use-mock-keychain', process.cwd()], env, timeout: 30000 })
    try {
      const page = await app.firstWindow()
      await page.locator('.bot-entry').first().waitFor({ timeout: 30000 })
      await row(page, 'toast').click({ timeout: 1500 }).catch(() => {})
      await page.locator('#composer').waitFor()
      await carryOn(page)
      expect(writes(server).map(({ profile, method, sid }) => [profile, method, sid])).toEqual([['default', 'prompt.submit', 'default-main']])
    } finally { await app.close() }
  }, false)
})
test('only the exact background job list counts as a read', () => {
  const calls = ['list', 'add', 'remove', 'pause', 'resume', 'run', undefined].map((action) =>
    ({ profile: 'default', method: 'cron.manage', params: { action } }))
  expect(writes({ calls } as unknown as Fixture)).toHaveLength(calls.length - 1)
})
test('a missing Bot stops the run', async () => {
  await rig('missing', async (r) => {
    remove(r.server, 'toast')
    await r.launch()
    await stopped(r, r.chat.open(1500), /Timeout/)
  }, false)
})
test('a Bot deleted between messages stops the run before the next send', async () => {
  await rig('deleted', async (r) => {
    await r.chat.open()
    remove(r.server, 'toast')
    await stopped(r, r.chat.ask('What is 20 plus 23? Reply with only LIVE- followed by the number.', 'LIVE-43'), /missing/)
  })
})
test('a Bot deleted after the message is typed stops at the send', async () => {
  await rig('deleted-late', async (r) => {
    await r.chat.open()
    r.chat.beforeReturn = async () => remove(r.server, 'toast')
    await stopped(r, r.chat.ask('What is 20 plus 23? Reply with only LIVE- followed by the number.', 'LIVE-43'), /missing/)
  })
})
test('a renamed Bot stops the run', async () => {
  await rig('renamed', async (r) => {
    await r.chat.open()
    r.server.profiles.find((bot) => bot.name === 'toast')!.ui_meta['hermes-bots'].title = 'Kitchen'
    await stopped(r, r.chat.ask('What is 20 plus 23? Reply with only LIVE- followed by the number.', 'LIVE-43'), /name changed/)
  })
})
test('a Bot whose conversation was replaced stops the run', async () => {
  await rig('switched-session', async (r) => {
    await r.chat.open()
    r.server.threads.set('toast-new', [...r.server.threads.get('toast-main')!])
    const answer = r.server.answer
    r.server.answer = (profile, method, params) => {
      const result = answer(profile, method, params) as any
      if (profile !== 'toast' || method !== 'session.list' || !params.title) return result
      return { ...result, sessions: result.sessions.map((s: object) => ({ ...s, id: 'toast-new', session_id: 'toast-new' })) }
    }
    await stopped(r, r.chat.ask('What is 20 plus 23? Reply with only LIVE- followed by the number.', 'LIVE-43'), /conversation changed/)
  })
})
test('another installation or saved gateway stops the run', async () => {
  await rig('other-install', async (r) => {
    r.server.install = 'another-install'
    await stopped(r, r.chat.open(), /another Hermes installation/)
  })
  await rig('other-gateway', async (r) => {
    await r.launch({ ...target, gateway: 'studio' })
    await stopped(r, r.chat.open(), /another gateway/)
  }, false)
})
test('moving to another chat between typing and Return sends nothing', async () => {
  await rig('navigation-race', async (r) => {
    await r.chat.open()
    r.chat.beforeReturn = async () => {
      await row(r.chat.page, 'default').click()
      await expect(r.chat.page.locator('.bot-button[aria-current="page"]')).toHaveAttribute('data-profile', 'default')
      // Same words, wrong chat: the text alone is not enough.
      await r.chat.page.locator('#composer').fill('What is 20 plus 23? Reply with only LIVE- followed by the number.')
    }
    await stopped(r, r.chat.ask('What is 20 plus 23? Reply with only LIVE- followed by the number.', 'LIVE-43'), /another conversation/)
  })
})
test('moving to another chat during the final check cannot redirect the send', async () => {
  await rig('navigation-mid-check', async (r) => {
    await r.chat.open()
    let moved: Promise<unknown> | undefined
    r.chat.beforeReturn = async () => r.onCall((profile, method) => {
      if (profile === 'toast' && method === 'session.transcript') moved ??= row(r.chat.page, 'default').click()
    })
    // The message was already bound to the proven chat, so it goes there or nowhere.
    await r.chat.ask('What is 20 plus 23? Reply with only LIVE- followed by the number.', 'LIVE-43', 3000).catch(() => {})
    await moved
    expect(moved).toBeTruthy()
    expect(writes(r.server).filter((w) => w.profile !== 'toast' || w.sid !== 'toast-main')).toEqual([])
  })
})
test('a Bot deleted after the final check passes is not replaced by another chat', async () => {
  await rig('deleted-after-check', async (r) => {
    await r.chat.open()
    let gone = false
    r.chat.beforeReturn = async () => {
      const answer = r.server.answer
      r.server.answer = (profile, method, params) => {
        const result = answer(profile, method, params)
        // The session check is the last one. It passes, then the Bot is gone.
        if (!gone && profile === 'toast' && method === 'session.transcript' && params.limit === 1) {
          gone = true
          remove(r.server, 'toast')
        }
        return result
      }
    }
    const ask = 'What is 20 plus 23? Reply with only LIVE- followed by the number.'
    await expect(r.chat.ask(ask, 'LIVE-43', 3000)).rejects.toThrow(/send failed/)
    expect(gone).toBe(true)
    await expect(r.chat.open()).rejects.toThrow(/send failed/)
    await row(r.chat.page, 'default').click()
    await carryOn(r.chat.page)
    // Passed the check, so HQ may try the deleted chat. Nothing accepts it.
    expect((await r.chat.report()).sent).toEqual([{ profile: 'toast', sid: 'toast-main' }])
    expect(writes(r.server).filter((w) => w.profile !== 'toast' || w.sid !== 'toast-main')).toEqual([])
    expect(r.server.threads.has('toast-main')).toBe(false)
  })
})
test('tool approvals and other writes are refused in every chat', async () => {
  await rig('writes', async (r) => {
    await r.chat.open()
    const refused = await r.chat.page.evaluate(async () => {
      const hq = window.hq as any
      const tries = [
        hq.call('answer', { profile: 'default', sid: 'default-main', id: 'a', generation: 1, type: 'approval', value: 'once', review: '' }),
        hq.call('sessionControl', { profile: 'default', sid: 'default-main', action: 'goal.resume', revision: '1' }),
        hq.call('create', { id: 'toast', name: 'Toast', shape: 'sun', color: '#fff' }),
        hq.call('deleteBot', { profile: 'default', confirmation: 'default', displayName: 'Hermes' }),
        hq.call('sendGroup', { profile: 'room:1', text: 'x', id: '1', files: [] }),
        hq.rpc('default', 'slash.exec', { session_id: 'default-main', command: '/new' }),
        hq.dropped(new File([], 'x')),
      ]
      return (await Promise.allSettled(tries)).map((r) => r.status)
    })
    expect(refused).toEqual(Array(7).fill('rejected'))
    expect(writes(r.server)).toEqual([])
  })
})
test('the command refuses to launch without every identity and an approval', async () => {
  const run = (args: string[]) => promisify(execFile)('node_modules/.bin/tsx', ['scripts/live-chat.ts', '--app', '/nonexistent/HQ.app', ...args])
    .then(() => ({ code: 0, stderr: '' }), (e) => ({ code: e.code as number, stderr: String(e.stderr) }))
  const full = { gateway: '', install: 'i', profile: 'toast', name: 'Toast', session: 's' }
  const args = (o: object) => Object.entries(o).map(([k, v]) => `--${k}=${v}`)
  for (const key of ['install', 'profile', 'name', 'session', 'gateway'] as const) {
    const { [key]: _, ...rest } = full
    expect(await run(args(rest))).toMatchObject({ code: 3, stderr: expect.stringContaining('There is no default') })
  }
  expect(await run(args({ ...full, profile: 'default' }))).toMatchObject({ code: 3, stderr: expect.stringContaining('never a test target') })
  expect(await run(args(full))).toMatchObject({ code: 3, stderr: expect.stringContaining('has not approved') })
})