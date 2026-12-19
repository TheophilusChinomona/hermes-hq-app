import { createServer } from 'node:http'
import { once } from 'node:events'
import type { ElectronApplication, Page } from '@playwright/test'
import { expect, jasper, test } from './support/fixture'
import { gateway, openStudio } from './support/open-claw'
import { toolbox } from './support/open-claw-ui'
import { services } from './support/services'
import { shellRoute } from '../src/shared/shells'

test.skip(process.platform !== 'darwin')
// Never read or change the clipboard of the Mac running the tests.
const fillClipboard = (app: ElectronApplication, text: string) =>
  app.evaluate(({ clipboard, BrowserWindow }, text) => {
    const host = BrowserWindow.getAllWindows()[0]
    BrowserWindow.getFocusedWindow = () => host
    clipboard.readText = (async () => text) as never
  }, text)

test('OpenClaw sections, portals and the Paste control keep working on one window', async ({ hq }) => {
  test.setTimeout(120000)
  const seen: string[] = []
  const portal = createServer((req, res) => {
    const url = new URL(req.url!, 'http://127.0.0.1')
    seen.push(url.pathname)
    const allowed = url.searchParams.get('openclaw_portal') === 'fictional' || /openclaw_portal=/.test(req.headers.cookie ?? '')
    res.writeHead(allowed ? 200 : 401, { 'content-type': 'text/html', 'set-cookie': 'openclaw_portal=fictional; HttpOnly' })
    res.end('<!doctype html><main>' + (allowed ? 'Dev server' : 'Private portal') + '</main>')
  })
  portal.listen(0, '127.0.0.1')
  await once(portal, 'listening')
  const port = (portal.address() as { port: number }).port
  const studio = await gateway(false)
  try {
    const shell = { sessionId: 'one', shell: '/bin/zsh', cwd: '/Samples', attached: false, owner: 'conn' }
    Object.assign(studio.methods, {
      'secrets.store.list': () => ({ entries: [{ name: 'PAPER_KEY', kind: 'secret', updatedAtMs: 1 }] }),
      'portal.list': () => ({
        portals: [{ id: 'p', title: 'Dev', port: 3000, listenPort: port, tokenQuery: 'openclaw_portal=fictional',
          url: 'http://127.0.0.1:' + port + '/?openclaw_portal=fictional', publicUrl: 'http://127.0.0.1:' + port + '/' }],
      }),
      'terminal.list': () => ({ sessions: [shell] }),
      'terminal.attach': () => ({ ...shell, buffer: 'Press ready\r\n', seq: 13 }),
      'terminal.input': () => ({ ok: true }),
      'terminal.resize': () => ({ ok: true }),
    })
    const page = await openStudio(hq, studio, true)
    const ui = toolbox(page)
    await ui.open('Model providers')

    await ui.view('portals')
    await expect(page.locator('.claw-panel')).toContainText('Listening on ' + port)
    if (await ui.button('Preview portal').count()) {
      const opened = hq.app.waitForEvent('window')
      await ui.apply('Preview portal')
      const win = await opened
      await expect(win.locator('main')).toHaveText('Dev server')
      await win.close()
    } else expect.soft('unavailable', 'portal preview').toBe('offered')

    await ui.view('secrets')
    await expect(page.getByText('PAPER_KEY').first()).toBeVisible()
    const before = studio.auth.length
    studio.disconnect()
    await expect.poll(() => studio.auth.length, { timeout: 30000 }).toBeGreaterThan(before)
    await page.waitForTimeout(2500)
    const reads = () => studio.calls.filter((c) => c.method === 'secrets.store.list').length
    const earlier = reads()
    await ui.click('Refresh OpenClaw view')
    await expect.soft.poll(reads, { timeout: 4000 }).toBeGreaterThan(earlier)
    await expect.soft(page.locator('.claw-panel [role=alert]')).toHaveCount(0, { timeout: 2000 })

    await fillClipboard(hq.app, 'pwd')
    await ui.view('liveWorkspace')
    await ui.item('Terminal').click()
    await hq.app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].isFocused = () => true })
    await ui.apply('Attach')
    await expect(page.locator('.claw-live-terminal')).toContainText('Press ready')
    await ui.click('Paste')
    const typed = () => studio.calls.filter((c) => c.method === 'terminal.input').map((c) => c.params.data).join('')
    await expect.soft.poll(async () => typed() || (await page.getByLabel('Text to paste').inputValue({ timeout: 300 }).catch(() => '')),
      { timeout: 5000 }).toContain('pwd')
  } finally {
    studio.close()
    portal.closeAllConnections()
    portal.close()
  }
})

test('The Paste button in Terminal types the clipboard text', async ({ hq: { page, app, server } }) => {
  const inputs: string[] = []
  services(server, ({ path }) => path === '/api/plugins/hermes-hq-push/status' ? { terminal: true, terminalOff: false } : 404)
  server.gateway.on('connection', (ws, req) => {
    if (!req.url?.startsWith(shellRoute)) return
    ws.on('message', (data) => inputs.push(data.toString()))
    ws.send(JSON.stringify({ type: 'ready', shell: '/bin/zsh', offset: 0, resumed: false }))
    ws.send(Buffer.from('Studio\r\n$ '))
  })
  await app.evaluate(({ dialog, systemPreferences, BrowserWindow }) => {
    const host = BrowserWindow.getAllWindows()[0]
    host.removeAllListeners('blur')
    host.webContents.setBackgroundThrottling(false)
    host.isFocused = () => true
    host.isVisible = () => true
    host.isMinimized = () => false
    dialog.showMessageBoxSync = () => 1
    systemPreferences.canPromptTouchID = () => true
    systemPreferences.promptTouchID = async () => {}
  })
  await fillClipboard(app, 'echo fictional')
  await jasper(page)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await button('More').press('Enter')
  await page.getByRole('group', { name: 'More destinations' }).getByRole('button', { name: 'Terminal', exact: true }).press('Enter')
  const panel = page.getByRole('main', { name: 'Terminal' })
  await button('Enable Terminal').click()
  await button('Unlock Terminal').click()
  await expect(panel.getByRole('status')).toContainText(/onnected · zsh/, { timeout: 25000 })
  await button('Paste').click()
  await expect(panel.getByText('Paste with the keyboard instead.')).toHaveCount(0)
  await expect.poll(() => inputs.join('')).toContain('echo fictional')
})

async function paste(page: Page, text: string, name: string) {
  return page.locator('#composer').evaluate((el, { text, name }) => {
    const data = new DataTransfer()
    if (text) data.setData('text/plain', text)
    data.items.add(new File([Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10])], name, { type: 'image/png' }))
    return el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  }, { text, name })
}
test('Pasted cells stay text, while screenshots and copied files attach', async ({ hq: { page } }) => {
  await jasper(page)
  const chips = page.locator('.attachment-tray .file-chip')
  // A copied picture, a file copied in Finder and one that happens to be called image.png.
  expect(await paste(page, '', 'image.png')).toBe(false)
  await expect(chips).toHaveCount(1)
  expect(await paste(page, 'Cover.png', 'Cover.png')).toBe(false)
  await expect(chips).toHaveCount(2)
  expect(await paste(page, 'image.png', 'image.png')).toBe(false)
  await expect(chips).toHaveCount(3)
  // Office apps add a picture of the copied cells. The field takes the text.
  expect(await paste(page, 'North\t2\nSouth\t3', 'image.png')).toBe(true)
  await page.waitForTimeout(800)
  await expect(chips).toHaveCount(3)
})
