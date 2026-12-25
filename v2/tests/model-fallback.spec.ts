import { expect, jasper, test } from './support/fixture'
import { services } from './support/services'
import { maxShells, shellRoute } from '../src/shared/shells'

test.use({ withAgent: true })
test('a failed model explains its fix, and Terminal types the command only after a review', async ({
  hq: { app, page, server, resize },
}, info) => {
  test.setTimeout(150_000)
  const inputs: { session: string; text: string }[] = []
  const sessions: string[] = []
  services(server, ({ path }) =>
    path === '/api/plugins/hermes-hq-push/status' ? { terminal: true, terminalOff: false } : 404,
  )
  server.gateway.on('connection', (ws, req) => {
    if (!req.url?.startsWith(shellRoute)) return
    const session = new URL(req.url, 'http://localhost').searchParams.get('session')!
    ws.send(
      JSON.stringify({ type: 'ready', shell: '/bin/zsh', offset: 0, resumed: sessions.includes(session) }),
    )
    sessions.push(session)
    ws.send(Buffer.from('$ '))
    ws.on('message', (payload, binary) => {
      if (binary) inputs.push({ session, text: payload.toString() })
    })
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
  await jasper(page)
  await page.evaluate(() => {
    navigator.clipboard.writeText = async (text) => {
      document.body.dataset.copied = text
    }
  })
  const emit = (text: string) =>
    server.send('jasper', 'jasper-main', 'status.update', { kind: 'fallback', text })
  const command = 'claude auth login'
  emit('Model fallback: gpt-5 via openai failed (HTTP 429 too many requests); using demo/two via nous.')
  emit(
    'Model fallback: claude-opus-4-1 via claude-code failed (HTTP 401: not signed in. Run `' +
      command +
      '` or set CLAUDE_CODE_OAUTH_TOKEN); using gpt-5 via openai-codex.',
  )
  const chat = page.locator('.chat .transcript')
  await expect(chat.locator('.fallback-note.pill')).toContainText('GPT 5 rate limited · Using')
  const card = chat.locator('.fallback-note.card')
  await expect(card).toContainText('Switched to GPT 5')
  await expect(card).toContainText('needs sign-in · Click to fix')
  await page.screenshot({ path: info.outputPath('card.png'), scale: 'css' })
  await card.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Copy Fix Command' }).click()
  await expect.poll(() => page.evaluate(() => document.body.dataset.copied)).toBe(command)
  await resize(520, 500)
  await card.click()
  const details = page.getByRole('dialog', { name: 'Switched to GPT 5' })
  await expect(details).toContainText('Sign-in required · HTTP 401')
  await expect(details.getByRole('button', { name: 'Set CLAUDE_CODE_OAUTH_TOKEN' })).toBeVisible()
  await expect(details.getByRole('button', { name: 'Provider Settings' })).toBeVisible()
  await page.screenshot({ path: info.outputPath('details-narrow.png'), scale: 'css' })
  await resize(1090, 744)
  await page.screenshot({ path: info.outputPath('details.png'), scale: 'css' })
  await details.getByRole('button', { name: 'Run in Terminal' }).click()
  const terminal = page.getByRole('main', { name: 'Terminal' })
  await expect(terminal).toContainText('You can review “' + command + '” before it runs.')
  await terminal.getByRole('button', { name: 'Enable Terminal' }).click()
  await terminal.getByRole('button', { name: 'Unlock Terminal' }).click()
  const review = page.getByRole('dialog', { name: 'Run Command in Terminal?' })
  await expect(review).toContainText(command, { timeout: 25_000 })
  await page.screenshot({ path: info.outputPath('review.png'), scale: 'css' })
  expect(inputs).toEqual([])
  await review.getByRole('button', { name: 'Prefill Only' }).click()
  await expect.poll(() => inputs.map((row) => row.text)).toEqual([command])
  await page.getByRole('tab', { name: 'Jasper', exact: true }).click()
  await card.click()
  await details.getByRole('button', { name: 'Run in Terminal' }).click()
  await terminal.getByRole('button', { name: 'Unlock Terminal' }).click()
  await review.getByRole('button', { name: 'Run Command', exact: true }).click({ timeout: 25_000 })
  await expect.poll(() => inputs.at(-1)?.text).toBe(command + '\r')
  await expect(terminal.locator('.shell-tabs button')).toHaveCount(2)
  expect(inputs[0].session).not.toBe(inputs[1].session)
  // With every tab open there is no new shell to use, so it asks about the current one.
  const tabs = terminal.locator('.shell-tabs button')
  for (let count = 3; count <= maxShells; count++) {
    await terminal.getByRole('button', { name: 'New shell' }).click()
    await expect(tabs).toHaveCount(count)
  }
  const typed = inputs.length
  await page.getByRole('tab', { name: 'Jasper', exact: true }).click()
  await card.click()
  await details.getByRole('button', { name: 'Run in Terminal' }).click()
  await terminal.getByRole('button', { name: 'Unlock Terminal' }).click()
  const full = page.getByRole('dialog', { name: 'Run in Current Tab?' })
  await expect(full).toContainText(
    'All ' + maxShells + ' terminal tabs are open. Run “' + command + '” in this tab',
    { timeout: 25_000 },
  )
  await page.screenshot({ path: info.outputPath('full.png'), scale: 'css' })
  await full.getByRole('button', { name: 'Copy Command' }).click()
  await expect(full).toHaveCount(0)
  await expect(tabs).toHaveCount(maxShells)
  expect(inputs).toHaveLength(typed)
})
