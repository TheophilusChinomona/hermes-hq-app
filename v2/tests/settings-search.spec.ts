import { AxeBuilder } from '@axe-core/playwright'
import type { Page } from '@playwright/test'
import { expect, jasper, test } from './support/fixture'

async function search(page: Page, query: string) {
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Search' })
  const input = dialog.getByRole('combobox')
  await input.fill(query)
  return { dialog, input }
}

test('removing a background from search keeps the rest of the chat layout', async ({
  hq: { page, resize },
}, info) => {
  await jasper(page)
  const draft = page.locator('#composer')
  await draft.fill('Keep the blue samples')
  const panel = page.getByRole('dialog', { name: 'Settings', exact: true })
  for (const colorScheme of ['dark', 'light'] as const) {
    await resize(colorScheme === 'dark' ? 1440 : 520, colorScheme === 'dark' ? 900 : 500)
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    const { input } = await search(page, 'remove wallpaper')
    await input.press('Enter')
    await expect(panel.locator('.agent-top h2')).toHaveText('Appearance')
    const group = panel.getByRole('radiogroup', { name: 'Chat background' })
    const previews = await group.locator('[data-pattern]').evaluateAll((items) => items.map((el) => {
      const { backgroundColor, backgroundImage } = getComputedStyle(el)
      return [backgroundColor, backgroundImage].join(' ')
    }))
    expect(new Set(previews).size).toBe(4)
    const { violations } = await new AxeBuilder({ page })
      .include('.settings-body')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .setLegacyMode()
      .analyze()
    expect(violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')
      .map((v) => [v.id, v.nodes[0].target, v.nodes[0].failureSummary])).toEqual([])
    const none = group.getByRole('radio', { name: 'None' })
    await expect(none).toBeFocused()
    await none.press('ArrowLeft')
    const grid = group.getByRole('radio', { name: 'Grid' })
    await expect(grid).toBeChecked()
    await expect(grid).toBeFocused()
    await group.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await page.screenshot({ path: info.outputPath('background-' + colorScheme + '.png'), scale: 'css' })
    await page.keyboard.press('Escape')
    const again = await search(page, 'clear chat background')
    await again.input.press('Enter')
    await expect(grid).toBeFocused()
    await grid.press('ArrowRight')
    await expect(none).toBeChecked()
    await expect(page.locator('html')).toHaveAttribute('data-chat-background', 'plain')
    await page.keyboard.press('Escape')
    await expect(draft).toHaveValue('Keep the blue samples')
    await expect(page.locator('.chat-title')).toContainText('Jasper')
  }
})

test('Gateways still supports sign-in without the Workspace helper', async ({ hq: { page } }) => {
  await jasper(page)
  await page.locator('.place-bar').getByRole('button', { name: 'More', exact: true }).click()
  await page
    .getByRole('group', { name: 'More destinations' })
    .getByRole('button', { name: 'Gateways', exact: true })
    .click()
  const panel = page.getByRole('dialog', { name: 'Gateways' })
  await expect(panel.getByText('SSH, Cloud & OpenClaw')).toHaveCount(0)
  await panel.getByRole('button', { name: 'Add gateway' }).click()
  await expect(page.getByLabel('Gateway address')).toBeFocused()
})

test.describe('Search with HQ Workspace installed', () => {
  test.use({ withWorkspace: true })

  test('local settings avoid the retired companion link and focus the requested control', async ({
    hq: { page, resize },
  }) => {
    await jasper(page)
    await page.locator('#composer').fill('Keep my draft')
    const panel = page.getByRole('dialog', { name: 'Settings', exact: true })
    const { dialog, input } = await search(page, 'settings')
    await expect(dialog.getByRole('option').first()).toHaveText('General')
    await expect(dialog.getByRole('option').filter({hasText:'Workspace settings'})).toHaveCount(0)
    await expect(dialog.getByText('Search Hermes settings for “settings”')).toBeVisible()
    await input.press('Enter')
    await expect(panel.locator('.agent-top h2')).toHaveText('General')
    await page.keyboard.press('Escape')
    await resize(520, 500)
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
    for (const [query, tab, label] of [
      ['dark mode', 'Appearance', 'Theme'],
      ['Oswald', 'Appearance', 'Interface font'],
      ['Avenir Next', 'Appearance', 'Interface font'],
      ['Space Grotesk', 'Appearance', 'Interface font'],
      ['files in chat', 'Appearance', 'Files in chat'],
      ['greeting on empty chats', 'Appearance', 'New chat introduction'],
      ['bottom text input', 'Appearance', 'Composer shape'],
      ['model selector', 'Appearance', 'Model selector'],
      ['timezone', 'General', 'Time zone'],
      ['working directory', 'Typing & shortcuts', 'Default project folder'],
      ['spellcheck', 'Typing & shortcuts', 'Check spelling in messages'],
      ['notifications', 'Notifications', 'Desktop notifications'],
      ['microphone', 'Voice & microphone', 'Microphone'],
    ]) {
      const result = await search(page, query)
      await result.input.press('Enter')
      await expect(panel.locator('.agent-top h2')).toHaveText(tab)
      const control = panel.getByLabel(label, { exact: true })
      await expect(control).toBeFocused()
      await expect(control).toBeInViewport()
      if (tab === 'Notifications')
        await expect(panel).toContainText('Keep this gateway’s window open and connected for reply and approval alerts.')
      await page.keyboard.press('Escape')
    }
    if (process.platform === 'darwin') {
      const result = await search(page, 'app icon')
      await expect(result.dialog.getByRole('option').first().locator('strong')).toHaveText('Dock icon')
      await result.input.press('Enter')
      await expect(panel.getByRole('group', { name: 'Dock icons' }).locator('[aria-pressed=true]')).toBeFocused()
      await page.keyboard.press('Escape')
    }
    await expect(page.locator('#composer')).toHaveValue('Keep my draft')
  })

  test('gateway and voice results stay with the current account and draft', async ({hq:{page,server}}) => {
    await jasper(page)
    const draft = page.locator('#composer')
    await draft.fill('Unsent notes for Jasper')
    const queries = [['openclaw','Connect to OpenClaw'], ['phone calls','Phone calls'], ['realtime voice','Voice chat engine']]
    queries.push(['ssh','Connect with SSH'])
    if (process.platform !== 'linux') queries.push(['cloud','Hermes Cloud'])
    for(const [query,name] of queries){
      const {dialog,input}=await search(page, query)
      await expect(dialog.getByRole('option').locator('strong').filter({hasText:name})).not.toHaveCount(0)
      await expect(dialog.getByRole('option').locator('strong').filter({hasText:/^(SSH, Cloud & OpenClaw|Voice and calls|Workspace settings|HQ Workspace)$/})).toHaveCount(0)
      await input.press('Escape')
      if(await dialog.isVisible())await page.keyboard.press('Escape')
      await expect(draft).toHaveValue('Unsent notes for Jasper')
    }
    expect(server.calls.filter(c=>c.method==='prompt.submit'||c.method==='session.mutate')).toEqual([])
  })

  test('More, a saved pin and search open the same gateway usage report', async ({hq:{page}}) => {
    await jasper(page)
    await page.locator('#composer').fill('Review these figures')
    const more=page.locator('#workspace-more')
    const rail=page.getByRole('navigation',{name:'Workspace'})
    await rail.getByRole('button',{name:'More',exact:true}).click()
    await more.getByRole('button',{name:'Pin Token Usage',exact:true}).click()
    await more.getByRole('button',{name:'Token Usage',exact:true}).click()
    for (const route of ['more','pin','search']){
      if(route==='pin')await rail.locator('[data-place="usage"]').click()
      if(route==='search'){
        const {dialog,input}=await search(page,'usage')
        await expect(dialog.getByRole('option').locator('strong').filter({hasText:/^Token Usage$/})).toHaveCount(1)
        await input.press('Enter')
      }
      await expect(page.getByLabel('Reporting period')).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.locator('#composer')).toHaveValue('Review these figures')
    }
  })

  test('voice setup stays in this window without using the microphone or submitting a turn', async ({
    hq: { page, resize, server },
  }, info) => {
    await jasper(page)
    const draft = page.locator('#composer')
    await draft.fill('Discuss the deadline')
    await page.evaluate(() => {
      navigator.mediaDevices.getUserMedia = async () => {
        document.documentElement.dataset.voiceCapture = 'requested'
        throw new Error('Unexpected microphone request')
      }
    })
    await resize(520, 500)
    const { input } = await search(page, 'microphone')
    await input.press('Enter')
    const panel = page.getByRole('dialog', { name: 'Settings', exact: true })
    await expect(panel.getByRole('button',{name:/Live voice and phone calls/})).toHaveCount(0)
    const launch = panel.getByLabel('Microphone', {exact:true})
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await launch.focus()
      await expect(launch).toBeInViewport({ ratio: 1 })
      await expect(launch).toBeFocused()
      expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
      await page.screenshot({ path: info.outputPath('voice-settings-' + colorScheme + '.png'), scale: 'css' })
    }
    await page.keyboard.press('Escape')
    await expect(draft).toHaveValue('Discuss the deadline')
    await expect(page.locator('html')).not.toHaveAttribute('data-voice-capture', 'requested')
    await expect(page.locator('.chat-title')).toContainText('Jasper')
    expect(server.calls.filter((c) => /^(prompt\.submit|phone\.|voice\.)/.test(c.method))).toEqual([])
  })

  test('Gateways offers account setup in this window', async ({
    hq: { page, resize },
  }, info) => {
    await jasper(page)
    const draft = page.locator('#composer')
    await draft.fill('Remain on Jasper')
    await page.locator('.place-bar').getByRole('button', { name: 'More', exact: true }).click()
    await page
      .getByRole('group', { name: 'More destinations' })
      .getByRole('button', { name: 'Gateways', exact: true })
      .click()
    const panel = page.getByRole('dialog', { name: 'Gateways' })
    await expect(panel).not.toContainText('HQ Workspace')
    const connection = panel.getByRole('button', { name:'Add gateway', exact:true })
    await resize(520, 500)
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await connection.scrollIntoViewIfNeeded()
      await expect(connection).toBeInViewport({ ratio: 1 })
      await connection.focus()
      await expect(connection).toBeFocused()
      await expect(panel).toBeVisible()
      expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
      await page.screenshot({ path: info.outputPath('gateways-' + colorScheme + '.png'), scale: 'css' })
    }
    await page.keyboard.press('Escape')
    await expect(panel).toBeHidden()
    await expect(draft).toHaveValue('Remain on Jasper')
    await expect(page.locator('.chat-title')).toContainText('Jasper')
  })

  test('Sessions and Bot Info return to the same side chat', async ({ hq: { page, server } }) => {
    await jasper(page)
    server.threads.set('jasper-review', [{ role: 'assistant', text: 'The samples are here.', row_id: 73 }])
    server.titles.set('jasper-review', 'Design review')
    const { dialog, input } = await search(page, 'Sessions')
    await expect(dialog.getByRole('option').first()).toContainText('Chats across all Bots')
    await input.press('Enter')
    const sessions = page.getByRole('complementary', { name: 'Sessions', exact: true })
    await expect(dialog).toBeHidden()
    await sessions.getByRole('button', { name: /Design review/ }).click()
    await page.locator('#composer').fill('Compare the finishes')
    await page.locator('.place-bar').getByRole('button', { name: 'Jobs', exact: true }).click()
    const info = await search(page, 'Bot Info')
    await info.input.press('Enter')
    await expect(page.getByRole('main', { name: 'Bot Info' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.locator('.chat-title .chat-name')).toHaveText('Design review')
    await expect(page.locator('#composer')).toHaveValue('Compare the finishes')
    const history = await search(page, 'Chat history')
    await history.input.press('Enter')
    await expect(page.getByRole('dialog', { name: 'Chat history' }).getByRole('combobox')).toHaveValue('')
  })
})

test('search keeps the workspace Bot for shared settings and distinguishes advanced search', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  await page.locator('.place-bar').getByRole('button', { name: 'Jobs', exact: true }).click()
  await page.getByLabel('Workspace Bot').selectOption('atlas')
  const { dialog, input } = await search(page, 'permissions')
  await expect(dialog.getByText('Settings · Atlas').first()).toBeVisible()
  await input.press('Enter')
  const panel = page.getByRole('dialog', { name: 'Settings', exact: true })
  await expect(panel.locator('.agent-top h2')).toHaveText('Tools & permissions')
  await expect
    .poll(() => server.calls.findLast((c) => c.method === 'profiles.describe')?.params.name)
    .toBe('atlas')
  await page.keyboard.press('Escape')
  const advanced = await search(page, 'Hermes Agent settings')
  const first = advanced.dialog.getByRole('option').first()
  await expect(first).toContainText('Advanced settings')
  for (const label of ['Memory settings', 'Model & reasoning', 'Apps & extensions', 'Channels & pairing']) {
    await advanced.input.fill(label)
    await expect(first.locator('strong')).toHaveText(label)
  }
  await advanced.input.fill('agent.max_turns')
  await expect(advanced.dialog.getByText('Search Hermes settings for “agent.max_turns”')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByLabel('Workspace Bot')).toHaveValue('atlas')
})

test('hovering over advanced search keeps Return on the selected work result', async ({ hq: { page } }) => {
  await jasper(page)
  const { dialog, input } = await search(page, 'cron jobs')
  const jobs = dialog.getByRole('option').first()
  await expect(jobs.locator('strong')).toHaveText('Jobs')
  await input.press('ArrowDown')
  await expect(jobs).toHaveAttribute('aria-selected', 'false')
  await input.press('ArrowUp')
  await dialog.getByRole('option', { name: /Search Hermes settings for/ }).hover()
  await expect(jobs).toHaveAttribute('aria-selected', 'true')
  await input.press('Enter')
  await expect(page.getByRole('main', { name: 'Jobs' })).toBeVisible()
})

test('a hidden setting points to its prerequisite without changing it', async ({ hq: { page } }) => {
  await jasper(page)
  const steps = await search(page, 'Show tool steps')
  await steps.input.press('Enter')
  const toggle = page.getByRole('switch', { name: 'Show tool steps' })
  await expect(toggle).toBeChecked()
  await toggle.click()
  await page.keyboard.press('Escape')
  const layout = await search(page, 'Live tool calls')
  await layout.input.press('Enter')
  await expect(toggle).toBeFocused()
  await expect(toggle).not.toBeChecked()
})

test('gateway search opens the requested action directly from chat', async ({ hq: { page } }) => {
  await jasper(page)
  for (const [query, name] of [['add gateway', 'Add gateway'], ['change gateway', 'Gateways']]) {
    const { input } = await search(page, query)
    await input.press('Enter')
    await expect(page.getByRole('dialog', { name, exact: true })).toBeVisible()
    if (name === 'Add gateway') await expect(page.getByLabel('Gateway address')).toBeFocused()
    await page.keyboard.press('Escape')
  }
})
