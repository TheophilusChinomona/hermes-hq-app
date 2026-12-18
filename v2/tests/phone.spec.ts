import { test, expect, jasper } from './support/fixture'
import { PhoneFixture, testPhoneKey } from './support/samplehost'

test('Phone setup, assistant proposal, live questions, history and reviewed draft stay with the originating chat', async ({
  hq: { app, page, server, resize },
}, info) => {
  test.skip(process.platform !== 'darwin')
  test.setTimeout(60000)
  page.setDefaultTimeout(7500)
  const service = new PhoneFixture()
  const host = await service.serve()
  try {
    await app.evaluate(({ systemPreferences }, base) => {
      systemPreferences.canPromptTouchID = () => true
      systemPreferences.promptTouchID = async () => {}
      const next = globalThis.fetch
      globalThis.fetch = (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input)
        if (url.origin === 'https://api.samplehost.invalid') return next(base + url.pathname + url.search, init)
        return next(input, init)
      }
    }, host.base)
    const text =
      '[Ask the studio](hermes://phone-call?to=%2B12125550142&goal=Ask%20about%20appointments.&name=Studio&voicemail=leave)'
    Object.assign(server.threads.get('jasper-main')!.at(-1)!, { role: 'assistant', text, content: text })
    await jasper(page)
    await resize(520, 500)
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
    const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
    await page.locator('#composer').fill('Keep my draft.')
    await click('Search')
    const search = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
    await search.fill('Phone calls')
    await search.press('Enter')
    await page.getByLabel('Samplehost API key').fill(testPhoneKey)
    await click('Connect Samplehost')
    await page.getByLabel('Calling for').fill('Jordan')
    await page.getByLabel('Phone assistant').selectOption('asst1')
    await page.getByRole('switch', { name: 'Ask during calls' }).click()
    await page.getByLabel('Question webhook').fill('https://orders.example.org/private-question')
    await click('Review phone setup')
    await expect(page.locator('.phone-review .section-title').getByText('Review phone setup', { exact: true })).toBeVisible()
    expect(service.changes).toHaveLength(0)
    await page.screenshot({ path: info.outputPath('phone-setup.png') })
    await click('Apply phone setup')
    await expect(page.getByText('Phone setup verified.')).toBeVisible()
    await page.keyboard.press('Escape')
    await click('Composer actions')
    await page.getByRole('menuitem', { name: 'Phone call', exact: true }).click()
    await expect(page.getByLabel('Phone number')).toHaveValue('')
    await page.keyboard.press('Escape')
    const link = page.getByRole('button', { name: /Review call · Ask the studio/ })
    await link.focus()
    await link.press('Enter')
    await expect(page.getByLabel('Phone number')).toHaveValue('+12125550142')
    await expect(page.getByLabel('Call purpose')).toHaveValue('Ask about appointments.')
    await expect(page.getByRole('switch', { name: 'Leave a voicemail' })).toBeChecked()
    await click('Review call')
    await expect(page.getByText('Leave a brief voicemail if needed.')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Back to edit' })).toBeFocused()
    expect(service.count).toBe(0)
    await page.screenshot({ path: info.outputPath('phone-review.png') })
    await click('Place call')
    const choice = page.getByRole('button', { name: 'Monday', exact: true })
    await expect(choice).toBeVisible()
    expect(service.count).toBe(1)
    await page.keyboard.press('Escape')
    await page.locator('.phone-chip').click()
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
    await expect(choice).toBeVisible()
    await page.screenshot({ path: info.outputPath('phone-live.png') })
    await choice.click()
    await click('Send answer')
    await expect(page.getByText('Send guidance to the assistant')).toBeVisible()
    await click('End call')
    await expect(page.getByText('The shop has a Monday opening.')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.locator('#composer')).toHaveValue('Keep my draft.')
    await page.locator('.phone-chip').click()
    await page.getByRole('button', { name: /^Review result/ }).click()
    await expect(page.locator('.phone-result')).not.toContainText('Good afternoon')
    await page.getByRole('switch', { name: 'Include call transcript' }).click()
    await expect(page.locator('.phone-result')).toContainText('Good afternoon')
    await click('Add to draft')
    const draft = await page.locator('#composer').inputValue()
    expect(draft.startsWith('Keep my draft.\n\nPhone call result')).toBeTruthy()
    expect(draft).toContain('You — Monday')
    expect(service.count).toBe(1)
    expect(service.changes.map((c) => c.path)).toEqual([
      'calls',
      'calls/v3:control-id/actions/ai_assistant_add_messages',
      'calls/v3:control-id/actions/hangup',
    ])
    const content = await page.evaluate(() => document.body.textContent + JSON.stringify(localStorage))
    for (const secret of [testPhoneKey, 'control-id', 'private-leg', 'private-question'])
      expect(content).not.toContain(secret)
    expect(server.calls.some((c) => c.method === 'prompt.submit')).toBeFalsy()
  } finally {
    host.close()
  }
})
