import type { ElectronApplication, Page } from '@playwright/test'
import { test, expect, type Fixture } from './support/fixture'
import { base } from './support/studio'
import { openSettingsResult, settingsButton, settingsGateway } from './support/settings-gateway'

type Demo = typeof globalThis & { configPuts: Record<string, unknown>[]; configRow: Record<string, any> }

async function serve(app: ElectronApplication, _studio: Fixture) {
  await app.evaluate((_, base) => {
    const demo = globalThis as Demo
    demo.configPuts = []
    demo.configRow = {
      model: 'draft',
      model_context_length: 128000,
      timezone: '',
      command_allowlist: ['git status'],
      toolsets: ['web'],
      agent: {
        service_tier: 'normal',
        reasoning_effort: 'medium',
        clarify_timeout: 300,
        image_input_mode: 'auto',
      },
      display: { personality: '', show_reasoning: true },
      approvals: { mode: 'manual', timeout: 60, mcp_reload_confirm: true },
      security: { redact_secrets: true, allow_private_urls: false },
      checkpoints: { enabled: true },
      terminal: { cwd: '/Users/me/work', persistent_shell: true, env_passthrough: [] },
      desktop: { repo_scan_enabled: false, repo_scan_roots: ['/Users/me/code'], repo_scan_exclude_paths: [] },
      code_execution: { mode: 'project' },
      file_read_max_chars: 100000,
      browser: {
        use_real_profile: false,
        cdp_url: 'http://127.0.0.1:9222',
        allow_private_urls: false,
        auto_local_for_private_urls: true,
      },
      memory: {
        memory_enabled: true,
        user_profile_enabled: true,
        memory_char_limit: 2200,
        user_char_limit: 1375,
        provider: '',
      },
      context: { engine: 'compressor' },
      compression: {
        enabled: true,
        threshold: 0.5,
        target_ratio: 0.2,
        protect_last_n: 20,
        codex_gpt55_autoraise: true,
      },
      sessions: { auto_archive: false },
      voice: { api_key: 'private-fixture-key', max_recording_seconds: 120 },
      stt: {
        enabled: true,
        provider: 'local',
        local: { model: 'base', language: '' },
        openai: { model: 'whisper-1' },
        streaming: false,
      },
      tts: { provider: 'edge', edge: { voice: 'en-US-AriaNeural' }, elevenlabs: { voice_id: '' } },
      tool_output: { max_lines: 2000 },
      future: { kept: true },
    }
    Object.assign(demo.configRow.agent, { max_turns: 90, tool_use_enforcement: 'auto' })
    Object.assign(demo.configRow.terminal, { backend: 'local', docker_image: 'studio:1' })
    const merge = (to: any, from: any) => {
      for (const [k, v] of Object.entries(from))
        if (v && typeof v === 'object' && !Array.isArray(v)) merge((to[k] ??= {}), v)
        else to[k] = v
    }
    const next = globalThis.fetch
    globalThis.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input)
      if (url.origin === base && url.pathname === '/api/audio/elevenlabs/voices')
        return Response.json({
          available: true,
          voices: [
            { voice_id: 'voice-otto', label: 'Otto · warm' },
            { voice_id: 'voice-ivy', name: 'Ivy' },
          ],
        })
      if (url.origin !== base || !/^\/api\/config(\/(schema|defaults|issues))?$/.test(url.pathname))
        return next(input, init)
      if (
        url.searchParams.get('profile') !== 'jasper' ||
        new Headers(init?.headers).get('authorization') !== 'Bearer fixture-access'
      )
        return new Response(null, { status: 403 })
      if (url.pathname.endsWith('schema'))
        return Response.json({
          fields: {
            'approvals.mode': { type: 'select', options: ['manual', 'smart', 'off'] },
            'memory.provider': { type: 'select', options: ['', 'example'] },
            'voice.api_key': { type: 'string' },
          },
        })
      if (url.pathname !== '/api/config') return Response.json({})
      if (init?.method === 'PUT') {
        const { config } = JSON.parse(String(init.body))
        demo.configPuts.push(config)
        // Hermes keeps the window inside its model record and reports it beside the model name.
        const { model, ...rest } = config
        if (model) demo.configRow.model_context_length = model.context_length
        merge(demo.configRow, rest)
        return Response.json({ ok: true })
      }
      return Response.json(demo.configRow)
    }
  }, base)
}
const puts = (app: ElectronApplication) => app.evaluate(() => (globalThis as Demo).configPuts)

async function open(page: Page) {
  await settingsButton(page, 'Search').click()
  const query = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
  await query.fill('Advanced settings')
  await page
    .getByRole('dialog', { name: 'Search' })
    .getByRole('option', { name: /^Advanced settings/ })
    .first()
    .click()
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true })
  await expect(dialog.getByLabel('Search all Hermes settings')).toBeVisible()
  return dialog
}

test('a linked gateway’s Hermes settings can be found, changed, reviewed and saved', async ({ hq }, info) => {
  test.setTimeout(180000)
  await settingsGateway(hq, serve, async (page) => {
    const { app } = hq
    const dialog = await open(page)
    const search = dialog.getByLabel('Search all Hermes settings')
    const row = (key: string) => dialog.locator('[data-key="' + key + '"]')
    const find = async (key: string) => {
      await search.fill(key)
      await expect(row(key)).toBeVisible()
      return row(key)
    }
    // One of each group the linked gateway offers.
    for (const key of [
      'approvals.timeout',
      'command_allowlist',
      'security.redact_secrets',
      'security.allow_private_urls',
      'checkpoints.enabled',
      'display.show_reasoning',
      'agent.clarify_timeout',
      'agent.image_input_mode',
      'terminal.cwd',
      'terminal.persistent_shell',
      'terminal.env_passthrough',
      'code_execution.mode',
      'browser.allow_private_urls',
      'browser.auto_local_for_private_urls',
      'memory.memory_enabled',
      'memory.user_char_limit',
      'context.engine',
      'compression.enabled',
      'compression.threshold',
      'sessions.auto_archive_days',
    ])
      await expect((await find(key)).locator('input, select, button').first()).toBeEnabled()

    await (
      await find('approvals.mode')
    )
      .getByRole('combobox', { name: 'Approval mode' })
      .selectOption({ label: 'Smart' })
    await (
      await find('agent.service_tier')
    )
      .getByRole('combobox', { name: 'Fast Mode' })
      .selectOption({ label: 'On' })
    await (await find('display.personality')).getByRole('combobox').selectOption({ label: 'Noir' })
    await (await find('timezone')).getByRole('combobox').selectOption({ label: 'Paris (Europe)' })
    await (await find('memory.provider')).getByRole('combobox').selectOption('example')
    await (await find('memory.memory_char_limit')).locator('input').fill('2600')
    await (await find('sessions.auto_archive')).getByRole('switch').click()
    await (await find('model_context_length')).getByRole('combobox').selectOption('0')
    const roots = await find('desktop.repo_scan_roots')
    await expect(roots).toContainText('to change this.')
    await expect(roots.locator('.config-edit')).toHaveAttribute('inert')
    await (await find('desktop.repo_scan_enabled')).getByRole('switch').click()
    await expect((await find('desktop.repo_scan_roots')).locator('.config-edit')).not.toHaveAttribute('inert')
    await (await find('browser.use_real_profile')).getByRole('switch').click()
    const locked = await find('voice.api_key')
    await expect(locked).not.toContainText('private-fixture-key')
    expect(
      await dialog.locator('.agent-scroll').evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThan(2)

    await settingsButton(page, 'Review changes').click()
    await expect(dialog.locator('.agent-top h2')).toHaveText('Review changes')
    await expect(dialog.locator('.review-line').filter({ hasText: 'browser.cdp_url' })).toBeVisible()
    await expect(dialog.locator('.review-line').filter({ hasText: 'agent.service_tier' })).toContainText(
      'Off → On',
    )
    expect(
      await dialog.locator('.agent-scroll').evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThan(2)
    await page.screenshot({ path: info.outputPath('review.png') })
    expect(await puts(app)).toEqual([])
    await settingsButton(page, 'Save to Hermes').click()
    await expect(dialog.getByText(/Saved in Hermes/)).toBeVisible({ timeout: 30000 })
    expect(await puts(app)).toEqual([
      {
        approvals: { mode: 'smart' },
        agent: { service_tier: 'fast' },
        display: { personality: 'noir' },
        timezone: 'Europe/Paris',
        memory: { provider: 'example', memory_char_limit: 2600 },
        sessions: { auto_archive: true, auto_archive_days: 30 },
        model: { context_length: 0 },
        desktop: { repo_scan_enabled: true },
        browser: { use_real_profile: true, cdp_url: '' },
      },
    ])

    // Another client changes the record. The save stops, and a reload keeps both choices in view.
    await (await find('approvals.timeout')).locator('input').fill('90')
    await app.evaluate(() => {
      ;(globalThis as Demo).configRow.approvals.timeout = 45
    })
    await settingsButton(page, 'Review changes').click()
    await settingsButton(page, 'Save to Hermes').click()
    await expect(dialog.getByText(/Another client changed this Bot/)).toBeVisible()
    expect((await puts(app)).length).toBe(1)
    await page.screenshot({ path: info.outputPath('conflict.png') })
  })
})

test('Voice settings open the gateway’s speech to text choices', async ({ hq }, info) => {
  test.setTimeout(120000)
  await settingsGateway(hq, serve, async (page) => {
    await openSettingsResult(page, 'Read aloud')
    const dialog = page.getByRole('dialog', { name: 'Settings', exact: true })
    await dialog.getByRole('button', { name: 'Speech to text', exact: true }).click()
    const row = (key: string) => dialog.locator('[data-key="' + key + '"]')
    await expect(row('stt.provider')).toBeVisible()
    await expect(row('stt.local.model')).toBeVisible()
    await expect(row('stt.openai.model')).toHaveCount(0)
    await expect(row('stt.local.language').locator('input')).toHaveAttribute('placeholder', 'Automatic')
    await page.screenshot({ path: info.outputPath('speech.png') })
    await row('stt.provider').getByRole('combobox').selectOption({ label: 'OpenAI' })
    await expect(row('stt.local.model')).toHaveCount(0)
    await row('stt.openai.model').locator('input').fill('gpt-4o-transcribe')
    const length = row('voice.max_recording_seconds')
    await length.locator('input').fill('900')
    await expect(length).toContainText('Type a whole number from 1 to 600.')
    await length.locator('input').fill('300')
    await settingsButton(page, 'Review changes').click()
    await settingsButton(page, 'Save to Hermes').click()
    await expect(dialog.getByText(/Saved in Hermes/)).toBeVisible({ timeout: 30000 })
    expect(await puts(hq.app)).toEqual([
      {
        stt: { provider: 'openai', openai: { model: 'gpt-4o-transcribe' } },
        voice: { max_recording_seconds: 300 },
      },
    ])
  })
})

test('a read-only gateway shows its Hermes settings without letting them change', async ({ hq }, info) => {
  test.setTimeout(120000)
  await settingsGateway(hq, serve, async (page) => {
    await page.getByRole('button', { name: 'More', exact: true }).click()
    await page.getByRole('button', { name: 'Gateways', exact: true }).click()
    const access = page.getByRole('switch', { name: 'Read-only gateway' })
    await access.click()
    await expect(access).toHaveAttribute('aria-checked', 'true')
    await page.keyboard.press('Escape')
    const dialog = await open(page)
    await expect(dialog.getByRole('note')).toContainText('Read-only gateway')
    await dialog.getByLabel('Search all Hermes settings').fill('approvals.mode')
    await expect(dialog.locator('[data-key="approvals.mode"] .config-edit')).toHaveAttribute('inert')
    await page.screenshot({ path: info.outputPath('read-only.png') })
  })
})

test('a linked gateway’s advanced settings and its own ElevenLabs voice can be chosen', async ({
  hq,
}, info) => {
  test.setTimeout(180000)
  await settingsGateway(hq, serve, async (page) => {
    const { app } = hq
    const dialog = await open(page)
    const search = dialog.getByLabel('Search all Hermes settings')
    const row = (key: string) => dialog.locator('[data-key="' + key + '"]')
    const find = async (key: string) => {
      await search.fill(key)
      await expect(row(key)).toBeVisible()
      return row(key)
    }
    await (await find('agent.max_turns')).locator('input').fill('120')
    await (
      await find('agent.tool_use_enforcement')
    )
      .getByRole('combobox')
      .selectOption({ label: 'Every model' })
    await (await find('terminal.backend')).getByRole('combobox').selectOption({ label: 'Docker' })
    await expect((await find('terminal.docker_image')).locator('input')).toHaveValue('studio:1')
    await (await find('tool_output.max_lines')).locator('input').fill('900')
    await search.fill('tts.')
    await expect(row('tts.edge.voice')).toBeVisible()
    await row('tts.provider').getByRole('combobox').selectOption({ label: 'ElevenLabs' })
    await expect(row('tts.edge.voice')).toHaveCount(0)
    const voice = row('tts.elevenlabs.voice_id')
    await expect(voice).toContainText('Pick one of your voices above')
    await voice.getByRole('combobox').selectOption({ label: 'Otto · warm' })
    await expect(voice.getByLabel('Custom voice ID')).toHaveValue('voice-otto')
    expect(
      await dialog.locator('.agent-scroll').evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThan(2)
    await page.screenshot({ path: info.outputPath('voice.png') })
    await settingsButton(page, 'Review changes').click()
    await expect(
      dialog.locator('.review-line').filter({ hasText: 'agent.tool_use_enforcement' }),
    ).toContainText('Auto (recommended) → Every model')
    await settingsButton(page, 'Save to Hermes').click()
    await expect(dialog.getByText(/Saved in Hermes/)).toBeVisible({ timeout: 30000 })
    expect(await puts(app)).toEqual([
      {
        agent: { max_turns: 120, tool_use_enforcement: true },
        terminal: { backend: 'docker' },
        tool_output: { max_lines: 900 },
        tts: { provider: 'elevenlabs', elevenlabs: { voice_id: 'voice-otto' } },
      },
    ])
  })
})

test('an ElevenLabs voice is chosen by name, and another id can still be typed', async ({ hq }, info) => {
  test.setTimeout(120000)
  await settingsGateway(
    hq,
    async (app, studio) => {
      await serve(app, studio)
      await app.evaluate((_, base) => {
        const demo = globalThis as Demo & { voicesDown?: boolean }
        demo.configRow.tts = {
          provider: 'elevenlabs',
          elevenlabs: { voice_id: 'voice-birch', model_id: 'eleven_v3' },
        }
        const next = globalThis.fetch
        globalThis.fetch = async (input, init) => {
          const url = new URL(input instanceof Request ? input.url : input)
          if (url.origin !== base || url.pathname !== '/api/audio/elevenlabs/voices') return next(input, init)
          if (demo.voicesDown) return new Response(null, { status: 502 })
          return Response.json({
            available: true,
            voices: [
              { voice_id: 'voice-alder', name: 'Alder' },
              { voice_id: 'voice-birch', label: 'Birch (warm)' },
            ],
          })
        }
      }, base)
    },
    async (page) => {
      const dialog = page.getByRole('dialog', { name: 'Settings', exact: true })
      const open = async () => {
        await openSettingsResult(page, 'Read aloud')
        await dialog.getByRole('button', { name: 'Speech to text', exact: true }).click()
        await dialog.getByRole('searchbox', { name: /Search Voice/ }).fill('elevenlabs voice')
      }
      await open()
      const row = dialog.locator('[data-key="tts.elevenlabs.voice_id"]')
      const voices = row.getByRole('combobox')
      await expect(voices).toHaveValue('voice-birch')
      await expect(voices.locator('option')).toHaveText(['Alder', 'Birch (warm)'])
      await voices.selectOption({ label: 'Alder' })
      // The ID stays in reach below the names, as on iPhone.
      await expect(row.getByRole('textbox', { name: 'Custom voice ID' })).toHaveValue('voice-alder')
      await row.getByRole('textbox', { name: 'Custom voice ID' }).fill('voice-cedar')
      await expect(voices.locator('option')).toHaveText(['Custom voice ID', 'Alder', 'Birch (warm)'])
      await expect(row).toContainText('type the ID of another ElevenLabs voice')
      await page.screenshot({ path: info.outputPath('elevenlabs.png') })
      await settingsButton(page, 'Review changes').click()
      await settingsButton(page, 'Save to Hermes').click()
      await expect(dialog.getByText(/Saved in Hermes/)).toBeVisible({ timeout: 30000 })
      expect(await puts(hq.app)).toEqual([{ tts: { elevenlabs: { voice_id: 'voice-cedar' } } }])
      await page.keyboard.press('Escape')
      await expect(dialog).toBeHidden()
      // A saved id can be cleared and typed again without the field going away.
      await open()
      await row.locator('input').fill('')
      await row.locator('input').pressSequentially('voice-elm')
      await expect(row.locator('input')).toHaveValue('voice-elm')
      await row.getByRole('button', { name: /^Undo/ }).click()
      await hq.app.evaluate(() => {
        ;(globalThis as Demo & { voicesDown?: boolean }).voicesDown = true
      })
      await page.keyboard.press('Escape')
      await expect(dialog).toBeHidden()
      await open()
      await expect(row).toContainText('Your gateway couldn’t list your ElevenLabs voices. Type a voice ID.')
      await expect(row.locator('input')).toHaveValue('voice-cedar')
    },
  )
})
