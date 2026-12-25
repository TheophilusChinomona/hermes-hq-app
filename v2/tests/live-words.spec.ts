import { test, expect, jasper } from './support/fixture'
import { fakeInput } from './support/fake-input'

test('live words show interim text, preserve an unsent draft and settle through one recorder', async ({
  hq: { app, page, resize, server },
}) => {
  test.skip(process.platform !== 'darwin')
  await jasper(page)
  await resize(980, 700)
  await fakeInput(page)
  // Replace only the speech engine. The worklet, microphone lifecycle, native
  // bridge and recognizer state machine all use their normal implementation.
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBoxSync = () => 1
    const cp = process.getBuiltinModule('child_process')
    const { PassThrough } = process.getBuiltinModule('stream')
    const { EventEmitter } = process.getBuiltinModule('events')
    const original = cp.spawn
    cp.spawn = ((...args: Parameters<typeof cp.spawn>) => {
      const list = args[1]
      if (
        !Array.isArray(list) ||
        !list.includes('listen') ||
        !list.some((v) => String(v).endsWith('LiveWords.swift'))
      )
        return original(...args)
      const stdin = new PassThrough(),
        stdout = new PassThrough()
      const child = Object.assign(new EventEmitter(), {
        stdin,
        stdout,
        exitCode: null,
        kill() {
          stdin.destroy()
          stdout.destroy()
          child.emit('close')
        },
      })
      let count = 0
      stdin.on('data', (data) => {
        if (data.length === 3200 && data.some((v: number) => v !== 0)) count++
        if (count > 0) stdout.write('{"type":"partial","text":"Fresh snow"}\n')
      })
      stdin.on('end', () => stdout.end('{"type":"final","transcript":"Fresh snow tomorrow."}\n'))
      return child
    }) as typeof cp.spawn
  })
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true })
  await dialog.getByRole('navigation').getByRole('button', { name: 'Voice & microphone' }).click()
  await dialog.getByLabel('Live words', { exact: true }).selectOption('mac')
  await dialog.getByLabel('Speech language').selectOption('en-US')
  await expect(dialog.getByText('Speech model', { exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  const draft = page.locator('#composer')
  await draft.fill('Weather')
  await page.getByRole('button', { name: 'Start voice input' }).click()
  await expect(page.getByText('Fresh snow', { exact: true })).toBeVisible()
  await expect(draft).toHaveCount(0)
  await page.getByRole('button', { name: 'Discard recording' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-live', '0')
  await expect(draft).toHaveValue('Weather')
  await page.getByRole('button', { name: 'Start voice input' }).click()
  await expect(page.getByText('Fresh snow', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Finish recording' }).click()
  await expect(draft).toHaveValue('Weather Fresh snow tomorrow.')
  await expect(page.locator('html')).toHaveAttribute('data-live', '0')
  expect(server.calls.filter((c) => c.method === 'prompt.submit')).toHaveLength(0)
})

test('long live words leave the recording buttons within reach', async ({ hq: { page, resize } }) => {
  await jasper(page)
  await resize(1100, 700)
  await fakeInput(page)
  await page.getByRole('button', { name: 'Start voice input' }).click()
  const bar = page.locator('.compose-bar')
  const words = bar.locator('.listening .ellipsis')
  await expect(words).toBeVisible()
  await words.evaluate((el) => (el.textContent = 'Please leave the front door open. '.repeat(6)))
  expect(await bar.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
  await page.getByRole('button', { name: 'Discard recording' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-live', '0')
})
