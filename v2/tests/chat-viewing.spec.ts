import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ElectronApplication, Page } from '@playwright/test'
import { test, expect, jasper } from './support/fixture'
import { services } from './support/services'

test.use({ withAgent: true })
// Control fixture focus without taking focus from the Mac's actual foreground
// app. Native visibility still uses the real window; production guards are intact.
async function front(app: ElectronApplication, page: Page, active: boolean, signal = true) {
  await page.evaluate(active => { document.hasFocus = () => active }, active)
  await app.evaluate(({ BrowserWindow }, { active, signal }) => {
    const window = BrowserWindow.getAllWindows()[0]
    window.isFocused = () => active
    if (signal) window.emit(active ? 'focus' : 'blur')
  }, { active, signal })
}

test.beforeEach(async ({ hq: { app, page } }) => {
  await front(app, page, true, false)
  await app.evaluate(({ powerMonitor }) => { powerMonitor.getSystemIdleState = () => 'active'; powerMonitor.emit('user-did-become-active') })
})
test('only a visible focused chat reports cross-device read presence, without push opt-in', async ({ hq: { app, page, server, resize } }) => {
  await resize(1300, 840)
  const calls = services(server, ({ path }) => path.includes('/viewing/') ? { ok: true, ttl: 45 } : 404)
  await jasper(page)
  await expect.poll(() => calls.some(c => c.method === 'PUT' && c.body.session === 'jasper-main')).toBe(true)
  const put = calls.find(c => c.method === 'PUT' && c.body.session === 'jasper-main')!
  expect(put.profile).toBe('default')
  expect(put.body).toEqual({ session: 'jasper-main', profile: 'jasper', ttl: 45 })
  expect(calls.some(c => c.path.includes('/devices/'))).toBe(false)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await front(app, page, false)
  await expect.poll(() => calls.some(c => c.method === 'DELETE' && c.path === put.path)).toBe(true)
  const covered = calls.length
  await page.waitForTimeout(500)
  expect(calls.slice(covered).filter(c => c.method === 'PUT')).toHaveLength(0)
  await page.keyboard.press('Escape')
  await front(app, page, true)
  await expect.poll(() => calls.filter(c => c.method === 'PUT' && c.body.session === 'jasper-main').length).toBeGreaterThan(1)
})

test('native hide and screen lock withdraw presence and reject stale renderer reads', async ({ hq: { app, page, server, resize } }) => {
  await resize(1300, 840)
  const calls = services(server, ({ path }) => path.includes('/viewing/') ? { ok: true } : 404)
  await jasper(page)
  await expect.poll(() => calls.filter(c => c.method === 'PUT').length).toBeGreaterThan(0)
  await front(app, page, false, false)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].hide())
  await expect.poll(() => calls.filter(c => c.method === 'DELETE').length).toBeGreaterThan(0)
  const hidden = calls.length
  await page.evaluate(() => window.hq.call('gatewayViewing', [{ profile: 'jasper', session: 'jasper-main' }]))
  expect(calls.slice(hidden).some(c => c.method === 'PUT')).toBe(false)
  const puts = calls.filter(c => c.method === 'PUT').length
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].show() })
  await page.waitForFunction(() => !document.documentElement.hasAttribute('data-window-hidden'))
  // Retained Chromium focus need not generate a DOM focus event on restore.
  // Drain a rejected admission before delivering only the native focus event.
  await page.evaluate(() => window.hq.call('gatewayViewing', [{ profile: 'jasper', session: 'jasper-main' }]))
  await front(app, page, true)
  await expect.poll(() => calls.filter(c => c.method === 'PUT').length).toBeGreaterThan(puts)
  const deletes = calls.filter(c => c.method === 'DELETE').length
  await app.evaluate(({ powerMonitor }) => { powerMonitor.emit('lock-screen') })
  await expect.poll(() => calls.filter(c => c.method === 'DELETE').length).toBeGreaterThan(deletes)
  const locked = calls.length
  await page.evaluate(() => window.hq.call('gatewayViewing', [{ profile: 'jasper', session: 'jasper-main' }]))
  expect(calls.slice(locked).some(c => c.method === 'PUT')).toBe(false)
  const beforeUnlock = calls.filter(c => c.method === 'PUT').length
  await app.evaluate(({ powerMonitor }) => { powerMonitor.emit('unlock-screen') })
  await expect.poll(() => calls.filter(c => c.method === 'PUT').length).toBeGreaterThan(beforeUnlock)
})

test('desktop reads reach the real push add-on and send only a silent chat-specific read to the phone', async ({ hq: { app, page, server, resize } }) => {
  test.skip(!process.env.HQ_PUSH_FIXTURE_SOURCE, 'Optional installed push add-on contract fixture')
  const root = mkdtempSync(join(tmpdir(), 'hq-read-addon-'))
  type Sent = { device: string; payload: { aps: object; dispatch: { kind: string; session: string; profile: string } } }
  const sent: Sent[] = []
  const request = (q: object) => {
    const child = spawnSync(process.env.HQ_PYTHON || 'python3', ['tests/support/push-addon.py', root, JSON.stringify(q)], {
      encoding: 'utf8', env: { ...process.env, HOME: root, HERMES_HOME: root, HERMES_HQ_PUSH_DATA_DIR: root },
    })
    expect(child.status, child.stderr).toBe(0)
    const data = JSON.parse(child.stdout)
    sent.push(...data.sent)
    return data.result
  }
  try {
    request({ method: 'seed' })
    expect(sent.filter(s => s.payload.dispatch.kind === 'turnDone')).toHaveLength(2)
    const calls = services(server, ({ path, method, body }) => path.includes('/viewing/')
      ? request({ method, body, device: path.split('/').at(-1) }) : 404)
    await resize(1300, 840)
    await jasper(page)
    await expect.poll(() => sent.filter(s => s.payload.dispatch.kind === 'read').length).toBe(1)
    const read = sent.find(s => s.payload.dispatch.kind === 'read')!
    expect(read.device).toBe('fixture-phone')
    expect(read.payload.aps).toEqual({ 'content-available': 1 })
    expect(read.payload.dispatch).toMatchObject({ kind: 'read', session: 'jasper-main', profile: 'jasper' })
    expect(calls.some(c => c.path.includes('/devices/'))).toBe(false)
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await front(app, page, false)
    await expect.poll(() => calls.some(c => c.method === 'DELETE')).toBe(true)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('docking a saved reply reports both panes and an overlay withdraws only the covered chat', async ({ hq: { app, page, server, resize } }) => {
  const leases = new Map<string, string>()
  services(server, ({ path, method, body }) => {
    if (!path.includes('/viewing/')) return 404
    if (method === 'PUT') leases.set(path, String(body.session))
    if (method === 'DELETE') leases.delete(path)
    return { ok: true }
  })
  await resize(1300, 840)
  await jasper(page)
  const sessions = () => [...leases.values()].sort()
  await expect.poll(sessions).toEqual(['jasper-main'])
  await page.locator('.chat .assistant .bubble').last().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Reply in a thread' }).click()
  const reply = page.getByRole('textbox', { name: 'Reply in thread' })
  await reply.fill('Which lighting should we use?')
  await reply.press('Enter')
  await expect.poll(sessions).toEqual([expect.stringMatching(/^jasper-fork-/), 'jasper-main'])
  const side = sessions()[0]
  await resize(900, 700)
  await expect.poll(sessions).toEqual([side])
  await resize(1300, 840)
  await expect.poll(sessions).toEqual([side, 'jasper-main'])
  await app.evaluate(({ powerMonitor }) => {
    powerMonitor.emit('lock-screen')
    powerMonitor.emit('suspend')
    powerMonitor.emit('resume')
  })
  await expect.poll(sessions).toEqual([])
  await page.evaluate(() => window.hq.call('gatewayViewing', [{ profile: 'jasper', session: 'jasper-main' }]))
  expect(sessions()).toEqual([])
  await app.evaluate(({ powerMonitor }) => powerMonitor.emit('unlock-screen'))
  await expect.poll(sessions).toEqual([side, 'jasper-main'])
})
