import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, jasper, test } from './support/fixture'

const sid = 'jasper-main'
test.use({ withAgent: true })

test('pages a Bot opened or made wait above the message box until dismissed or turned off', async ({
  hq: { page, server, dir },
}, info) => {
  const site = join(dir, '.hermes/profiles/jasper/site')
  await mkdir(site, { recursive: true })
  await writeFile(join(site, 'index.html'), '<h1>Ink catalog</h1>')
  server.threads
    .get(sid)!
    .push(
      {
        role: 'tool',
        row_id: 700,
        name: 'terminal',
        tool_call_id: 'dev',
        args: { command: 'npm run dev' },
        text: JSON.stringify({
          stdout: 'Local: http://localhost:5173/\nAPI: http://localhost:5173/v1/models',
          exit_code: 0,
        }),
      },
      {
        role: 'tool',
        row_id: 701,
        name: 'write_file',
        tool_call_id: 'page',
        args: { path: join(site, 'index.html') },
        text: '{"success":true}',
      },
      { role: 'assistant', row_id: 702, text: 'The catalog is ready.' },
    )
  await jasper(page)
  const row = (name: string) => page.getByRole('button', { name: 'Preview ' + name })
  await expect(row('http://localhost:5173/')).toBeVisible()
  await expect(page.locator('.preview-suggestion')).toHaveCount(2)
  await page.screenshot({ path: info.outputPath('previews.png'), scale: 'css' })
  await row(join(site, 'index.html')).click()
  await expect(page.getByRole('dialog', { name: 'index.html' })).toContainText('Run page')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Dismiss preview for localhost:5173/' }).click()
  await expect(page.locator('.preview-suggestion')).toHaveCount(1)
  await page.reload()
  await expect(row(join(site, 'index.html'))).toBeVisible()
  await expect(page.locator('.preview-suggestion')).toHaveCount(1)
  expect(await page.evaluate(() => localStorage.getItem('hq.previewSuggestions.dismissed.v1'))).not.toContain(
    'localhost',
  )

  await page.getByRole('button', { name: 'Search', exact: true }).click()
  const search = page.getByRole('combobox')
  await search.fill('Suggest previews')
  await search.press('Enter')
  const toggle = page.getByRole('switch', { name: 'Suggest previews' })
  await expect(toggle).toBeChecked()
  await toggle.click()
  await page.keyboard.press('Escape')
  await expect(page.locator('.preview-suggestion')).toHaveCount(0)
})

test('a request for a sign-in code gets its own field and leaves the draft alone', async ({
  hq: { page, server },
}, info) => {
  server.threads.get(sid)!.at(-1)!.text =
    'Example Shop sent a 6-digit code to your email. Please reply with the code.'
  await jasper(page)
  await page.locator('#composer').fill('Keep this draft')
  const field = page.getByRole('textbox', { name: 'Verification code' })
  const send = page.getByRole('button', { name: 'Send Verification Code' })
  await expect(field).toBeVisible()
  await expect(send).toBeDisabled()
  await field.fill('  482910 ')
  await page.screenshot({ path: info.outputPath('verification-code.png'), scale: 'css' })
  await field.press('Enter')
  await expect(field).toHaveCount(0)
  await expect
    .poll(() => server.calls.filter((c) => c.method === 'prompt.submit').map((c) => c.params.text))
    .toEqual(['482910'])
  await expect(page.locator('#composer')).toHaveValue('Keep this draft')
  await expect(page.locator('.message.user').last()).toContainText('482910')

  await expect(page.getByRole('button', { name: 'Stop reply' })).toHaveCount(0)
  server.threads
    .get(sid)!
    .push({
      role: 'assistant',
      row_id: 720,
      text: 'They want a security code from your authenticator app. Can you share it?',
    })
  server.send('jasper', sid, 'message.start', {})
  server.send('jasper', sid, 'message.complete', {
    text: 'They want a security code from your authenticator app. Can you share it?',
  })
  await expect(field).toBeVisible()
  // A wrong code and the same request again brings the field back.
  await field.fill('111111')
  await field.press('Enter')
  await expect(field).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Stop reply' })).toHaveCount(0)
  server.threads
    .get(sid)!
    .push({
      role: 'assistant',
      row_id: 730,
      text: 'They want a security code from your authenticator app. Can you share it?',
    })
  server.send('jasper', sid, 'message.start', {})
  server.send('jasper', sid, 'message.complete', {
    text: 'They want a security code from your authenticator app. Can you share it?',
  })
  await expect(field).toBeVisible()
  await page.getByRole('button', { name: 'Dismiss Verification Code' }).click()
  await expect(field).toHaveCount(0)
})
