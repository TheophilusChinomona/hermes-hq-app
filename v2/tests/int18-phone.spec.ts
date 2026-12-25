import { here } from './support/platform'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { _electron as electron, type Page, type TestInfo } from '@playwright/test'
import { expect, jasper, test, type Session } from './support/fixture'
import { bodyOf, PhoneFixture, testPhoneKey } from './support/samplehost'
import { record } from '../src/shared/identity'

test.skip(process.platform === 'linux', 'Phone controls in the Mac and Windows apps')
test.use({ visualReferences: true })

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const press = (page: Page, name: string) => button(page, name).press('Enter')
const setting = (page: Page) => page.getByRole('dialog', { name: 'Settings', exact: true })
const noSends = (hq: Session) => {
  expect(hq.server.calls.filter((c) => c.method === 'prompt.submit' || c.method === 'session.send')).toEqual(
    [],
  )
}
async function withService(hq: Session, work: (service: PhoneFixture) => Promise<void>) {
  const service = new PhoneFixture()
  const host = await service.serve()
  try {
    await hq.app.evaluate(({ systemPreferences, shell, dialog }, base) => {
      dialog.showMessageBoxSync = () => 1
      const opened: string[] = []
      Object.assign(globalThis, { phonePortals: opened })
      shell.openExternal = async (url) => {
        opened.push(url)
      }
      systemPreferences.canPromptTouchID = () => true
      systemPreferences.promptTouchID = async () => {}
      const next = globalThis.fetch
      globalThis.fetch = (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input)
        if (url.origin === 'https://api.samplehost.invalid') return next(base + url.pathname + url.search, init)
        if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
          throw Error('Only loopback fixtures are available')
        return next(input, init)
      }
    }, host.base)
    await work(service)
    noSends(hq)
  } finally {
    host.close()
  }
}
async function settings(page: Page, compact = false) {
  await button(page, 'Settings').click()
  if (compact) await button(page, 'Settings navigation').click()
  await setting(page)
    .getByRole('navigation', { name: 'Settings' })
    .getByRole('button', { name: 'Voice & microphone', exact: true })
    .click()
  await button(page, 'Phone calls').click()
}
async function search(page: Page) {
  await press(page, 'Search')
  const field = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
  await field.fill('Phone calls')
  await field.press('Enter')
  await expect(page.locator('.phone-settings')).toBeVisible()
}
async function openPhone(page: Page) {
  await press(page, 'Composer actions')
  await page.getByRole('menuitem', { name: 'Phone call', exact: true }).press('Enter')
  await expect(page.locator('.phone-dialog')).toBeVisible()
}
async function connect(page: Page) {
  await page.getByLabel('samplehost API key').fill(testPhoneKey)
  await press(page, 'Connect samplehost')
}
async function configure(page: Page, ask = false) {
  await search(page)
  await connect(page)
  await page.getByLabel('Calling for').fill('Jordan')
  await page.getByLabel('Phone assistant').selectOption('asst1')
  if (ask) {
    await page.getByRole('switch', { name: 'Ask during calls' }).press('Space')
    await page.getByLabel('Question webhook').fill('https://orders.example.org/private-question')
  }
  await press(page, 'Review phone setup')
  await press(page, 'Apply phone setup')
  await expect(page.getByText('Phone setup verified.')).toBeVisible()
  // These flows check that nothing is sent without the person. phone.spec.ts covers automatic results.
  const results = page.getByRole('switch', { name: 'Send Call Results to the Chat' })
  await results.press('Space')
  await expect(results).not.toBeChecked()
  await page.keyboard.press('Escape')
}
async function review(page: Page, recipient = 'Studio') {
  await page.getByLabel('Phone number', { exact: true }).fill('(212) 555-0142')
  await page.getByLabel('Recipient name (optional)').fill(recipient)
  await page.getByLabel('Call purpose').fill('Ask about Thursday.')
  await press(page, 'Review call')
  await expect(button(page, 'Back to edit')).toBeFocused()
}
async function capture(page: Page, info: TestInfo, name: string) {
  const target = page.locator('.phone-settings, .phone-dialog')
  await expect(target).toBeVisible()
  const overflow = await target.evaluate((element) =>
    [
      element,
      ...element.querySelectorAll(
        '.dialog-body,.phone-fields,.box,.phone-actions,.phone-choices,.phone-status',
      ),
    ]
      .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 1)
      .map((el) => el.className),
  )
  expect(overflow).toEqual([])
  const focused = target.locator('.box > .phone-actions button:focus-visible')
  if (await focused.count()) {
    const ringFits = await focused.evaluate((button) => {
      const box = button.closest('.box')!.getBoundingClientRect()
      const rect = button.getBoundingClientRect()
      const style = getComputedStyle(button)
      const inset = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset)
      return rect.left - box.left >= inset && box.right - rect.right >= inset
    })
    expect(ringFits).toBe(true)
  }
  if (await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches))
    await expect(page.locator('dialog[open]')).toHaveCSS('animation-name', 'none')
  await page.screenshot({ path: info.outputPath(name + '.png'), scale: 'css', animations: 'disabled' })
}

for (const compact of [false, true]) {
  test(
    'Phone settings verify the chosen number, repair and record only after approval at ' +
      (compact ? '520' : '1440') +
      'px',
    async ({ hq }, info) => {
      const { page, resize } = hq
      await withService(hq, async (service) => {
        await jasper(page)
        await resize(compact ? 520 : 1440, compact ? 500 : 900)
        await page.emulateMedia({ colorScheme: compact ? 'dark' : 'light', reducedMotion: 'reduce' })
        const before = await page
          .locator('.place-bar [data-place]')
          .evaluateAll((nodes) => nodes.map((n) => n.getAttribute('data-place')))
        expect(before.length).toBeGreaterThan(0)
        await page.locator('#composer').fill('Keep the samples for Jasper.')
        await settings(page, compact)
        await page.getByRole('button', { name: /Open samplehost portal/ }).press('Enter')
        await expect
          .poll(() =>
            hq.app.evaluate(
              () => (globalThis as typeof globalThis & { phonePortals: string[] }).phonePortals,
            ),
          )
          .toEqual(['https://portal.samplehost.invalid/'])
        service.respond = (path) => (path === 'phone_numbers' ? Response.json({ data: [] }) : undefined)
        await connect(page)
        await expect(page.getByText(/Activate a voice number/)).toBeVisible()
        await expect(button(page, 'Review phone setup')).toHaveCount(0)
        service.respond = undefined
        service.app.active = false
        service.line.connection_id = 'legacy'
        await press(page, 'Refresh')
        await page.getByLabel('Voice connection', { exact: true }).selectOption('app1')
        const repair = page.getByRole('switch', { name: 'Repair connection' })
        await expect(button(page, 'Review phone setup')).toBeDisabled()
        await repair.press('Space')
        await page.getByLabel('Calling for').fill('Jordan')
        await page.getByLabel('Phone assistant').selectOption('asst1')
        await page.getByRole('switch', { name: 'Record calls' }).press('Space')
        await press(page, 'Review phone setup')
        const review = page.locator('.phone-review')
        await expect(review).toContainText('incoming call routing')
        await expect(review).toContainText('Changes this assistant everywhere')
        await expect(review).toContainText('50 USD')
        await expect(button(page, 'Back to edit')).toBeFocused()
        await capture(page, info, compact ? 'repair-dark-520' : 'repair-light-1440')
        await page.keyboard.press('Escape')
        await expect(button(page, 'Review phone setup')).toBeFocused()
        await expect(page.getByLabel('Calling for')).toHaveValue('Jordan')
        await expect(repair).toBeChecked()
        expect(service.changes).toHaveLength(0)
        await press(page, 'Review phone setup')
        await press(page, 'Apply phone setup')
        await expect(page.getByText('Phone setup verified.')).toBeVisible()
        expect(service.changes.map((c) => c.path)).toEqual([
          'call_control_applications/app1',
          'ai/assistants/asst1',
          'phone_numbers/line1',
        ])
        await press(page, 'Check setup')
        await expect(page.getByText('Allowed destinations · US, CA')).toBeVisible()
        await expect(page.locator('.phone-settings .danger')).toHaveCount(0)
        await page.emulateMedia({ colorScheme: compact ? 'light' : 'dark', reducedMotion: 'reduce' })
        await capture(page, info, compact ? 'verified-light-520' : 'verified-dark-1440')
        await press(page, 'Replace API key')
        await page.getByLabel('samplehost API key').fill('invalid-synthetic-replacement')
        await press(page, 'Verify and replace')
        await expect(page.getByRole('alert')).toContainText('permissions')
        await expect(page.getByLabel('samplehost API key')).toHaveValue('')
        await press(page, 'Cancel')
        await press(page, 'Refresh')
        await expect(page.getByText(here('Recording matches this Mac'))).toBeVisible()
        await page.keyboard.press('Escape')
        await search(page)
        await expect(page.getByText('+12125550100', { exact: true })).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(page.locator('#composer')).toHaveValue('Keep the samples for Jasper.')
        await expect(page.locator('.chat-title')).toContainText('Jasper')
        expect(
          await page
            .locator('.place-bar [data-place]')
            .evaluateAll((nodes) => nodes.map((n) => n.getAttribute('data-place'))),
        ).toEqual(before)
        expect(service.count).toBe(0)
      })
    },
  )
}

test('A proposed call can be edited, canceled, refused and approved exactly once, with the right greeting and draft', async ({
  hq,
}, info) => {
  const { page, app, resize, server } = hq
  await withService(hq, async (service) => {
    const proposal =
      '[Check the studio](hermes://phone-call?to=%2B12125550142&goal=Ask%20for%20Tuesday&name=Studio&greeting=Is%20the%20studio%20open%3F&self=1)'
    const bad = '[Duplicate](hermes://phone-call?to=%2B12125550141&TO=%2B12125550142&goal=Ask)'
    const last = server.threads.get('jasper-main')!.at(-1)!
    Object.assign(last, {
      role: 'assistant',
      text: proposal + '\n\n' + bad,
      content: proposal + '\n\n' + bad,
    })
    await jasper(page)
    await page.locator('#composer').fill('Unsent studio draft')
    await configure(page)
    await resize(520, 500)
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
    await expect(page.locator('.phone-proposal')).toHaveCount(1)
    const link = button(page, 'Review call · Check the studio')
    await link.press('Enter')
    await expect(page.getByLabel('Phone number')).toBeFocused()
    await expect(page.getByLabel('Opening message (optional)')).toHaveValue('Is the studio open?')
    const self = page.getByRole('switch', { name: 'Call me directly' })
    await expect(self).toBeChecked()
    await self.press('Space')
    await press(page, 'Review call')
    await expect(button(page, 'Back to edit')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(page.getByLabel('Phone number')).toBeFocused()
    await page.getByLabel('Phone number').fill('212 555 0143')
    await page.getByLabel('Call purpose').fill('Ask for Thursday instead.')
    await press(page, 'Review call')
    await press(page, 'Cancel')
    await page.keyboard.press('Escape')
    await expect(page.locator('.phone-dialog')).toHaveCount(0)
    expect(service.count).toBe(0)
    await link.press('Enter')
    await self.press('Space')
    await page.getByLabel('Phone number').fill('212 555 0143')
    await page.getByLabel('Call purpose').fill('Ask for Thursday instead.')
    await press(page, 'Review call')
    await app.evaluate(({ systemPreferences }) => {
      systemPreferences.promptTouchID = async () => {
        throw Error('Simulated refusal')
      }
    })
    await press(page, 'Place call')
    await expect(page.getByRole('alert')).toContainText('approval cancelled')
    await expect(page.getByLabel('Phone number')).toHaveValue('212 555 0143')
    expect(service.count).toBe(0)
    await app.evaluate(({ systemPreferences }) => {
      systemPreferences.promptTouchID = async () => {}
    })
    await press(page, 'Review call')
    const preview = page.locator('.phone-review')
    await expect(preview).toContainText('Call Studio · +12125550143')
    await expect(preview).toContainText('Ask for Thursday instead.')
    await expect(preview).not.toContainText('Tuesday')
    await expect(preview).toContainText('AI assistant calling for Jordan. Is the studio open?')
    await expect(preview).toContainText('Ring up to 45 seconds · Call up to 30 minutes')
    await button(page, 'Place call').focus()
    await expect(preview.getByText('+12125550143', { exact: true })).toBeInViewport()
    await capture(page, info, 'exact-recipient-light-520')
    await page.keyboard.press('Enter')
    await expect(button(page, 'End call')).toBeVisible()
    await expect(page.getByText('Send guidance to the assistant')).toBeVisible()
    const dial = bodyOf(service, 'calls')
    expect(dial.to).toBe('+12125550143')
    expect(String(record(dial.assistant).instructions)).toContain('Ask for Thursday instead.')
    expect(String(record(dial.assistant).greeting)).toContain(
      'AI assistant calling for Jordan. Is the studio open?',
    )
    await page.keyboard.press('Escape')
    await resize(1440, 900)
    await page.getByTitle('Atlas', { exact: true }).click()
    await expect(page.locator('.chat-title')).toContainText('Atlas')
    await expect(page.locator('.phone-chip')).toHaveText('Return to active call')
    await page.locator('.phone-chip').press('Enter')
    await expect(page.locator('.chat-title')).toContainText('Jasper')
    await expect(page.locator('.phone-dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await settings(page)
    const opening = app.waitForEvent('window')
    await press(page, 'Open Settings in a separate window')
    const child = await opening
    await expect(child.locator('html')).toHaveAttribute('data-utility', 'settings')
    await expect(page.locator('.phone-settings')).toHaveCount(0)
    const active = button(child, 'Return to active call')
    await expect(active).toBeVisible()
    await page.getByTitle('Atlas', { exact: true }).click()
    await page.locator('#composer').fill('Separate Atlas call notes.')
    await active.press('Enter')
    await expect(page.locator('.chat-title')).toContainText('Jasper')
    await expect(page.locator('.phone-dialog')).toBeVisible()
    await expect(child.locator('.phone-dialog')).toHaveCount(0)
    await child.close()
    await page.getByLabel('Send guidance to the assistant').fill('Please ask about parking.')
    await page.getByLabel('Send guidance to the assistant').press('Enter')
    await expect(page.locator('.phone-transcript')).toContainText('Please ask about parking.')
    await press(page, 'End call')
    await button(page, 'End Call').click()
    await expect(page.locator('.phone-status')).toContainText('Finished')
    await page.keyboard.press('Escape')
    await expect(page.locator('#composer')).toHaveValue('Unsent studio draft')
    expect(service.count).toBe(1)
    expect(service.changes.map((c) => c.path.split('/').at(-1))).toEqual([
      'calls',
      'ai_assistant_add_messages',
      'hangup',
    ])
  })
})

test('Dropped dial stays pending, an explicit refusal is visible, and history can remove one local call', async ({
  hq,
}, info) => {
  const { page, resize } = hq
  await withService(hq, async (service) => {
    await jasper(page)
    await page.locator('#composer').fill('Do not replace.')
    await resize(520, 500)
    await configure(page)
    await openPhone(page)
    service.unknown = true
    await review(page)
    await press(page, 'Place call')
    await expect(page.locator('.phone-status')).toContainText('Check call status')
    await expect(button(page, 'Clear pending call')).toBeDisabled()
    await expect(button(page, 'End call')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await openPhone(page)
    await expect(page.getByLabel('Phone number')).toHaveCount(0)
    expect(service.count).toBe(1)
    await page.getByRole('switch', { name: 'Call no longer active' }).press('Space')
    await press(page, 'Clear pending call')
    await expect(page.getByText('You confirmed the call is no longer active in samplehost.')).toBeVisible()
    await press(page, 'All calls')
    service.unknown = false
    service.denied = true
    await review(page, 'Museum')
    await press(page, 'Place call')
    await expect(page.locator('.phone-status')).toContainText('Failed')
    await expect(page.getByText(/Check your samplehost balance/)).toBeVisible()
    await capture(page, info, 'declined-dark-520')
    await press(page, 'All calls')
    const find = page.getByLabel('Find a call')
    await find.fill('Museum')
    await expect(page.locator('.phone-dialog button.row').filter({ hasText: 'Studio' })).toHaveCount(0)
    await find.fill('212 555')
    await expect(page.locator('.phone-dialog button.row').filter({ hasText: '5550142' })).toHaveCount(2)
    await page.getByRole('button', { name: /Museum · / }).press('Enter')
    await press(page, 'Remove from history')
    await expect(button(page, 'Cancel')).toBeFocused()
    await press(page, 'Cancel')
    await press(page, 'Remove from history')
    await press(page, 'Remove call')
    await expect(page.getByRole('button', { name: /Studio · / })).toBeVisible()
    await expect(page.getByRole('button', { name: /Museum · / })).toHaveCount(0)
    await page.keyboard.press('Escape')
    await search(page)
    await page.getByRole('button', { name: /Disconnect samplehost/ }).press('Enter')
    await press(page, 'Remove key & settings')
    await expect(button(page, 'Connect samplehost')).toBeVisible()
    await expect(page.getByRole('button', { name: /Studio · / })).toBeVisible()
    await page.getByRole('button', { name: /Clear call history/ }).press('Enter')
    await press(page, 'Clear local history')
    await expect(page.getByRole('button', { name: /Studio · / })).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(page.locator('.phone-chip')).toHaveCount(0)
    await expect(page.locator('#composer')).toHaveValue('Do not replace.')
    expect(service.changes.map((c) => c.path)).toEqual(['calls', 'calls'])
  })
})

test('An interruption during supervision offers a retry with the same command and no false success', async ({
  hq,
}, info) => {
  const { page, resize } = hq
  await withService(hq, async (service) => {
    await jasper(page)
    await configure(page)
    await openPhone(page)
    await review(page, 'Very long fictional studio name '.repeat(3))
    await press(page, 'Place call')
    const guidance = page.getByLabel('Send guidance to the assistant')
    await expect(guidance).toBeVisible()
    await resize(520, 500)
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
    service.respond = (path) =>
      path.endsWith('/ai_assistant_add_messages')
        ? Response.json({ errors: [{}] }, { status: 503 })
        : undefined
    await guidance.fill('One more question.')
    await press(page, 'Send guidance')
    await expect(page.getByRole('alert')).toContainText('did not confirm')
    await expect(guidance).toHaveValue('One more question.')
    await expect(page.locator('.phone-transcript')).not.toContainText('One more question.')
    service.respond = undefined
    await press(page, 'Send guidance')
    await expect(page.locator('.phone-transcript')).toContainText('One more question.')
    const commands = service.changes.filter((c) => c.path.endsWith('/ai_assistant_add_messages'))
    expect(commands).toHaveLength(2)
    expect(commands[0].command).toBe(commands[1].command)
    service.respond = (path) =>
      path.endsWith('/hangup') ? Response.json({ errors: [{}] }, { status: 503 }) : undefined
    await press(page, 'End call')
    await button(page, 'End Call').click()
    await expect(page.locator('.phone-status')).toContainText('Ending')
    await expect(page.getByRole('alert')).toContainText('End request unconfirmed')
    await expect(page.getByText(/End request unconfirmed/)).toHaveCount(1)
    await expect(guidance).toHaveCount(0)
    await capture(page, info, 'interrupted-dark-520')
    service.respond = undefined
    await press(page, 'End call')
    await expect(page.locator('.phone-status')).toContainText('Finished')
    const stops = service.changes.filter((c) => c.path.endsWith('/hangup'))
    expect(stops).toHaveLength(2)
    expect(stops[0].command).toBe(stops[1].command)
    expect(service.count).toBe(1)
  })
})

test('Changing the caller number follows its connection and limits, and creates only the reviewed resources', async ({
  hq,
}, info) => {
  const { page, resize } = hq
  await withService(hq, async (service) => {
    await jasper(page)
    await resize(520, 500)
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
    const line = {
      ...service.line,
      id: 'line2',
      phone_number: '+14165550101',
      country_iso_alpha2: 'CA',
      connection_id: 'app2',
    }
    const app = {
      ...service.app,
      id: 'app2',
      application_name: 'Studio north',
      outbound: { outbound_voice_profile_id: 'out2' },
    }
    const outbound = {
      ...service.outbound,
      id: 'out2',
      name: 'Canada only',
      whitelisted_destinations: ['CA'],
    }
    const ok = (data: unknown) => Response.json({ data })
    const created = new Map<string, Record<string, unknown>>()
    const create = new Map([
      ['outbound_voice_profiles', 'out3'],
      ['call_control_applications', 'app3'],
      ['ai/assistants', 'asst3'],
    ])
    service.respond = (path, method) => {
      const id = create.get(path)
      if (method === 'POST' && id) {
        const row = { ...service.changes.at(-1)?.body, id }
        created.set(path + '/' + id, row)
        return ok(row)
      }
      if (method === 'GET' && created.has(path)) return ok(created.get(path))
      if (path === 'phone_numbers') return ok([service.line, line])
      if (path === 'phone_numbers/line2') {
        if (method === 'PATCH') line.connection_id = String(service.changes.at(-1)?.body.connection_id)
        return ok(line)
      }
      if (method !== 'GET') return
      if (path === 'call_control_applications') return ok([service.app, app])
      if (path === 'outbound_voice_profiles') return ok([service.outbound, outbound])
      if (path === 'call_control_applications/app2') return ok(app)
      if (path === 'outbound_voice_profiles/out2') return ok(outbound)
    }
    await search(page)
    await connect(page)
    await page.getByLabel('Caller number', { exact: true }).selectOption('line2')
    const connection = page.getByLabel('Voice connection', { exact: true })
    const profile = page.getByLabel('Outbound voice profile', { exact: true })
    await expect(connection).toHaveValue('app2')
    await page.getByRole('switch', { name: 'Repair connection' }).press('Space')
    await expect(profile).toHaveValue('out2')
    await connection.selectOption('new')
    await profile.selectOption('new')
    const country = page.getByLabel('Destination country', { exact: true })
    await expect(country).toHaveValue('CA')
    const submit = button(page, 'Review phone setup')
    await expect(submit).toBeDisabled()
    const events = page.getByLabel('Call events webhook', { exact: true })
    await events.fill('http://events.example.org/test')
    await submit.press('Enter')
    await expect(page.getByRole('alert')).toContainText('public HTTPS')
    await events.fill('https://events.example.org/private-setup')
    await country.fill('u')
    await expect(submit).toBeDisabled()
    await country.fill('ca')
    await submit.press('Enter')
    const summary = page.locator('.phone-review')
    await expect(summary).toContainText('+14165550101')
    await expect(summary).toContainText('CA only')
    await expect(summary).toContainText('events.example.org')
    await expect(summary).not.toContainText('private-setup')
    await expect(summary).not.toContainText('+12125550100')
    await capture(page, info, 'create-number-light-520')
    expect(service.changes).toEqual([])
    await press(page, 'Apply phone setup')
    await expect(page.getByText('Phone setup verified.')).toBeVisible()
    expect(service.changes.map((c) => c.path)).toEqual([
      'outbound_voice_profiles',
      'call_control_applications',
      'ai/assistants',
      'phone_numbers/line2',
    ])
    expect(bodyOf(service, 'outbound_voice_profiles').whitelisted_destinations).toEqual(['CA'])
    expect(bodyOf(service, 'phone_numbers/line2').connection_id).toBe('app3')
    expect(service.line.connection_id).toBe('app1')
    expect(service.app.application_name).toBe('Studio calls')
    expect(service.count).toBe(0)
    await page.keyboard.press('Escape')
    await openPhone(page)
    await review(page)
    await expect(page.locator('.phone-review')).toContainText('From +14165550101')
    await press(page, 'Cancel')
    expect(service.count).toBe(0)
  })
})

test('An interrupted question keeps the approved words once and only shares them with the transcript', async ({
  hq,
}, info) => {
  const { page, resize } = hq
  await withService(hq, async (service) => {
    await jasper(page)
    await configure(page, true)
    await openPhone(page)
    await review(page)
    await press(page, 'Place call')
    await press(page, 'Monday')
    const answer = page.getByLabel('Which day works?', { exact: true })
    await expect(answer).toHaveValue('Monday')
    service.respond = (path) =>
      path.endsWith('/ai_assistant_add_messages')
        ? Response.json({ errors: [{}] }, { status: 503 })
        : undefined
    await press(page, 'Send answer')
    await expect(page.getByRole('alert').filter({hasText: 'did not confirm'})).toBeVisible()
    await expect(answer).toHaveValue('Monday')
    const sent = service.changes.at(-1)!
    expect(sent.path).toMatch(/ai_assistant_add_messages$/)
    const tools = (sent.body.messages as Record<string, unknown>[]).filter((m) => m.role === 'tool')
    expect(tools).toHaveLength(2)
    service.messages.unshift(...tools)
    service.respond = undefined
    await press(page, 'Refresh call')
    await expect(page.getByLabel('Send guidance to the assistant')).toBeVisible()
    await press(page, 'End call')
    await button(page, 'End Call').click()
    await expect(page.locator('.phone-status')).toContainText('Finished')
    await page.keyboard.press('Escape')
    await page.locator('.phone-chip').press('Enter')
    const text = page.locator('.phone-transcript')
    await expect(text).toContainText('Which day works?')
    expect((await text.innerText()).split('Monday')).toHaveLength(2)
    await page.getByRole('button', { name: /^Review result/ }).press('Enter')
    const preview = page.locator('.phone-result')
    await expect(preview).not.toContainText('Which day works?')
    await page.getByRole('switch', { name: 'Include call transcript' }).press('Space')
    await expect(preview).toContainText('Which day works?')
    await expect(preview).toContainText('You — Monday')
    await resize(520, 500)
    await button(page, 'Add to draft').focus()
    await capture(page, info, 'answer-history-dark-520')
    expect(service.changes.filter((c) => c.path.endsWith('/ai_assistant_add_messages'))).toHaveLength(1)
    expect(service.count).toBe(1)
  })
})

// Set up the same isolated application home for separate Electron processes.
// Install the loopback interceptor before the app can restore any live calls.
test('A cold restart preserves one encrypted call, reconciles late speech and restores only the reviewed draft', async ({
  hq,
}, info) => {
  test.slow()
  const service = new PhoneFixture()
  const host = await service.serve()
  const root = join(hq.dir, 'restart')
  const boot = join(root, 'boot.cjs')
  await mkdir(root)
  const errors: string[] = []
  const launch = async () => {
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      HQ_BOT_TEST_HOME: root,
      HQ_BOT_HERMES: join(hq.dir, 'hermes'),
      HQ_BOT_NAME: 'Jordan Studio',
      HERMES_HOME: join(hq.dir, '.hermes'),
      HERMES_HQ_PUSH_DATA_DIR: join(hq.dir, '.hermes', 'plugin-data', 'hermes-hq-push'),
      HERMES_KANBAN_HOME: join(hq.dir, '.hermes'),
    }
    delete env.ELECTRON_RUN_AS_NODE
    const app = await electron.launch({
      args: ['--use-mock-keychain', '--force-device-scale-factor=1', boot],
      env: env as Record<string, string>,
    })
    try {
      const page = await app.firstWindow()
      page.on('pageerror', (err) => errors.push(err.message))
      await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
      await page.locator('.side-footer').getByRole('button', { name: /Connected/ }).waitFor()
      await page.getByTitle('Jasper', { exact: true }).waitFor()
      return { app, page }
    } catch (err) {
      await app.close()
      throw err
    }
  }
  try {
    await writeFile(
      boot,
      [
        'const {Notification,systemPreferences,dialog}=require("electron")',
        'dialog.showMessageBoxSync=()=>1',
        'Notification.prototype.show=()=>{}',
        'systemPreferences.canPromptTouchID=()=>true',
        'systemPreferences.promptTouchID=async()=>{}',
        'const next=globalThis.fetch',
        'globalThis.fetch=(input,init)=>{',
        'const url=new URL(input instanceof Request ? input.url : input)',
        'if(url.origin==="https://api.samplehost.invalid")return next(' +
          JSON.stringify(host.base) +
          '+url.pathname+url.search,init)',
        'if(url.hostname!=="127.0.0.1")throw Error("Only loopback fixtures are available")',
        'return next(input,init)}',
        'require(' + JSON.stringify(resolve('dist/electron/main.cjs')) + ')',
      ].join('\n'),
    )
    const first = await launch()
    try {
      await jasper(first.page)
      await first.page.locator('#composer').fill('Before restart.')
      await configure(first.page)
      await openPhone(first.page)
      await review(first.page)
      await press(first.page, 'Place call')
      await expect(first.page.locator('.phone-status')).toContainText('In progress')
      await expect(first.page.locator('.phone-transcript')).toContainText('Good afternoon.')
      await first.page.keyboard.press('Escape')
      await first.page.getByTitle('Atlas', { exact: true }).click()
      await expect(first.page.locator('.chat-title')).toContainText('Atlas')
      await first.page.locator('#composer').fill('Separate Atlas draft.')
      const warnings = await first.app.evaluate(({ app, BrowserWindow, dialog }) => {
        const calls: Electron.MessageBoxSyncOptions[] = []
        const previous = dialog.showMessageBoxSync
        dialog.showMessageBoxSync = (...args: unknown[]) => {
          calls.push(args.at(-1) as Electron.MessageBoxSyncOptions)
          return 0
        }
        try {
          BrowserWindow.getAllWindows()
            .find((w) => w.isVisible())!
            .close()
          app.quit()
        } finally {
          dialog.showMessageBoxSync = previous
        }
        return calls
      })
      expect(warnings.map((w) => w.buttons)).toEqual([
        ['Keep open', 'Close anyway'],
        ['Keep open', 'Quit anyway'],
      ])
      for (const warning of warnings) {
        expect(warning.detail).toMatch(/incur charges/)
        expect(warning.defaultId).toBe(0)
        expect(warning.cancelId).toBe(0)
      }
      await expect(first.page.locator('#composer')).toHaveValue('Separate Atlas draft.')
      expect(service.count).toBe(1)
      expect(service.changes.filter((c) => c.path.endsWith('/hangup'))).toHaveLength(0)
    } finally {
      await first.app.close()
    }
    const files = await readdir(join(root, 'phone'))
    expect(files).toHaveLength(1)
    const sealed = await readFile(join(root, 'phone', files[0]))
    for (const value of [
      'Studio',
      testPhoneKey,
      service.leg,
      service.control,
      'Good afternoon.',
      '+12125550142',
    ])
      expect(sealed.includes(value)).toBe(false)
    service.alive = false
    service.messages.unshift({
      role: 'user',
      text: 'Thursday is available.',
      sent_at: '2026-11-21T12:37:14Z',
    })
    const next = await launch()
    try {
      const { page } = next
      await expect(page.locator('.chat-title')).toContainText('Atlas')
      await expect(page.locator('#composer')).toHaveValue('Separate Atlas draft.')
      await expect(page.locator('body')).not.toContainText('Thursday is available.')
      await page.getByTitle('Jasper', { exact: true }).click()
      await expect(page.locator('.phone-chip')).toContainText('Finished')
      await expect(page.locator('#composer')).toHaveValue('Before restart.')
      await settings(page)
      const result = page.getByRole('button', { name: /Studio · \+12125550142/ })
      await expect(result).toHaveCount(1)
      await result.press('Enter')
      await expect(page.locator('.phone-transcript')).toContainText('Thursday is available.')
      await expect(page.locator('.phone-status')).toContainText('37s')
      await page.getByRole('button', { name: /^Review result/ }).press('Enter')
      await expect(page.locator('.phone-result')).not.toContainText('Thursday is available.')
      await page.getByRole('switch', { name: 'Include call transcript' }).press('Space')
      await expect(page.locator('.phone-result')).toContainText('Thursday is available.')
      await button(page, 'Add to draft').focus()
      await capture(page, info, 'restored-result-light-1440')
      await page.keyboard.press('Enter')
      await expect(page.locator('#composer')).toHaveValue(
        /^Before restart\.\n\nPhone call result.*Thursday is available\./s,
      )
      await page.locator('.phone-chip').press('Enter')
      await expect(page.getByRole('button', { name: /^Review result again/ })).toBeVisible()
    } finally {
      await next.app.close()
    }
    const last = await launch()
    try {
      const { page } = last
      await expect(page.locator('.chat-title')).toContainText('Jasper')
      const draft = await page.locator('#composer').inputValue()
      expect(draft.split('Phone call result')).toHaveLength(2)
      expect(draft.split('Thursday is available.')).toHaveLength(2)
      await expect(page.locator('.phone-chip')).toContainText('Finished')
      const recent = await page.evaluate(async () =>
        (await window.hq.call('phone', { profile: 'jasper', action: 'recent' })).calls?.map((c) => [
          c.sid,
          c.reported,
          c.state,
        ]),
      )
      expect(recent).toEqual([['jasper-main', true, 'finished']])
      await page.locator('.phone-chip').press('Enter')
      await page.getByRole('button', { name: /^Review result again/ }).press('Enter')
      await expect(button(page, 'Already in draft')).toBeDisabled()
      await page.keyboard.press('Escape')
      await page.getByTitle('Atlas', { exact: true }).click()
      await expect(page.locator('#composer')).toHaveValue('Separate Atlas draft.')
      await expect(page.locator('.phone-chip')).toHaveCount(0)
    } finally {
      await last.app.close()
    }
    expect(service.changes.map((c) => c.path)).toEqual(['calls'])
    expect(errors).toEqual([])
    noSends(hq)
  } finally {
    host.close()
  }
})
