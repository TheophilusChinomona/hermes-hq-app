import { expect, jasper, test } from './support/fixture'

test.use({ withAgent: true, withMacServices: true })
test.skip(process.platform !== 'darwin')

test('native vault entry is user initiated, cancellation preserves the draft and only the requesting frame gets the response', async ({
  hq: { app, page, server, resize },
}, info) => {
  await jasper(page)
  await resize(520, 500)
  await page.bringToFront()
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  const socket = server.sockets.get('jasper')!
  const responses: unknown[] = []
  socket.on('message', (data) => {
    const frame = JSON.parse(data.toString())
    if (frame.result && ['otp', 'login', 'mismatch'].includes(frame.id)) responses.push(frame.result)
  })
  const ask = (id: string, method: string, extra: Record<string, string> = {}) =>
    socket.send(
      JSON.stringify({
        jsonrpc: '2.0',
        id,
        method,
        params: { session_id: 'jasper-main', site: 'studio.example', ...extra },
      }),
    )
  const card = page.getByRole('group', { name: 'Hermes request' })
  const attempts = () =>
    app.evaluate(
      () => (globalThis as any).macAttempts.filter((v: any) => v.action === 'protectedPrompt').length,
    )
  ask('otp', 'vault.code')
  const nativeCode = card.getByRole('button', { name: 'Enter code on Mac…' })
  await expect(nativeCode).toBeEnabled()
  await page.screenshot({ path: info.outputPath('code.png') })
  const code = card.getByLabel('Verification code', { exact: true })
  await code.fill('432312')
  expect(await attempts()).toBe(0)
  // Like the native sheet, the key-window state is simulated in this fixture.
  // A locked worker has no foreground application. Exercise both states.
  const owner = await app.browserWindow(page)
  await owner.evaluate((win) => { win.isFocused = () => false })
  await nativeCode.press('Enter')
  await expect(page.getByText(/Reopen the vault request in its original window/)).toBeVisible()
  await expect(code).toHaveValue('432312')
  expect(await attempts()).toBe(0)
  expect(responses).toEqual([])
  await owner.evaluate((win) => { win.isFocused = () => true })
  await owner.dispose()
  await nativeCode.focus()
  await nativeCode.press('Enter')
  await expect.poll(attempts).toBe(1)
  await expect(code).toBeEnabled()
  await expect(code).toHaveValue('432312')
  expect(responses).toEqual([])
  await nativeCode.click()
  await expect.poll(() => responses).toEqual([{ value: '165489' }])
  await expect(card).toHaveCount(0)
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  ask('login', 'vault.save_login', { origin: 'https://studio.example/' })
  const nativeLogin = card.getByRole('button', { name: 'Enter login on Mac…' })
  await expect(nativeLogin).toBeEnabled()
  await page.screenshot({ path: info.outputPath('login.png') })
  await nativeLogin.click()
  await expect
    .poll(() => responses)
    .toEqual([
      { value: '165489' },
      { value: JSON.stringify({ identifier: 'fictional-login', password: 'fictional-response' }) },
    ])
  await expect(card).toHaveCount(0)
  ask('mismatch', 'vault.save_login', { origin: 'https://elsewhere.example' })
  await expect(card.getByLabel('Login name')).toBeVisible()
  await expect(nativeLogin).toHaveCount(0)
  await card.getByRole('button', { name: 'Cancel' }).click()
  await expect(card).toHaveCount(0)
  expect(await attempts()).toBe(3)
  expect(
    await page.evaluate(async () =>
      JSON.stringify([document.body.innerText, localStorage, await window.hq.call('recentChats', undefined)]),
    ),
  ).not.toMatch(/432312|165489|fictional-(login|response)/)
})
