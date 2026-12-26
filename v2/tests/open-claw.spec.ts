import { here } from './support/platform'
import { gateway, openStudio, sid, intro } from './support/open-claw'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, jasper, test } from './support/fixture'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const answer = 'The blue proof uses two inks.'

test.use({ visualReferences: true })
test('OpenClaw shares Bot Info, model controls and Jobs navigation without switching chats', async ({
  hq,
}, info) => {
  test.setTimeout(90000)
  const studio = await gateway(false)
  try {
    studio.methods['cron.list'] = () => ({ jobs: [] })
    studio.methods['skills.status'] = () => ({ skills: [] })
    studio.methods['memory.search'] = () => ({ results: [] })
    const profileId = 'jasper'
    const key = 'agent:jasper:main'
    const messages = hq.server.threads.get('jasper-main')!.map(({ role, text, timestamp }) => ({
      role,
      content: text,
      timestamp: Math.round(timestamp * 1000),
    }))
    const expected = { title: 'Jasper', message: messages.at(-1)!.content }
    const instructionsText = 'You are a helpful studio assistant.'
    // Give both accounts one primary Bot with the same built-in face.
    // Keep the real gateway routes, plan data and permissions on each side.
    const jasperRow = hq.server.profiles.find((row) => row.name === profileId)!
    hq.server.profiles = [{
      ...jasperRow,
      display_name: expected.title,
      is_default: true,
      ui_meta: { 'hermes-bots': { title: expected.title, pinned: true } },
    }]
    await hq.page.reload()
    let primary = 'fixture/studio'
    studio.methods['agents.list'] = () => ({
      defaultId: profileId,
      mainKey: 'main',
      agents: [{ id: profileId, identity: { name: expected.title }, model: { primary } }],
    })
    studio.methods['agents.update'] = (params) => {
      primary = params.model
      return { ok: true, agentId: params.agentId }
    }
    studio.methods['agents.files.get'] = ({ name }) => ({ file: { name, content: instructionsText } })
    studio.methods['models.list'] = () => ({
      models: ['studio', 'draft', 'review'].map((id) => ({ provider: 'fixture', id })),
    })
    studio.methods['projects.list'] = () => ({ projects: [] })
    studio.methods['exec.approvals.get'] = () => ({ file: { agents: {} } })
    const sessionInfo = {
      key,
      agentId: profileId,
      sessionId: 'one',
      updatedAt: Date.now() - 30000,
      lastMessagePreview: expected.message,
      modelProvider: 'fixture',
      model: 'studio',
    }
    studio.methods['sessions.list'] = () => ({ sessions: [sessionInfo] })
    studio.methods['chat.history'] = () => ({ sessionKey: key, sessionId: 'one', messages, sessionInfo })
    studio.methods['usage.status'] = () => ({
      providers: [
        {
          provider: 'fictional',
          displayName: 'Studio quota',
          windows: [{ label: 'Monthly allowance', usedPercent: 25, resetAt: Date.now() + 86_400_000 }],
        },
      ],
    })
    const page = await openStudio(hq, studio, true, expected)
    const draft = page.locator('#composer')
    await draft.fill('Review the proof')
    const profile = page.getByRole('main', { name: 'Bot Info' })
    const brain = profile.getByRole('tab', { name: 'Brain' })
    const section = page.getByLabel('OpenClaw section')
    const enter = async (target: Page) => {
      if (!(await button(target, 'Manage Bot').isVisible())) await button(target, 'Inspector').click()
      await button(target, 'Manage Bot').click()
      await expect(target.getByRole('tab', { name: 'Brain' })).toHaveAttribute('aria-selected', 'true')
    }
    await enter(page)
    await page.screenshot({ path: info.outputPath('oc-profile-compact.png'), scale: 'css' })
    await brain.press('ArrowRight')
    await expect(profile.getByRole('tab', { name: 'Instructions' })).toBeFocused()
    const instructions = profile.getByRole('textbox', { name: 'Bot instructions' })
    await expect(instructions).toHaveValue(instructionsText)
    await expect(instructions).not.toBeEditable()
    await profile.getByRole('button', { name: /Agent files/ }).click()
    await expect(section).toHaveValue('agentFiles')
    await page.keyboard.press('Escape')
    await profile.getByRole('tab', { name: 'Instructions' }).press('ArrowRight')
    await profile.getByRole('button', { name: 'Jobs', exact: true }).click()
    await expect(section).toHaveValue('schedules')
    await page.keyboard.press('Escape')
    await profile.getByRole('tab', { name: 'Activity' }).press('End')
    await expect(profile.getByRole('button', { name: /OpenClaw gateway/ })).toContainText('Print shop')
    await profile.getByRole('tab', { name: 'Profile & connections' }).press('Home')
    await profile.getByRole('button', { name: /Model & effort/ }).click()
    const model = page.getByRole('dialog', { name: 'Model', exact: true })
    await expect(model).toContainText('Jasper · This chat only')
    await button(page, 'Thinking & controls').click()
    await expect(model).toContainText('Studio quota')
    await page.keyboard.press('Escape')
    await button(page, 'Close Bot Info').click()
    await expect(draft).toHaveValue('Review the proof')
    for (const [target, name] of [
      [hq.page, 'hermes'],
      [page, 'oc'],
    ] as const) {
      const win = await hq.app.browserWindow(target)
      try {
        await win.evaluate((w) => {
          w.setSize(1060, 812)
          w.focus()
        })
      } finally {
        await win.dispose()
      }
      await target.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
      await expect(target.locator('#composer')).toBeVisible()
      await expect(target.locator('.message')).toHaveCount(messages.length)
      if (target === hq.page) await target.locator('#composer').fill('Review the proof')
      await target.mouse.move(10, 10)
      await target.screenshot({ path: info.outputPath(name + '-chat.png'), scale: 'css' })
      await enter(target)
      await expect(target.locator('.profile-model')).toBeVisible()
      await target.screenshot({ path: info.outputPath(name + '-profile.png'), scale: 'css' })
      const infoPage = target.getByRole('main', { name: 'Bot Info' })
      await infoPage.screenshot({ path: info.outputPath(name + '-brain.png'), scale: 'css' })
      await infoPage.getByRole('button', { name: /Default model/ }).click()
      const picker = target.getByRole('dialog', { name: 'Bot model' })
      await expect(picker.locator('.model-choice')).toHaveCount(3)
      await expect(picker.locator('.model-choice[title="studio"]')).toContainText('Current')
      await picker.screenshot({ path: info.outputPath(name + '-model.png'), scale: 'css' })
      await target.keyboard.press('Escape')
      await infoPage.getByRole('tab', { name: 'Activity' }).click()
      await expect(infoPage.getByRole('button', { name: 'Projects', exact: true })).toBeVisible()
      await target.screenshot({ path: info.outputPath(name + '-activity.png'), scale: 'css' })
      await target.getByRole('tab', { name: 'Instructions' }).click()
      await expect(target.getByRole('textbox', { name: 'Bot instructions' })).toHaveValue(instructionsText)
      await target.screenshot({ path: info.outputPath(name + '-instructions.png'), scale: 'css' })
      await button(target, 'Close Bot Info').click()
    }
    const bar = page.locator('.place-bar')
    const more = bar.getByRole('button', { name: 'More', exact: true })
    const workspace = page.getByRole('region', { name: 'Workspace', exact: true })
    for (const [name, tool] of [['Jobs', 'schedules'], ['Projects', 'projects']] as const) {
      if (name === 'Projects') {
        await more.click()
        await workspace.getByRole('button', { name: 'Pin Projects', exact: true }).click()
        await page.keyboard.press('Escape')
      }
      for (const route of ['pin', 'More', 'search']) {
        if (route === 'pin') await bar.getByRole('button', { name, exact: true }).click()
        else if (route === 'More') {
          await more.click()
          await workspace.getByRole('button', { name, exact: true }).click()
        } else {
          await button(page, 'Search').click()
          const query = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
          await query.fill(name)
          await expect(page.getByRole('option').first().locator('strong')).toHaveText(name)
          await query.press('Enter')
        }
        await expect(section).toHaveValue(tool)
        await page.keyboard.press('Escape')
        await expect(draft).toHaveValue('Review the proof')
      }
    }
    await enter(page)
    const defaultModel = profile.getByRole('button', { name: /Default model/ })
    await defaultModel.click()
    const picker = page.getByRole('dialog', { name: 'Bot model' })
    await expect(picker).toContainText('Jasper · OpenClaw agent')
    await picker.locator('.model-choice[title="draft"]').click()
    await button(page, 'Save model').click()
    await expect(picker.getByRole('alert')).toContainText('shared default for @jasper')
    expect(studio.calls.filter(({ method }) => method === 'agents.update')).toHaveLength(0)
    await picker.locator('.model-choice[title="review"]').click()
    await expect(button(page, 'Confirm')).toHaveCount(0)
    await button(page, 'Save model').click()
    await expect(picker.getByRole('alert')).toContainText('Model · review')
    await button(page, 'Confirm').click()
    await expect(picker).toBeHidden()
    await expect(defaultModel).toContainText('Review')
    await expect(profile.getByRole('button', { name: /Model & effort/ })).toContainText('Studio')
    expect(studio.calls.filter(({ method }) => method === 'agents.update').map((c) => c.params)).toEqual([
      { agentId: profileId, model: 'fixture/review' },
    ])
    await button(page, 'Close Bot Info').click()
    await expect(draft).toHaveValue('Review the proof')
    expect(
      studio.calls.some(({ method }) =>
        ['chat.send', 'sessions.patch', 'session.stats', 'config.patch', 'profiles.configure'].includes(
          method,
        ),
      ),
    ).toBe(false)
  } finally {
    studio.close()
  }
})

test('Chat access never presents the session picker as an editable Bot default', async ({ hq }) => {
  const studio = await gateway(false)
  try {
    studio.methods['agents.update'] = () => ({ ok: true })
    const page = await openStudio(hq, studio)
    await button(page, 'Inspector').click()
    await button(page, 'Manage Bot').click()
    const info = page.getByRole('main', { name: 'Bot Info' })
    await expect(info.getByRole('button', { name: /Default model/ })).toBeDisabled()
    await info.getByRole('button', { name: /Model & effort/ }).click()
    await expect(page.getByRole('dialog', { name: 'Model', exact: true })).toContainText(
      'Nova · This chat only',
    )
    expect(studio.calls.filter(({ method }) => method === 'agents.update')).toEqual([])
  } finally {
    studio.close()
  }
})

test('OpenClaw pairs in HQ, streams into the selected chat and keeps each gateway’s drafts separate', async ({
  hq: { page, app, server, resize },
}, info) => {
  const studio = await gateway()
  try {
    await jasper(page)
    await page.locator('#composer').fill('Keep this in Hermes')
    await button(page, 'Search').click()
    const search = page.getByRole('combobox')
    await search.fill('open claw')
    await expect(page.getByRole('option').first()).toContainText('Connect to OpenClaw')
    await page.getByRole('option', { name: /Connect to OpenClaw/ }).click()
    const dialog = page.getByRole('dialog', { name: 'Connect to OpenClaw' })
    const address = dialog.getByLabel('Gateway address')
    await expect(address).toBeFocused()
    await resize(520, 500)
    await button(page, here('Use this Mac · port 18789')).click()
    await expect(address).toHaveValue('ws://127.0.0.1:18789')
    await button(page, 'Password').click()
    await expect(dialog.getByLabel('Gateway password')).toBeFocused()
    await page.screenshot({ path: info.outputPath('signin.png'), scale: 'css' })
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await resize(1200, 800)
    await page.locator('.place-bar').getByRole('button', { name: 'More' }).click()
    await page
      .getByRole('group', { name: 'More destinations' })
      .getByRole('button', { name: 'Gateways', exact: true })
      .click()
    await button(page, 'Connect to OpenClaw').click()
    await address.fill('ws://studio.example.com')
    const token = dialog.getByLabel('Gateway token')
    await address.press('Tab')
    await expect(dialog.getByRole('alert')).toContainText('Use wss://')
    await token.fill('invalid-address')
    await expect(button(page, 'Connect')).toBeDisabled()
    await expect(dialog.getByRole('alert')).toContainText('Use wss://')
    await address.fill(studio.address)
    await expect(address).toHaveValue(studio.address)
    await expect(token).toHaveValue('')
    await dialog.getByLabel('Gateway name (optional)').fill('Print shop')
    await token.fill('fictional-token')
    await token.press('Enter')
    await expect(dialog.getByText('openclaw devices approve pair-301')).toBeVisible()
    await expect(dialog.getByRole('status')).toContainText('Waiting for approval')
    await page.screenshot({ path: info.outputPath('pairing.png'), scale: 'css' })
    // Nothing to press: HQ checks again and connects once the owner approves.
    await expect(dialog).toBeHidden()
    await expect.poll(() => app.windows().length).toBe(2)
    const remote = app.windows().find((w) => w !== page)!
    remote.on('pageerror', (e) => server.errors.push(e.message))
    remote.on('console', (e) => {
      if (e.type() === 'error') server.errors.push(e.text().slice(0, 250))
    })
    try {
      await remote.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
      await expect(remote.locator('.chat-title')).toContainText('Nova')
      await expect(remote.getByText(intro, { exact: true }).last()).toBeVisible()
      await expect(remote.locator('body')).not.toContainText('Private chain')
      expect(studio.auth[0].device.id).toBe(studio.auth[1].device.id)
      expect(studio.auth[2].auth).toEqual({ deviceToken: 'fictional-device' })
      const directory = await remote.evaluate(() => window.hq.call('gatewayList', undefined))
      expect(directory.gateways).toMatchObject([{ engine: 'openclaw', name: 'Print shop' }])
      expect(JSON.stringify(directory)).not.toMatch(/fictional-|privateKey/)
      await remote.screenshot({ path: info.outputPath('chat.png'), scale: 'css' })
      const composer = remote.locator('#composer')
      await composer.fill('How many inks?')
      await composer.press('Enter')
      const call = (name: string) => studio.calls.find((c) => c.method === name)?.params
      await expect.poll(() => call('chat.send')).toMatchObject({ sessionKey: sid, message: 'How many inks?' })
      const runId = call('chat.send')!.idempotencyKey
      const reply = { runId, sessionKey: sid }
      studio.event('chat', {
        ...reply,
        seq: 1,
        state: 'delta',
        message: { role: 'assistant', content: 'The blue draft' },
      })
      await expect(remote.getByText('The blue draft', { exact: true })).toBeVisible()
      studio.event('exec.approval.requested', {
        sessionKey: sid,
        id: 'ask-1',
        expiresAtMs: Date.now() + 60000,
        request: {
          agentId: 'main',
          command: 'echo sample',
          allowedDecisions: ['deny', 'allow-once', 'allow-always'],
        },
      })
      const prompt = remote.getByRole('group', { name: 'OpenClaw request' })
      await expect(prompt).toContainText('echo sample')
      await expect(prompt).not.toContainText(/always/i)
      await expect(prompt).toContainText('Respond in OpenClaw.')
      await expect(prompt.getByRole('button', {name:/Allow|Deny/})).toHaveCount(0)
      studio.event('exec.approval.resolved',{id:'ask-1',sessionKey:sid})
      await expect(prompt).toHaveCount(0)
      const message = { role: 'assistant', content: answer, timestamp: Date.now() }
      studio.messages.push(message)
      studio.event('chat', { ...reply, seq: 2, state: 'final', message })
      await expect(remote.getByText(answer, { exact: true }).last()).toBeVisible()
      await expect(remote.locator('body')).not.toContainText('The blue draft')
      await remote.locator('.assistant .bubble').filter({ hasText: answer }).last().click({ button: 'right' })
      await remote.getByRole('menuitem', { name: 'Save to Library' }).click()
      await composer.fill('Keep this in OpenClaw')
      await button(remote, 'Sessions').click()
      const drawer = remote.getByRole('complementary', { name: 'Sessions', exact: true })
      await expect(drawer.getByRole('button', { name: 'Projects', exact: true })).toHaveCount(0)
      await expect(drawer).toContainText('Studio notes')
      await expect(drawer).not.toContainText('0 messages')
      await drawer.getByText('Studio notes', { exact: true }).first().click()
      await expect(remote.getByText('The press arrives on Friday.', { exact: true }).last()).toBeVisible()
      await expect(composer).toHaveValue('')
      await remote.getByText('Bot Chat', { exact: true }).first().click()
      await expect(composer).toHaveValue('Keep this in OpenClaw')
      await expect(page.locator('#composer')).toHaveValue('Keep this in Hermes')
      await expect(page.locator('.chat-title')).toContainText('Jasper')
      await button(remote, 'Model and controls for Nova').click()
      const picker = remote.getByRole('dialog', { name: 'Model', exact: true })
      await expect(picker.getByRole('button', { name: 'Prices' })).toHaveCount(0)
      await picker.locator('button[title="proofreader"]').click()
      await button(remote, 'Use model').click()
      await expect.poll(() => call('sessions.patch')).toMatchObject({ key: sid, model: 'sample/proofreader' })
      await expect(picker).toBeHidden()
      // A streamed bubble gets a permanent entry id on a fresh history load.
      await remote.reload()
      await expect(remote.getByText(answer, { exact: true }).last()).toBeVisible()
      const library = remote.getByRole('tab', { name: 'Library' })
      if (!(await library.isVisible())) await button(remote, 'Inspector').click()
      await library.click()
      await remote.locator('.library .row').filter({ hasText: answer }).first().click()
      const saved = remote.getByRole('dialog', { name: 'Saved message' })
      await expect(saved).toContainText(answer)
      await remote.keyboard.press('Escape')
      await expect(composer).toHaveValue('Keep this in OpenClaw')
      await button(remote, 'Start a new chat').click()
      await expect(composer).toHaveValue('')
      await composer.fill('Check the proof')
      await composer.press('Enter')
      await expect.poll(() => call('sessions.create')).toMatchObject({ agentId: 'main' })
      const fresh = call('sessions.create')!.key
      expect(fresh).toMatch(/^agent:main:hq-/)
      await expect.poll(() => studio.calls.filter((c) => c.method === 'chat.send').length).toBe(2)
      const started = studio.calls.findLast((c) => c.method === 'chat.send')!.params
      expect(started).toMatchObject({ sessionKey: fresh, message: 'Check the proof', deliver: false })
      await button(remote, 'Stop reply').click()
      await expect
        .poll(() => call('chat.abort'))
        .toMatchObject({ sessionKey: fresh, runId: started.idempotencyKey })
      studio.event('chat', { sessionKey: fresh, runId: started.idempotencyKey, seq: 1, state: 'aborted' })
      await expect(button(remote, 'Stop reply')).toHaveCount(0)
      await remote.getByText('Bot Chat', { exact: true }).first().click()
      await expect(composer).toHaveValue('Keep this in OpenClaw')
      expect(
        studio.calls
          .map((c) => c.method)
          .filter(
            (m) =>
              ![
                'agents.list',
                'sessions.list',
                'chat.history',
                'chat.send',
                'approval.resolve',
                'models.list',
                'sessions.patch',
                'sessions.create',
                'chat.abort',
              ].includes(m),
          ),
      ).toEqual([])
      await expect(
        remote.evaluate(() => window.hq.rpc('main', 'session.stats', { session_id: 'agent:main:main' })),
      ).rejects.toThrow()
      await expect(
        remote.evaluate(() => window.hq.call('jobDetails', { id: 'test', profile: 'main', action: 'get' })),
      ).rejects.toThrow(/Hermes gateway/)
      studio.event('exec.approval.requested', {
        sessionKey: sid,
        id: 'ask-2',
        expiresAtMs: Date.now() + 60000,
        request: { agentId: 'main', command: 'echo second' },
      })
      await expect(prompt).toContainText('echo second')
      studio.disconnect(true)
      await prompt.getByRole('button', { name: 'Refresh chat' }).click()
      await expect(prompt).toHaveCount(0)
      await expect(remote.locator('.offline-toast')).toHaveCount(0)
      await expect
        .poll(() => remote.evaluate(async () => (await window.hq.call('host', undefined)).deviceReadOnly))
        .toBe(true)
      await expect(composer).toHaveValue('Keep this in OpenClaw')
      await expect(remote.locator('.chat-tabs')).toContainText('Studio notes')
      await expect(remote.locator('.bubble').filter({ hasText: 'Check the proof' })).toHaveCount(0)
      expect(studio.calls.filter((c) => c.method === 'approval.resolve')).toHaveLength(0)
    } finally {
      await remote.screenshot({ path: info.outputPath('last.png'), scale: 'css' })
    }
  } finally {
    studio.close()
  }
})

test.describe('OpenClaw in a fresh HQ window', () => {
  test.use({ gatewayOffline: true, withWorkspace: true })
  test('Welcome, optional Workspace tools, reauthentication and read-only browsing stay in the selected account', async ({
    hq: { page, app, server },
  }, info) => {
    const studio = await gateway(false)
    try {
      await page.getByRole('button', { name: /Connect to OpenClaw/ }).click()
      const login = page.getByRole('dialog', { name: 'Connect to OpenClaw' })
      await button(page, 'Setup code').click()
      const code = login.getByLabel('OpenClaw setup code')
      await expect(code).toBeFocused()
      await code.fill('not-a-valid-code')
      await expect(button(page, 'Connect')).toBeDisabled()
      await expect(login.getByRole('alert')).toContainText('complete OpenClaw setup code')
      await code.fill(
        Buffer.from(JSON.stringify({ url: studio.address, bootstrapToken: 'temporary-grant' })).toString(
          'base64url',
        ),
      )
      await expect(login.getByRole('status')).toContainText(studio.address)
      await expect(login).not.toContainText('temporary-grant')
      expect(studio.auth.length).toBe(0)
      await page.screenshot({ path: info.outputPath('setup-code.png'), scale: 'css' })
      await code.press('Enter')
      await expect.poll(() => app.windows().length).toBe(2)
      const remote = app.windows().find((w) => w !== page)!
      remote.on('pageerror', (e) => server.errors.push(e.message))
      remote.on('console', (e) => {
        if (e.type() === 'error') server.errors.push(e.text().slice(0, 250))
      })
      await remote.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
      await expect(remote.locator('.chat-title')).toContainText('Nova')
      if (process.platform === 'darwin') {
        const tabs = await remote.evaluate(() => window.hq.call('gatewayTabs', {}))
        expect(tabs.gateways.map((g) => g.id)).toContain(tabs.id)
        expect(tabs.available).toBe(true)
      }
      await expect(remote.getByText('Choose an available gateway tab.')).toHaveCount(0)
      expect(studio.auth[0].auth).toEqual({ bootstrapToken: 'temporary-grant' })
      expect(studio.auth[1].auth).toEqual({ deviceToken: 'fictional-device' })
      const draft = remote.locator('#composer')
      await draft.fill('Private draft')
      const rail = remote.locator('.place-bar')
      await rail.getByRole('button', { name: 'More', exact: true }).click()
      const menu = remote.getByRole('group', { name: 'More destinations' })
      await expect(menu.getByRole('region', { name: 'Marketplace' })).toHaveCount(0)
      await expect(menu.getByRole('button', { name: 'Jobs', exact: true })).toHaveCount(0)
      await menu.getByRole('button', { name: 'Pin Workboard', exact: true }).click()
      await menu.getByRole('button', { name: 'Workboard', exact: true }).click()
      await expect(menu).toBeHidden()
      const pinnedBoard = rail.locator('[data-place="openclaw:workboard"]')
      const section = remote.getByLabel('OpenClaw section')
      await expect(section).toHaveValue('workboard')
      await remote.keyboard.press('Escape')
      await expect(pinnedBoard).toBeVisible()
      await pinnedBoard.click()
      await expect(section).toHaveValue('workboard')
      await remote.keyboard.press('Escape')
      await expect(draft).toHaveValue('Private draft')
      await button(remote, 'Settings').click()
      const panel = remote.getByRole('dialog', { name: 'Settings', exact: true })
      await expect(panel.getByRole('button', { name: 'Models', exact: true })).toBeVisible()
      await expect(panel.getByText('Hermes services')).toHaveCount(0)
      await expect(panel.getByRole('alert')).toHaveCount(0)
      await remote.screenshot({ path: info.outputPath('settings.png'), scale: 'css' })
      await panel.getByRole('button', { name: 'Models', exact: true }).click()
      await expect(section).toHaveValue('providers')
      await panel.getByRole('button', { name: 'OpenClaw tools' }).click()
      await expect(panel.getByText(/Healthy/)).toBeVisible()
      await panel.getByLabel('OpenClaw section').selectOption('agentFiles')
      await panel.getByRole('button', { name: /SOUL.md/ }).click()
      await expect(panel.getByText('Fictional notes for main')).toBeVisible()
      await panel.getByRole('button', { name: 'General', exact: true }).click()
      await panel.getByRole('button', { name: /^Gateways / }).click({ timeout: 5000 })
      await remote.getByRole('button', { name: /Sign in again/ }).click()
      const form = remote.getByRole('dialog', { name: 'Sign in to OpenClaw again' })
      await expect(form.getByLabel('Gateway address')).toHaveAttribute('readonly', '')
      await button(remote, 'Password').click()
      await form.getByLabel('Gateway password').fill('fictional-password')
      await form.getByLabel('Gateway password').press('Enter')
      await expect(form).toBeHidden()
      await expect.poll(() => studio.auth.at(-1)?.auth).toEqual({ deviceToken: 'reenrolled-device' })
      expect(new Set(studio.auth.map((a) => a.device.id)).size).toBe(1)
      await expect(panel).toBeVisible()
      await remote.keyboard.press('Escape')
      await expect(draft).toHaveValue('Private draft')
      await expect(remote.evaluate(() => window.hq.call('edit', { profile: 'main', changes: { name: 'Notebook' } }))).rejects.toThrow(/management access/)
      await remote.evaluate(() => window.hq.call('edit', { profile: 'maple', changes: { hidden: true } }))
      const win = await app.browserWindow(remote)
      await win.evaluate((w) => w.setSize(520, 500))
      await win.dispose()
      await remote.waitForFunction(() => innerWidth === 520)
      await remote.screenshot({ path: info.outputPath('small.png'), scale: 'css' })
      await rail.getByRole('button', { name: 'Gateways', exact: true }).click()
      const access = remote.getByRole('switch', { name: 'Read-only gateway' })
      await access.click()
      await expect(access).toHaveAttribute('aria-checked', 'true')
      await remote.keyboard.press('Escape')
      await expect(button(remote, 'Send message')).toBeDisabled()
      await expect(
        remote.evaluate(() =>
          window.hq.call('send', {
            profile: 'main',
            sid: 'agent:main:main',
            files: [],
            text: 'Do not send',
            id: 'readonly',
          }),
        ),
      ).rejects.toThrow(/Read-only gateway/)
      await remote.close()
      const directory = await page.evaluate(() => window.hq.call('gatewayDirectory', { refresh: true }))
      const saved = directory.find((group) => group.id)!
      expect(saved.bots.map((b) => b.name)).toEqual(['Nova'])
      expect(JSON.stringify(saved)).not.toMatch(/Private draft|proofs|fictional|password|reenrolled/)
      expect(studio.calls.findLast((c) => c.method === 'sessions.list')?.params).toMatchObject({
        includeLastMessage: false,
        includeDerivedTitles: false,
      })
      await page.evaluate((id) => window.hq.call('gatewayUse', { id }), saved.id)
      await expect.poll(() => app.windows().length).toBe(2)
      const reopened = app.windows().find((w) => w !== page)!
      await expect(reopened.locator('.chat-title')).toContainText('Nova')
      await expect(reopened.locator('#composer')).toHaveValue('Private draft')
      await expect(button(reopened, 'Send message')).toBeDisabled()
      expect(studio.calls.filter((c) => c.method === 'chat.send')).toHaveLength(0)
    } finally {
      studio.close()
    }
  })
})

test('Cancelling leaves no saved device, and a gateway-issued read-only grant cannot be unlocked on the Mac', async ({
  hq: { page, app },
}, info) => {
  const studio = await gateway(false, true)
  studio.methods['skills.status'] = () => ({ skills: [{ name: 'Proofreading', skillKey: 'proof' }] })
  try {
    await button(page, 'Search').click()
    const search = page.getByRole('combobox')
    await search.fill('OpenClaw')
    await search.press('Enter')
    const dialog = page.getByRole('dialog', { name: 'Connect to OpenClaw' })
    await dialog.getByLabel('Gateway address').fill(studio.address)
    const token = dialog.getByLabel('Gateway token')
    await token.fill('pause-sign-in')
    await token.press('Enter')
    await expect.poll(() => studio.auth.length).toBe(1)
    const cancel = button(page, 'Cancel sign-in')
    await expect(cancel).toBeFocused()
    await cancel.press('Enter')
    await expect(token).toHaveValue('')
    await expect(dialog.getByLabel('Gateway address')).toHaveValue(studio.address)
    expect(
      await page.evaluate(async () => (await window.hq.call('gatewayList', undefined)).gateways),
    ).toEqual([])
    await token.fill('view-only')
    await token.press('Enter')
    await expect.poll(() => app.windows().length).toBe(2)
    const remote = app.windows().find((w) => w !== page)!
    await expect(remote.locator('.chat-title')).toContainText('Nova')
    expect(studio.auth[0].device.id).not.toBe(studio.auth[1].device.id)
    await button(remote, 'More').click()
    const market = remote.getByRole('region', { name: 'Installed', exact: true })
    await expect(remote.getByRole('region', { name: 'Marketplace' })).toHaveCount(0)
    await expect(market.locator('.place-option')).toHaveCount(1)
    await remote
      .locator('#workspace-more')
      .screenshot({ path: info.outputPath('installed.png'), scale: 'css' })
    const skills = market.getByRole('button', { name: 'Skills', exact: true })
    await expect(skills).toHaveAccessibleDescription('Installed skills')
    await skills.click()
    await expect(remote.getByLabel('OpenClaw section')).toHaveValue('skillManager')
    await expect(remote.getByText('Proofreading', { exact: true })).toBeVisible()
    await expect(button(remote, 'Search ClawHub')).toHaveCount(0)
    await remote.keyboard.press('Escape')
    await button(remote, 'Search').click()
    await remote.getByRole('combobox').fill('ClawHub')
    await expect(remote.getByRole('option')).toHaveCount(0)
    await remote.getByRole('combobox').fill('')
    await remote.keyboard.press('Escape')
    expect(studio.calls.some(({ method }) => method === 'skills.search')).toBe(false)
    await remote.locator('.place-bar').getByRole('button', { name: 'Gateways', exact: true }).click()
    const lock = remote.getByRole('switch', { name: 'Read-only gateway' })
    await expect(lock).toHaveAttribute('aria-checked', 'true')
    await expect(lock).toBeDisabled()
    await expect(remote.getByText(/OpenClaw gave this device read-only access/)).toBeVisible()
    await expect(remote.evaluate(() =>
      window.hq.call('edit', { profile: 'maple', changes: { name: 'Maple studio' } }),
    )).rejects.toThrow(/Read-only gateway/)
    const local = await remote.evaluate(() =>
      window.hq.call('edit', { profile: 'maple', changes: { description: 'My studio' } }),
    )
    expect(local.description).toBe('My studio')
    expect(studio.calls.some((c) => c.method === 'agents.update')).toBe(false)
    expect(await remote.evaluate(() => window.hq.call('gatewayReadOnly', { enabled: false }))).toBe(true)
    await remote.keyboard.press('Escape')
    await expect(remote.getByText(intro, { exact: true }).last()).toBeVisible()
    expect(studio.calls.filter((c) => c.method === 'chat.send')).toHaveLength(0)
  } finally {
    studio.close()
  }
})

test('OpenClaw keeps local files and web pages private until added to a draft', async ({
  hq: { page, app, dir, server },
}) => {
  const studio = await gateway(false)
  try {
    studio.methods['models.list'] = () => ({ models: [] })
    studio.messages.push({
      role: 'assistant',
      timestamp: Date.now(),
      content:
        'Check [the sample](https://studio.test/demo) and [the proof](file:///tmp/fictional-proof.txt).',
    })
    await jasper(page)
    await button(page, 'Search').click()
    const search = page.getByRole('combobox')
    await search.fill('OpenClaw')
    await search.press('Enter')
    const dialog = page.getByRole('dialog', { name: 'Connect to OpenClaw' })
    await dialog.getByLabel('Gateway address').fill(studio.address)
    const token = dialog.getByLabel('Gateway token')
    await token.fill('fictional-token')
    await token.press('Enter')
    await expect.poll(() => app.windows().length).toBe(2)
    const remote = app.windows().find((w) => w !== page)!
    remote.on('pageerror', (e) => server.errors.push(e.message))
    await expect(remote.locator('.chat-title')).toContainText('Nova')
    await expect(remote.getByRole('link', { name: 'the sample' })).toBeVisible()
    await expect(remote.getByRole('link', { name: 'the proof' })).toHaveCount(0)
    await remote.locator('.assistant .bubble').last().click({ button: 'right', position: { x: 4, y: 4 } })
    await expect(remote.getByRole('menuitem', { name: 'Save to Library' })).toBeVisible()
    await expect(remote.getByRole('menuitem', { name: 'Pin to Tiles' })).toHaveCount(0)
    await remote.keyboard.press('Escape')
    await button(remote, 'Model and controls for Nova').click()
    const picker = remote.getByRole('dialog', { name: 'Model', exact: true })
    await expect(picker).toContainText('OpenClaw')
    await expect(picker).not.toContainText('Hermes')
    await remote.keyboard.press('Escape')

    const file = join(dir, 'colors.txt')
    await writeFile(file, 'Blue and grey')
    await app.evaluate(({ dialog, app }, file) => {
      dialog.showOpenDialog = async () => ({ filePaths: [file], canceled: false })
      app.once('web-contents-created', (_, contents) => {
        contents.session.protocol.handle(
          'https',
          () => new Response('<title>Sample page</title>', { headers: { 'Content-Type': 'text/html' } }),
        )
      })
    }, file)
    await remote.locator('.chat-header').getByRole('button', { name: 'Browser', exact: true }).click()
    const address = remote.getByRole('textbox', { name: 'Address or search' })
    await address.fill('https://studio.test/demo')
    await address.press('Enter')
    await expect(button(remote, 'Ask Nova')).toBeVisible()
    await button(remote, 'Browser options').click()
    await expect(remote.getByRole('menuitem', { name: 'Pin page for Nova' })).toBeVisible()
    await expect(
      remote.getByRole('menuitem', { name: /Share page|Watch Nova|Fill saved login/ }),
    ).toHaveCount(0)
    await remote.keyboard.press('Escape')
    await button(remote, 'Ask Nova').click()
    await button(remote, 'Close browser').click()
    const composer = remote.locator('#composer')
    await expect(composer).toHaveValue(/studio\.test\/demo/)
    await expect(
      remote.evaluate(() =>
        window.hq.call('browser', {
          action: 'share',
          id: 'test',
          url: 'https://studio.test/demo',
          document: 1,
          enabled: true,
        }),
      ),
    ).rejects.toThrow(/Hermes gateway/)
    await button(remote, 'Composer actions').click()
    await remote.getByRole('menuitem', { name: 'Add files' }).click()
    await remote.locator('.file-chip button').first().click()
    const viewer = remote.locator('.file-dialog')
    await expect(viewer).toContainText('Blue and grey')
    await expect(viewer).not.toContainText(/Pin to Tiles|Reload pins/)
    await viewer.getByLabel('Ask about this file').fill('Check the colors')
    await button(remote, 'Add to draft').click()
    await expect(composer).toHaveValue(/Check the colors[\s\S]*colors\.txt/)
    expect(await composer.inputValue()).not.toContain(dir)
    await expect(composer).not.toHaveValue(/Source chat|on the gateway/)
    expect(studio.calls.some((c) => c.method === 'chat.send')).toBe(false)
  } finally {
    studio.close()
  }
})
test('a pinned setup code requires fresh fingerprint confirmation after every edit', async ({
  hq: { page, resize },
}) => {
  await jasper(page)
  await button(page, 'Search').click()
  await page.getByRole('combobox').fill('OpenClaw')
  await page
    .getByRole('option', { name: /^Connect to OpenClaw/ })
    .first()
    .click()
  const login = page.getByRole('dialog', { name: 'Connect to OpenClaw' })
  // The desktop apps look for gateways on the network.
  await expect(login.getByRole('button', { name: 'Find nearby' })).toBeVisible({ visible: ['darwin', 'win32', 'linux'].includes(process.platform) })
  await button(page, 'Setup code').press('Enter')
  const address = 'wss://unit.invalid/'
  const code = login.getByLabel('OpenClaw setup code')
  const setup = (n: string) =>
    JSON.stringify({ url: address, bootstrapToken: 'private-' + n, tlsFingerprint: n.repeat(64) })
  await code.fill(setup('a'))
  await resize(520, 500)
  const check = login.getByLabel(/I verified this fingerprint/)
  await expect(login.locator('.claw-pin')).toContainText('AA:AA')
  const connect = login.getByRole('button', { name: 'Connect', exact: true })
  await expect(connect).toBeDisabled()
  await check.press('Space')
  await expect(connect).toBeEnabled()
  await code.fill(setup('b'))
  await expect(check).not.toBeChecked()
  await expect(connect).toBeDisabled()
  expect(
    await login.locator('.dialog-body').evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1)
  await page.keyboard.press('Escape')
  await expect(page.locator('#composer')).toBeVisible()
})

test('OpenClaw transient connection failure preserves the entered token for retry', async ({
  hq: { page },
}) => {
  const probe = createServer()
  probe.listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const { port } = probe.address() as { port: number }
  probe.close()
  await once(probe, 'close')

  await jasper(page)
  await button(page, 'Search').click()
  const search = page.getByRole('combobox')
  await search.fill('OpenClaw')
  await search.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Connect to OpenClaw' })
  await dialog.getByLabel('Gateway address').fill('ws://127.0.0.1:' + port)
  const token = dialog.getByLabel('Gateway token')
  await token.fill('fictional-keep-token')
  await token.press('Enter')
  await expect(dialog.getByRole('alert')).toContainText('OpenClaw refused the connection')
  await expect(token).toHaveValue('fictional-keep-token')
  await expect(dialog.getByRole('button', { name: 'Try again', exact: true })).toBeEnabled()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
})

test('a follow-up with a file waits behind an OpenClaw reply and messages go out in order', async ({ hq }) => {
  const studio = await gateway(false)
  try {
    const remote = await openStudio(hq, studio)
    const composer = remote.locator('#composer')
    const sends = () => studio.calls.filter((call) => call.method === 'chat.send')
    const finish = (call: { params: Record<string, any> }) => {
      studio.messages.push({ role: 'assistant', timestamp: Date.now(), content: 'Done' })
      studio.event('chat', { runId: call.params.idempotencyKey, sessionKey: sid, seq: 1, state: 'final',
        message: { role: 'assistant', timestamp: Date.now(), content: [{ type: 'text', text: 'Done' }] } })
    }
    await composer.fill('Review this proof')
    await composer.press('Enter')
    await expect.poll(() => sends().length).toBe(1)
    await expect(button(remote, 'Stop reply')).toBeVisible()
    await composer.fill('Use this sketch')
    await composer.evaluate((el) => {
      const data = new DataTransfer()
      data.items.add(new File(['sketch'], 'sketch.txt', { type: 'text/plain' }))
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
    })
    await expect(remote.locator('.attachment-tray .file-chip')).toHaveCount(1)
    await button(remote, 'Queue message').click()
    await expect(composer).toHaveValue('')
    await expect(remote.locator('.attachment-tray .file-chip')).toHaveCount(0)
    const list = remote.getByRole('region', { name: 'Queued messages' })
    await expect(list.getByRole('status')).toHaveText('Queued · Sends After This Reply')
    await expect(list).toContainText('Use this sketch · sketch.txt')
    // Later words keep their place behind the file.
    await composer.fill('Then print it')
    await composer.press('Enter')
    await expect(list.getByRole('status')).toHaveText('2 Queued · Send After This Reply')
    await list.screenshot({ path: 'test-results/openclaw-queue.png' })
    expect(sends()).toHaveLength(1)
    finish(sends()[0])
    await expect.poll(() => sends().length).toBe(2)
    expect(sends()[1].params.message).toBe('Use this sketch')
    expect(sends()[1].params.queueMode).toBeUndefined()
    expect(sends()[1].params.attachments).toMatchObject([{ fileName: 'sketch.txt', content: Buffer.from('sketch').toString('base64') }])
    await expect(list.getByRole('status')).toHaveText('Queued · Sends After This Reply')
    // Stop holds what is left until the person sends it on.
    await button(remote, 'Stop reply').click()
    await expect(list.getByRole('status')).toHaveText('Queue Paused')
    finish(sends()[1])
    await expect(button(remote, 'Stop reply')).toHaveCount(0)
    await list.getByRole('button', { name: 'Resume' }).click()
    await expect.poll(() => sends().length).toBe(3)
    expect(sends()[2].params.message).toBe('Then print it')
    await expect(list).toHaveCount(0)
  } finally {
    studio.close()
  }
})

test('Stop and Send sends the chosen waiting message as soon as the OpenClaw reply stops', async ({ hq }) => {
  const studio = await gateway(false)
  try {
    const remote = await openStudio(hq, studio)
    const composer = remote.locator('#composer')
    const sends = () => studio.calls.filter((call) => call.method === 'chat.send')
    await composer.fill('Review this proof')
    await composer.press('Enter')
    await expect.poll(() => sends().length).toBe(1)
    await expect(button(remote, 'Stop reply')).toBeVisible()
    await composer.evaluate((el) => {
      const data = new DataTransfer()
      data.items.add(new File(['sketch'], 'sketch.txt', { type: 'text/plain' }))
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
    })
    await expect(remote.locator('.attachment-tray .file-chip')).toHaveCount(1)
    await button(remote, 'Queue message').click()
    const list = remote.getByRole('region', { name: 'Queued messages' })
    for (const words of ['Then print it', 'Wait, use blue']) {
      await expect(composer).toHaveValue('')
      await composer.fill(words)
      await composer.press('Enter')
      await expect(list).toContainText(words)
    }
    studio.methods['chat.abort'] = ({ runId }) => {
      studio.event('chat', { runId, sessionKey: sid, seq: 1, state: 'aborted' })
      return { aborted: true, runIds: [runId] }
    }
    await list.locator('div').filter({ hasText: 'use blue' }).getByRole('button', { name: 'Stop and Send' }).click()
    await expect.poll(() => sends().length).toBe(2)
    expect(sends()[1].params.message).toBe('Wait, use blue')
    expect(studio.calls.filter((call) => call.method === 'chat.abort')).toHaveLength(1)
    await expect(list.getByRole('status')).toHaveText('2 Queued · Send After This Reply')
    await expect(list).toContainText('sketch.txt')
    await list.screenshot({ path: 'test-results/openclaw-stop-and-send.png' })
  } finally {
    studio.close()
  }
})

test('OpenClaw chat stages answers and keeps the active reply during queue and steer', async ({ hq }) => {
  const studio = await gateway(false)
  try {
    const question = {
      id: 'ink-question',
      sessionKey: sid,
      agentId: 'main',
      questions: [{ questionId: 'ink', question: 'Choose the ink', options: [{ label: 'Blue', value: 'cyan' }] }],
    }
    studio.methods['question.list'] = () => ({ questions: [] })
    studio.methods['question.get'] = () => ({ question })
    studio.methods['question.resolve'] = () => ({ ok: true })
    const remote = await openStudio(hq, studio)
    const composer = remote.locator('#composer')
    await composer.fill('Review this proof')
    await composer.press('Enter')
    const sends = () => studio.calls.filter((call) => call.method === 'chat.send')
    await expect.poll(() => sends().length).toBe(1)
    await composer.fill('Leave the margins alone')
    studio.event('question.requested', { question })
    const prompt = remote.getByRole('group', { name: 'OpenClaw request' })
    await expect(prompt).toContainText('Choose the ink')
    await prompt.getByRole('button', { name: 'Blue' }).press('Space')
    expect(studio.calls.some((call) => call.method === 'question.resolve')).toBe(false)
    await prompt.getByRole('button', { name: 'Submit' }).press('Enter')
    await expect(prompt).toHaveCount(0)
    expect(studio.calls.find((call) => call.method === 'question.resolve')?.params).toEqual({
      id: question.id, answers: { answers: { ink: ['cyan'] } },
    })
    await expect(composer).toHaveValue('Leave the margins alone')
    await remote.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
    await composer.press('Enter')
    await expect.poll(() => sends().length).toBe(2)
    await composer.fill('Add a second version')
    await composer.press('Meta+Enter')
    await expect.poll(() => sends().length).toBe(3)
    expect(sends().slice(1).map((call) => call.params.queueMode).sort()).toEqual(['followup', 'steer'])
    await expect(button(remote, 'Stop reply')).toBeVisible()
    // The choice in Settings decides what an ordinary send does. Auto needs background work, so it isn't offered.
    await button(remote, 'Search').click()
    const search = remote.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
    await search.fill('Send while replying')
    await search.press('Enter')
    const mode = remote.getByRole('combobox', { name: 'Send while replying' })
    await expect(mode).toHaveValue('steer')
    expect(await mode.locator('option').allTextContents()).toEqual(['Steer', 'Queue'])
    await mode.selectOption('queue')
    await remote.keyboard.press('Escape')
    await composer.fill('Then print it')
    await composer.press('Enter')
    await expect.poll(() => sends().length).toBe(4)
    expect(sends()[3].params.queueMode).toBe('followup')
  } finally {
    studio.close()
  }
})
