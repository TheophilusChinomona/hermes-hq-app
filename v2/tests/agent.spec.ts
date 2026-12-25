import { test, expect, accountAction, hermesResponse, jasper } from './support/fixture'
import { AxeBuilder } from '@axe-core/playwright'
import { services } from './support/services'
import { localSource } from '../electron/connection'
import { readFile, writeFile, appendFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { Page } from 'playwright'

test.use({ withAgent: true })
const panel = (page: Page) => page.getByRole('dialog', { name: 'Settings', exact: true })
const button = (page: Page, name: string) => panel(page).getByRole('button', { name, exact: true })
const navigation = (page: Page) => panel(page).getByRole('navigation', { name: 'Settings', exact: true })
async function open(page: Page) {
  await jasper(page)
  await accountAction(page, 'Advanced Bot settings')
  await expect(panel(page)).toBeVisible()
}
async function tab(page: Page, name: string) {
  await navigation(page).getByRole('button', { name, exact: true }).click()
  await expect(panel(page).locator('.agent-top h2')).toHaveText(name)
}
async function conversation(page: Page) {
  await page.getByRole('button', { name: 'Composer actions' }).click()
  await page.getByRole('menuitem', { name: 'Context & tokens' }).click()
  await expect(panel(page).getByRole('progressbar', { name: 'Context usage' })).toBeVisible()
}
async function systemTool(page: Page, name: 'Interactive setup' | 'Hermes Console') {
  await tab(page, 'System & setup')
  await button(page, name).click()
  await expect(panel(page).locator('.agent-top h2')).toHaveText(name)
}
async function accessible(page: Page) {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .setLegacyMode()
    .analyze()
  expect(
    result.violations
      .filter((v) => ['serious', 'critical'].includes(v.impact || ''))
      .map((v) => [v.id, v.nodes[0].target, v.nodes[0].failureSummary]),
  ).toEqual([])
}

test('settings index, safe projections, accessible appearance and narrow navigation', async ({
  hq: { page, resize },
}) => {
  test.skip(!localSource(), 'Requires the installed Hermes settings schema')
  test.slow() // Load the local schema and run three accessibility scans before testing compact navigation.
  await resize(1390, 900)
  await open(page)
  const dialog = panel(page)
  await expect(dialog.locator('.config-directory')).toBeVisible({ timeout: 30000 })
  await expect(dialog.locator('.scope-summary small')).toHaveText(/\d{3,} settings/)
  const destinations = dialog.locator('.agent-destinations')
  await expect(destinations.locator('[aria-current="page"]')).toBeInViewport({ ratio: 1 })
  if (process.platform !== 'darwin')
    expect(await destinations.evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0)
  await page.mouse.move(10, 80)
  await page.screenshot({ path: 'test-results/hermes-settings.png', scale: 'css' })
  await accessible(page)
  await dialog.getByRole('button', { name: /^Memory & context/ }).click()
  await expect(dialog.locator('[data-key="memory.memory_enabled"]')).toBeVisible()
  await page.screenshot({ path: 'test-results/hermes-fields.png', scale: 'css' })
  await accessible(page)
  await button(page, 'All settings').click()
  await page.emulateMedia({ colorScheme: 'light' })
  await page.screenshot({ path: 'test-results/hermes-light.png', scale: 'css' })
  await accessible(page)
  const search = dialog.getByRole('searchbox', { name: 'Search all Hermes settings' })
  await search.fill('api key')
  await expect(dialog.locator('[data-key]').first()).toBeVisible()
  await expect(dialog).not.toContainText('TEST-HIDDEN-KEY')
  await expect(dialog.locator('input[value*="TEST-HIDDEN-KEY"]')).toHaveCount(0)
  await search.fill('')
  await resize(520, 550)
  await page.screenshot({ path: 'test-results/hermes-narrow.png', scale: 'css' })
  await button(page, 'Settings navigation').click()
  await tab(page, 'Profile & instructions')
  await expect(dialog.getByLabel('Bot instructions', { exact: true })).toBeVisible()
  expect(
    await dialog.locator('.agent-scroll').evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThan(2)
  await button(page, 'Settings navigation').click()
  await tab(page, 'Advanced settings')
  await dialog.getByRole('button', { name: /^Workspace & terminal/ }).click()
  expect(
    await dialog.locator('.agent-scroll').evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThan(2)
  await page.keyboard.press('Escape')
  await conversation(page)
  await expect(dialog.getByText('NOTES.md', { exact: true })).toBeVisible()
  expect(
    await dialog.locator('.agent-scroll').evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThan(2)
})
test('settings edits are reviewed, survive navigation and detect a concurrent Hermes save', async ({
  hq: { page, dir },
}) => {
  test.skip(!localSource(), 'Requires the installed Hermes settings schema')
  test.setTimeout(96000)
  await open(page)
  const dialog = panel(page)
  const search = dialog.getByRole('searchbox', { name: 'Search all Hermes settings' })
  await search.fill('agent.max_turns')
  const turns = dialog.getByRole('textbox', { name: 'Maximum turns', exact: true })
  await expect(turns).toHaveValue('12', { timeout: 30000 })
  await turns.fill('2.75')
  await expect(button(page, 'Review changes')).toBeDisabled()
  await turns.fill('19')
  await tab(page, 'Profile & instructions')
  await expect(dialog.getByText('1 unsaved change')).toBeVisible()
  await dialog.getByRole('combobox', { name: 'Hermes profile' }).selectOption('scout')
  await expect(dialog.getByRole('alertdialog')).toBeVisible()
  await button(page, 'Keep editing').click()
  await expect(dialog.getByRole('combobox', { name: 'Hermes profile' })).toHaveValue('jasper')
  await button(page, 'Review changes').click()
  const file = join(dir, '.hermes', 'profiles', 'jasper', 'config.yaml')
  const data = await readFile(file, 'utf8')
  await writeFile(file, data.replace('max_turns: 12', 'max_turns: 15'))
  await button(page, 'Save to Hermes').click()
  await expect(dialog.getByRole('alert')).toContainText('Another client', { timeout: 25000 })
  await button(page, 'Reload and compare').click()
  await expect(button(page, 'Keep my edit')).toBeVisible({ timeout: 25000 })
  await expect(button(page, 'Save to Hermes')).toBeDisabled()
  await button(page, 'Keep my edit').click()
  await button(page, 'Save to Hermes').click()
  await expect(dialog.locator('.agent-save')).toHaveCount(0, { timeout: 30000 })
  const saved = await readFile(file, 'utf8')
  expect(saved).toContain('max_turns: 19')
  expect(saved).toContain('TEST-HIDDEN-KEY-11807')
  await dialog.getByRole('combobox', { name: 'Hermes profile' }).selectOption('scout')
  await tab(page, 'Advanced settings')
  await search.fill('agent.max_turns')
  await expect(turns).toHaveValue('17', { timeout: 30000 })
})

test('chat reports do not send a prompt, a skill uses model-only instructions on explicit send', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  const box = page.getByRole('textbox', { name: 'Prompt', exact: true })
  await box.fill('/context')
  await box.press('Enter')
  await button(page, 'Run /context').click()
  await expect(panel(page).locator('.report')).toContainText('2,741 tokens')
  expect(server.calls.find((c) => c.method === 'prompt.submit')).toBeUndefined()
  expect(server.calls.find((c) => c.method === 'slash.exec')).toMatchObject({
    profile: 'jasper',
    params: { session_id: 'jasper-main', command: '/context' },
  })
  await page.keyboard.press('Escape')
  await expect(box).toHaveValue('')
  await box.fill('/notes check Friday')
  await box.press('Enter')
  await expect(panel(page).getByLabel('Command instructions')).toHaveValue('check Friday')
  await button(page, 'Send /notes').click()
  await expect(page.locator('.message.user').last()).toContainText('/notes check Friday')
  await expect
    .poll(() => server.calls.find((c) => c.method === 'prompt.submit')?.params.api_text)
    .toContain('Fixture expanded skill instructions')
  await expect(page.locator('.chat')).not.toContainText('Fixture expanded skill instructions')
})

test('conversation tools use the selected session and guard each destructive activity action', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  await conversation(page)
  const dialog = panel(page)
  await expect(dialog.getByText('Tool definitions')).toBeVisible()
  await button(page, 'Compress').click()
  await button(page, 'Preview compression').click()
  await expect(dialog.getByText('Summarize three messages')).toBeVisible()
  expect(server.calls.filter((c) => c.method === 'session.mutate')).toHaveLength(1)
  await button(page, 'Confirm compression').click()
  await expect(dialog.getByText(/completed the compression request/)).toBeVisible()
  await button(page, 'View checkpoints').click()
  await dialog.getByRole('button', { name: /Before export/ }).click()
  await expect(dialog.getByText('Added one drawing to the export.')).toBeVisible()
  server.goal = true
  server.child = true
  server.worker = true
  await button(page, 'View activity').click()
  const activity = page.getByRole('main', { name: 'Subagents' })
  const action = (name: string) => activity.getByRole('button', { name, exact: true })
  await action('Pause goal').click()
  expect(server.goalState).toBe('running')
  await action('Confirm change').click()
  await expect(action('Resume goal')).toBeVisible()
  await activity.getByLabel('New subgoal').fill('Check the Saturday opening')
  await action('Add subgoal').click()
  await action('Confirm change').click()
  await expect(action('Remove subgoal 1')).toBeVisible()
  await action('Remove subgoal 1').click()
  await action('Confirm change').click()
  await expect(action('Remove subgoal 1')).toHaveCount(0)
  await activity.getByRole('button', { name: /Check the files/ }).click()
  await expect(activity.getByText('Reviewing the Friday drawings.')).toBeVisible()
  await activity.getByLabel('Subagent guidance').fill('Review Friday first')
  await action('Queue guidance').click()
  await expect(activity.getByText('Guidance queued.')).toBeVisible()
  await action('Stop subagent').click()
  expect(server.child).toBe(true)
  await action('Confirm stop').click()
  await expect(activity.getByText('No subagents in this conversation.')).toBeVisible()
  await action('Stop process').click()
  await action('Cancel').click()
  expect(server.worker).toBe(true)
  await action('Stop process').click()
  await action('Confirm stop').click()
  await expect(activity.getByText('No processes in this conversation.')).toBeVisible()
  const events = server.calls.filter((x) =>
    ['subagent.steer', 'subagent.interrupt', 'process.kill'].includes(x.method),
  )
  expect(events).toHaveLength(3)
  expect(events.every((x) => x.profile === 'jasper' && x.params.session_id === 'jasper-main')).toBe(true)
})

test('inbox, plugin management and profile-specific provider controls use the selected Bot', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  const rail = page.getByRole('navigation', { name: 'Workspace' })
  await rail.getByRole('button', { name: 'More', exact: true }).click()
  await rail.getByRole('button', { name: 'Inbox', exact: true }).click()
  const inbox = page.getByRole('main', { name: 'Inbox' })
  await inbox.getByRole('button', { name: 'Mark read' }).click()
  await expect(inbox.getByRole('button', { name: 'Mark unread' })).toBeVisible()
  await rail.getByRole('button', { name: 'Chat', exact: true }).click()
  await accountAction(page, 'Advanced Bot settings')
  const dialog = panel(page)
  await tab(page, 'Apps & extensions')
  await expect(dialog.getByText('local-notes', { exact: true })).toBeVisible()
  await dialog.getByText('Studio Export', { exact: false }).first().click()
  await button(page, 'Review disable command').click()
  await expect(dialog.getByRole('textbox', { name: 'Hermes command' })).toHaveValue(
    'plugins disable studio/export',
  )
  await tab(page, 'Models & providers')
  await dialog.locator('summary').filter({ hasText: 'Local' }).click()
  await button(page, 'Replace API key').click()
  const key = dialog.getByLabel('Local API key')
  await expect(key).toHaveAttribute('type', 'password')
  await key.fill('fake-fixture-key')
  await button(page, 'Save API key').click()
  await expect.poll(() => server.calls.filter((c) => c.method === 'model.save_key')).toHaveLength(1)
  expect(server.calls.find((c) => c.method === 'model.save_key')?.profile).toBe('jasper')
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('fake-fixture-key')
  await dialog.locator('summary').filter({ hasText: 'Local' }).click()
  await button(page, 'Disconnect').click()
  await expect(button(page, 'Confirm disconnect')).toBeDisabled()
  await dialog.getByLabel('Confirm provider to disconnect').fill('fixture')
  await button(page, 'Confirm disconnect').click()
  await expect.poll(() => server.calls.filter((c) => c.method === 'model.disconnect')).toHaveLength(1)
  await dialog.getByRole('combobox', { name: 'Hermes profile' }).selectOption('scout')
  await tab(page, 'System & setup')
  await expect(dialog.getByText('43 messages')).toBeVisible()
  await tab(page, 'Channels & pairing')
  await expect(dialog.getByText('Telegram', { exact: true })).toBeVisible()
  await tab(page, 'Apps & extensions')
  await dialog
    .locator('.agent-content')
    .getByRole('button', { name: /^Tools & permissions/ })
    .click()
  await expect(dialog.locator('.agent-top h2')).toHaveText('Tools & permissions')
  await expect(dialog.getByRole('switch', { name: 'Use files' })).toBeChecked()
  await expect
    .poll(() => server.calls.findLast((c) => c.method === 'profiles.describe')?.params.name)
    .toBe('scout')
})
test('the embedded setup terminal accepts keystrokes, resizes, and protects a running wizard', async ({
  hq: { page, resize },
}) => {
  test.skip(!localSource(), 'Requires the installed Hermes Python runtime')
  await open(page)
  const dialog = panel(page)
  await systemTool(page, 'Interactive setup')
  await dialog.getByRole('button', { name: /^Hermes setup/ }).click()
  await button(page, 'Start Hermes setup').click()
  await expect(dialog.locator('.xterm-rows')).toContainText('Interactive test on profile jasper')
  await button(page, 'Expand terminal').click()
  await resize(1140, 746)
  await button(page, 'Restore terminal').click()
  await navigation(page).getByRole('button', { name: 'General', exact: true }).click()
  await expect(dialog.getByRole('alertdialog')).toContainText('Close the running session?')
  await button(page, 'Keep running').click()
  await dialog.locator('.xterm-helper-textarea').focus()
  await page.keyboard.type('local choice')
  await page.keyboard.press('Enter')
  await expect(dialog.getByText('Completed', { exact: true })).toBeVisible()
  await expect(dialog.locator('.xterm-rows')).toContainText('Accepted local choice')
  await button(page, 'Done').click()
  await button(page, 'Start Hermes setup').click()
  await expect(dialog.locator('.xterm-rows')).toContainText('Interactive test')
  await button(page, 'End session').click()
  await button(page, 'End session now').click()
  await expect(dialog.locator('.xterm')).toHaveCount(0)
  await tab(page, 'General')
})

async function openKeys(page: Page) {
  // Going through Advanced settings starts an unrelated schema load.
  await jasper(page)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await tab(page, 'Vault & keys')
  await button(page, 'Keys & environment').click()
  await expect(panel(page).locator('.agent-top h2')).toHaveText('Keys & environment')
  await expect(button(page, 'Add variable')).toBeVisible(hermesResponse)
}

test('keyring hides values and verifies a disposable key through removal', async ({
  hq: { page, dir },
}) => {
  test.skip(!localSource(), 'Requires the installed Hermes catalogs')
  test.slow() // Several sequential reads and writes to the disposable Hermes profile.
  await openKeys(page)
  const dialog = panel(page)
  await button(page, 'Add variable').click()
  await dialog.getByLabel('Variable name', { exact: true }).fill('HQ_FIXTURE_KEY')
  const value = 'isolated-value-never-in-renderer-output-92'
  const input = dialog.getByLabel('New variable value')
  await expect(input).toHaveAttribute('type', 'password')
  await input.fill(value)
  await expect(button(page, 'Save variable')).toBeDisabled()
  await dialog.getByLabel('Confirm environment change').check()
  await button(page, 'Save variable').click()
  await expect(dialog.getByText('HQ_FIXTURE_KEY saved in Hermes.')).toBeVisible(hermesResponse)
  const file = join(dir, '.hermes', 'profiles', 'jasper', '.env')
  expect(await readFile(file, 'utf8')).toContain(value)
  expect(await page.evaluate(() => document.body.textContent + JSON.stringify(localStorage))).not.toContain(
    value,
  )
  const metadata = await page.evaluate(() => window.hq.call('agentKeys', { profile: 'jasper' }))
  expect(JSON.stringify(metadata)).not.toContain(value)
  expect(metadata.fields.find((f) => f.key === 'HQ_FIXTURE_KEY')).toMatchObject({
    present: true,
    category: 'custom',
  })
  await dialog.getByRole('button', { name: /HQ_FIXTURE_KEY/ }).click()
  await expect(input).toHaveValue('')
  await button(page, 'Remove').click()
  await dialog.getByLabel('Confirm environment change').check()
  await button(page, 'Remove variable').click()
  await expect(dialog.getByText('HQ_FIXTURE_KEY removed.')).toBeVisible(hermesResponse)
  expect(await readFile(file, 'utf8')).not.toContain(value)
})

test('keyring reviews channel edits without applying them', async ({ hq: { page, dir } }) => {
  test.skip(!localSource(), 'Requires the installed Hermes catalogs')
  test.slow()
  const file = join(dir, '.hermes', 'profiles', 'jasper', '.env')
  const original = '# Test profile\n'
  await writeFile(file, original)
  // Use the local catalog without downloading plugins into the test profile.
  const cache = join(dir, '.hermes', 'profiles', 'jasper', 'cache')
  await mkdir(cache, { recursive: true })
  await writeFile(join(cache, 'plugin-catalog.json'), JSON.stringify({ entries: [], removed: [] }))
  await openKeys(page)
  const dialog = panel(page)
  await dialog.getByRole('searchbox', { name: 'Search keys and environment' }).fill('TELEGRAM_BOT_TOKEN')
  await dialog
    .getByRole('button', { name: /TELEGRAM_BOT_TOKEN/ })
    .first()
    .click()
  const token = dialog.locator('input[name="TELEGRAM_BOT_TOKEN"]')
  await expect(token).toBeVisible({ timeout: 95_000 })
  await expect(token).toHaveAttribute('type', 'password')
  await token.fill('not-a-real-token')
  await button(page, 'Review channel changes').click()
  await expect(dialog.getByText('Set TELEGRAM_BOT_TOKEN', { exact: true })).toBeVisible()
  await expect(dialog).not.toContainText('not-a-real-token')
  await button(page, 'Back to fields').click()
  await button(page, 'Discard edits').click()
  expect(await readFile(file, 'utf8')).toBe(original)
})

test('plugin fields and MCP lifecycle honor reviews, declared settings and active profile', async ({
  hq: { page, server },
}) => {
  await open(page)
  const d = panel(page)
  await tab(page, 'Apps & extensions')
  await d.getByText('Studio Export', { exact: false }).first().click()
  await button(page, 'Plugin settings').click()
  await expect(d.getByText('export_drawing', { exact: true })).toBeVisible()
  expect(
    JSON.stringify(
      await page.evaluate(() => window.hq.call('pluginAction', { profile: 'jasper', key: 'studio/export' })),
    ),
  ).not.toContain('DO_NOT_PROJECT_THIS_FIELD')
  await d.getByLabel('Drawing limit').fill('12')
  await button(page, 'Review plugin settings').click()
  expect(server.pluginLimit).toBe(4)
  await button(page, 'Confirm plugin change').click()
  await expect(d.getByText('Plugin updated in Hermes.')).toBeVisible()
  expect(server.pluginLimit).toBe(12)
  await button(page, 'Disable plugin').click()
  expect(server.pluginEnabled).toBe(true)
  await button(page, 'Confirm plugin change').click()
  await expect(button(page, 'Enable plugin')).toBeVisible()
  expect(server.pluginEnabled).toBe(false)
  await button(page, 'All extensions').click()
  await d.getByRole('button', { name: /Manage MCP servers/ }).click()
  await d.locator('summary').filter({ hasText: 'local-notes' }).click()
  await button(page, 'Test connection').click()
  await expect(button(page, 'Connect and test')).toBeDisabled()
  await d.getByRole('checkbox', { name: /Allow this action/ }).check()
  await button(page, 'Connect and test').click()
  await expect(d.getByText('verify_notes', { exact: true })).toBeVisible()
  await d.getByRole('button', { name: /local-preset/ }).click()
  await d.getByRole('checkbox', { name: /Allow this action/ }).check()
  await button(page, 'Add server').click()
  await d.locator('summary').filter({ hasText: 'local-preset' }).click()
  await button(page, 'Remove').click()
  await d.getByRole('checkbox', { name: /Allow this action/ }).check()
  await expect(button(page, 'Remove server')).toBeDisabled()
  await d.getByLabel('Confirm server name').fill('local-preset')
  await button(page, 'Remove server').click()
  await expect(d.getByText('Server removed.')).toBeVisible()
  expect(server.servers).toEqual(['local-notes'])
  await button(page,'Add command server').click()
  await d.getByLabel('Server name',{exact:true}).fill('fixture-notes')
  await d.getByLabel('Executable on the gateway').fill('fixture-tool')
  await d.getByLabel('Arguments, one per line').fill('--source\nTest Folder')
  await d.locator('summary').filter({hasText:'Advanced settings'}).click()
  await d.getByLabel('Working directory').fill('/tmp/fixture')
  await button(page,'Add environment variable').click()
  await d.getByLabel('Environment variable name').fill('NOTES_KEY')
  await d.getByLabel('Environment variable value').fill('${FIXTURE_KEY}')
  await d.getByLabel('Tool registration').selectOption('include')
  await d.getByLabel('Tool names').fill('read_notes, list_notes')
  await d.getByRole('checkbox', { name: /Allow this action/ }).check()
  await d.getByLabel('Tool names').fill('read_notes')
  await expect(button(page,'Add server')).toBeDisabled()
  await d.getByRole('checkbox', { name: /Allow this action/ }).check()
  await button(page,'Add server').click()
  await expect.poll(()=>server.calls.find(c=>c.method==='mcp.servers.add'&&c.params.name==='fixture-notes')?.params.config).toEqual({
    command:'fixture-tool',cwd:'/tmp/fixture',env:{NOTES_KEY:'${FIXTURE_KEY}'},args:['--source','Test Folder'],tools:{include:['read_notes']}
  })
  const serviceCalls = server.calls.filter((c) => c.method.startsWith('mcp.') || c.method === 'plugins.manage')
  expect(serviceCalls.some(c => c.profile === 'jasper' && c.params.action === 'settings')).toBe(true)
  // Launch also reads the update flags for the other visible Bots.
  for (const call of serviceCalls.filter(c => c.profile !== 'jasper')) {
    // The connection check may read which servers a Bot has, and nothing more.
    if (call.method === 'mcp.servers.list') continue
    expect(call.method).toBe('plugins.manage')
    expect(call.params.action).toBe('list')
  }
})

test('advanced editors preserve route-specific options, store only key references and respect the selected Bot', async ({
  hq: { page, dir },
}) => {
  test.skip(!localSource(), 'Requires the installed Hermes configuration tools')
  test.slow() // Several sequential reads and writes to the disposable Hermes profile.
  const home = join(dir, '.hermes', 'profiles', 'jasper')
  const config = join(home, 'config.yaml')
  await writeFile(
    config,
    (await readFile(config, 'utf8')) +
      'fallback_providers:\n  - model: studio-backup\n    provider: openai\n    api_key: hidden-fixture-fallback-01\n    custom_tier: test-saved\n',
  )
  await open(page)
  const dialog = panel(page)
  const search = dialog.getByRole('searchbox', { name: 'Search all Hermes settings' })
  await search.fill('auxiliary.vision.api_key')
  await dialog.locator('[data-key="auxiliary.vision.api_key"] button').click(hermesResponse)
  const input = dialog.getByLabel('New API key', { exact: true })
  await expect(input).toHaveAttribute('type', 'password', hermesResponse)
  await input.fill('dummy-fixture-vision-key-430')
  await button(page, 'Review setting').click()
  await navigation(page).getByRole('button', { name: 'Channels & pairing', exact: true }).click()
  await expect(dialog.getByRole('alertdialog')).toBeVisible()
  await button(page, 'Keep editing').click()
  await button(page, 'Confirm setting').click()
  await expect(dialog.getByRole('status')).toContainText('Saved in Hermes', hermesResponse)
  let yaml = await readFile(config, 'utf8')
  expect(yaml).toContain('${AUXILIARY_VISION_API_KEY}')
  expect(yaml).not.toContain('dummy-fixture-vision-key-430')
  expect(await readFile(join(home, '.env'), 'utf8')).toContain('dummy-fixture-vision-key-430')
  await expect(input).toHaveValue('')
  await expect(dialog).not.toContainText('dummy-fixture-vision-key-430')
  await tab(page, 'Models & providers')
  await dialog.getByRole('button', { name: /^Fallback providers/ }).click()
  await expect(dialog.getByText('1. studio-backup')).toBeVisible(hermesResponse)
  await expect(dialog).not.toContainText('hidden-fixture-fallback-01')
  await expect(button(page, 'Edit entry 1')).toHaveCount(0)
  await button(page, 'Add model').click()
  await dialog.getByLabel('Provider ID', { exact: true }).fill('anthropic')
  await dialog.getByLabel('Model ID', { exact: true }).fill('studio-alternative')
  await button(page, 'Keep entry').click()
  await button(page, 'Move up 2').click()
  await button(page, 'Review list').click()
  await accessible(page)
  await button(page, 'Save list to Hermes').click()
  await expect(dialog.getByRole('status')).toContainText('Saved in Hermes', hermesResponse)
  yaml = await readFile(config, 'utf8')
  expect(yaml).toContain('custom_tier: test-saved')
  expect(yaml).toContain('hidden-fixture-fallback-01')
  expect(yaml.indexOf('studio-alternative')).toBeLessThan(yaml.indexOf('studio-backup'))
  await tab(page, 'Channels & pairing')
  await dialog.getByRole('button', { name: /^Messaging routes/ }).click()
  await button(page, 'Add route').click(hermesResponse)
  await dialog.getByLabel('Platform ID').fill('telegram')
  await dialog.getByRole('combobox', { name: 'Destination Bot' }).selectOption('scout')
  await dialog.getByRole('switch', { name: 'Route enabled' }).click()
  await button(page, 'Keep entry').click()
  await button(page, 'Review list').click()
  await button(page, 'Save list to Hermes').click()
  await expect(dialog.getByRole('status')).toContainText('Saved in Hermes', hermesResponse)
  yaml = await readFile(config, 'utf8')
  expect(yaml).toContain('profile: scout')
  expect(yaml).toContain('enabled: false')
  expect(await readFile(join(dir, '.hermes', 'profiles', 'scout', 'config.yaml'), 'utf8')).not.toContain(
    'profile_routes',
  )
})

test('the real console challenges a change, and slash drafts stay with their original profile', async ({
  hq: { page, dir, server },
}) => {
  test.skip(!localSource(), 'Requires the installed Hermes console')
  test.setTimeout(65000)
  await jasper(page)
  const config = join(dir, '.hermes', 'profiles', 'jasper', 'config.yaml')
  const box = page.getByRole('textbox', { name: 'Prompt', exact: true })
  await box.fill('/notes first profile only')
  await box.press('Enter')
  const d = panel(page)
  await expect(d.getByLabel('Command instructions')).toHaveValue('first profile only')
  await d.getByRole('combobox', { name: 'Hermes profile' }).selectOption('scout')
  await expect(d.getByRole('searchbox', { name: 'Search chat commands' })).toHaveValue('')
  await expect(d).not.toContainText('first profile only')
  await d.getByRole('combobox', { name: 'Hermes profile' }).selectOption('jasper')
  await systemTool(page, 'Hermes Console')
  await d.getByLabel('Hermes command', { exact: true }).fill('config set memory.nudge_interval 14')
  await button(page, 'Run').click()
  await expect(button(page, 'Confirm command')).toBeVisible({ timeout: 25000 })
  expect(await readFile(config, 'utf8')).not.toContain('nudge_interval: 14')
  await button(page, 'Confirm command').click()
  await expect(d.locator('.console-output pre')).toBeVisible({ timeout: 25000 })
  expect(await readFile(config, 'utf8')).toContain('nudge_interval: 14')
  await page.keyboard.press('Escape')
  await expect(box).toHaveValue('/notes first profile only')
  expect(server.calls.find((c) => c.method === 'prompt.submit')).toBeUndefined()
})

test.describe('local recovery', () => {
  test.use({ gatewayOffline: true })
  test('local profile settings work without an available gateway and rejoin the correct Bot on retry', async ({
    hq: { page, dir, server },
  }) => {
    test.skip(!localSource(), 'Requires local Hermes')
    test.setTimeout(88000)
    await page.getByRole('button', { name: 'Open local settings' }).click()
    const d = page.getByRole('dialog', { name: 'Hermes Agent', exact: true })
    const localNav = d.getByRole('navigation', { name: 'Hermes features' })
    await d.getByRole('combobox', { name: 'Hermes profile' }).selectOption('jasper')
    await expect(d.getByText(/Local settings · Reconnect/)).toBeVisible()
    await expect(localNav.getByRole('button', { name: 'Conversation' })).toHaveCount(0)
    await d.getByRole('searchbox', { name: 'Search all Hermes settings' }).fill('agent.max_turns')
    const field = d.getByRole('textbox', { name: 'Maximum turns', exact: true })
    await expect(field).toHaveValue('12', { timeout: 25000 })
    await field.fill('24')
    await d.getByRole('button', { name: 'Review changes' }).click()
    await d.getByRole('button', { name: 'Save to Hermes' }).click()
    await expect(d.getByRole('status')).toContainText('Saved in Hermes', { timeout: 30000 })
    expect(await readFile(join(dir, '.hermes', 'profiles', 'jasper', 'config.yaml'), 'utf8')).toContain(
      'max_turns: 24',
    )
    await localNav.getByRole('button', { name: 'System', exact: true }).click()
    await expect(d.locator('.agent-top h2')).toHaveText('System')
    await d.getByRole('button', { name: 'Hermes Doctor', exact: true }).click()
    await expect(d.getByLabel('Hermes command', { exact: true })).toHaveValue('doctor')
    await localNav.getByRole('button', { name: 'Back to connection' }).click()
    expect(server.calls.filter((c) => c.method.startsWith('session.'))).toEqual([])
    server.offline = false
    await page.getByRole('button', { name: 'Try again' }).click()
    await open(page)
    const online = panel(page)
    await expect(online.getByRole('combobox', { name: 'Hermes profile' })).toHaveValue('jasper')
    await online.getByRole('searchbox', { name: 'Search all Hermes settings' }).fill('agent.max_turns')
    await expect(online.getByRole('textbox', { name: 'Maximum turns', exact: true })).toHaveValue('24', {
      timeout: 25000,
    })
    await button(page, 'Close dialog').click()
    await conversation(page)
  })
})

test('local usage, log search, pairing and reviewed webhook changes use only the target home', async ({
  hq: { page, dir },
}) => {
  test.skip(!localSource(), 'Requires local Hermes profile services')
  test.setTimeout(94000)
  const home = join(dir, '.hermes', 'profiles', 'jasper')
  await appendFile(join(home, 'config.yaml'), 'platforms:\n  webhook:\n    enabled: true\n')
  await mkdir(join(home, 'logs'), { recursive: true })
  await writeFile(join(home, 'logs', 'agent.log'), 'Loaded test session\nFinished sample review\n')
  await open(page)
  const d = panel(page)
  await tab(page, 'System & setup')
  await d.getByRole('button', { name: /^Usage analytics/ }).click()
  await expect(d.getByText(/No recorded sessions/)).toBeVisible({ timeout: 24000 })
  await d.locator('.agent-content').getByRole('button', { name: 'System', exact: true }).click()
  await button(page, 'Logs').click()
  await expect(d.locator('.console-output pre')).toContainText('Loaded test session', { timeout: 22000 })
  await d.getByRole('searchbox', { name: 'Search loaded lines' }).fill('review')
  await expect(d.locator('.console-output pre')).toHaveText('Finished sample review')
  await d.getByRole('button', { name: 'Review report' }).click()
  const report = page.getByLabel('Support report', { exact: true })
  await expect(report).toHaveValue(/Finished sample review/)
  await expect(report).not.toHaveValue(/Loaded test session/)
  await report.fill('Edited on this Mac')
  await page.keyboard.press('Escape')
  await expect(report).toHaveCount(0)
  await tab(page, 'Channels & pairing')
  await d.getByRole('button', { name: /^Direct message pairing/ }).click()
  await expect(d.getByText('No approved accounts.')).toBeVisible({ timeout: 20000 })
  await tab(page, 'Channels & pairing')
  await button(page, 'Webhooks').click()
  await button(page, 'New webhook').click({ timeout: 20000 })
  await d.getByLabel('Webhook name').fill('fixture')
  await d.getByLabel('Webhook signing secret').fill('never-display-this-fixture-signing-value')
  await d.getByLabel('Event names').fill('changes, completed')
  await d.getByLabel('Webhook delivery').selectOption('telegram')
  await d.getByLabel('Chat or channel ID').fill('-12345')
  await d.getByLabel('Skill names').fill('receipts, summaries')
  await d.getByLabel('Bot instructions').fill('Summarize each receipt.')
  await button(page, 'Review webhook').click()
  await button(page, 'Create disabled webhook').click()
  await expect(d.getByRole('status')).toContainText('Webhook created', { timeout: 21000 })
  const hook = d.locator('.agent-disclosure').filter({ hasText: 'fixture' })
  await hook.locator('summary').click()
  await expect(hook).toContainText('Disabled')
  const result = await page.evaluate(() => window.hq.call('agentWebhooks', { profile: 'jasper' }))
  expect(JSON.stringify(result)).not.toContain('never-display-this-fixture-signing-value')
  expect(result.items[0]).toMatchObject({
    name: 'fixture',
    signed: true,
    enabled: false,
    events: ['changes', 'completed'],
    deliver:'telegram',destination:'-12345',skills:['receipts','summaries'],
  })
  await button(page, 'Remove').click()
  await button(page, 'Cancel').click()
  await hook.locator('summary').click()
  await button(page, 'Remove').click()
  await button(page, 'Confirm remove').click()
  await expect(d.getByText('No matching webhooks.')).toBeVisible({ timeout: 22000 })
  expect(
    (await page.evaluate(() => window.hq.call('agentWebhooks', { profile: 'jasper' }))).items,
  ).toHaveLength(0)
})

test('profile instructions compare with Hermes before saving, and list controls need no JSON', async ({
  hq: { page, dir, server },
}) => {
  test.skip(!localSource(), 'Requires local Hermes settings')
  test.slow() // Load the settings schema, then save and verify the selected profile.
  await open(page)
  const d = panel(page)
  await tab(page, 'Profile & instructions')
  const field = d.getByLabel('Bot instructions', { exact: true })
  await expect(field).toHaveValue('You are a helpful studio assistant.')
  await field.fill('New fixture instructions')
  await button(page, 'Review instructions').click()
  server.souls.set('jasper', 'Newer instructions from another client')
  await button(page, 'Save instructions').click()
  await expect(d.getByRole('alert')).toContainText('Another client changed')
  expect(server.souls.get('jasper')).toBe('Newer instructions from another client')
  await button(page, 'Discard and reload').click()
  await expect(field).toHaveValue('Newer instructions from another client')
  await field.fill('Use the fixture schedule.')
  await button(page, 'Review instructions').click()
  await button(page, 'Save instructions').click()
  await expect(field).toHaveValue('Use the fixture schedule.')
  expect(server.souls.size).toBe(1)
  await tab(page, 'Advanced settings')
  const search = d.getByRole('searchbox', { name: 'Search all Hermes settings' })
  await search.fill('kanban.dispatch_profiles')
  const setting = d.locator('[data-key="kanban.dispatch_profiles"]')
  const add = setting.getByRole('button', { name: /^Add item to/ })
  await expect(add).toBeVisible(hermesResponse)
  const editing = await add.evaluate(async (button: HTMLButtonElement) => {
    button.focus()
    button.click()
    await Promise.resolve()
    return button.closest('.setting-list')?.querySelector('input') === document.activeElement
  })
  expect(editing).toBe(true)
  await expect(button(page, 'Review changes')).toBeDisabled()
  await setting.getByRole('textbox').first().fill('jasper')
  await search.fill('monitoring.gateway_health_export.resource_attributes.service.name')
  const name = d.getByRole('textbox', { name: 'Service name', exact: true })
  await expect(name).toHaveValue('hermes-gateway')
  await name.fill('fixture-service')
  await button(page, 'Review changes').click()
  await button(page, 'Save to Hermes').click()
  await expect(d.getByRole('status')).toContainText('Saved in Hermes', hermesResponse)
  const config = await readFile(join(dir, '.hermes', 'profiles', 'jasper', 'config.yaml'), 'utf8')
  expect(config).toContain('service.name: fixture-service')
  expect(config).toMatch(/dispatch_profiles:\s*-\s*jasper/)
  await button(page, 'Close dialog').click()
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  const find = page.getByRole('combobox')
  await find.fill('usage analytics')
  await find.press('Enter')
  await expect(d.getByRole('heading', { name: 'Usage analytics' })).toBeVisible()
})

test('gateway maintenance requires review and preserves the draft when canceled',async({hq:{page}})=>{
 await open(page)
 await tab(page,'System & setup')
 await panel(page).getByRole('button',{name:/Gateway maintenance/}).click()
 const dialog=panel(page)
 await dialog.getByRole('button',{name:'Review Restart gateway',exact:true}).click()
 await expect(dialog.getByText(/Active work may be interrupted/)).toBeVisible()
 await dialog.getByRole('button',{name:'Cancel',exact:true}).click()
 await expect(dialog.getByRole('button',{name:'Confirm',exact:true})).toHaveCount(0)
})

test('browser overrides and network choices can be fixed together before applying either change',async({hq:{page,dir,resize}})=>{
 test.skip(!localSource(),'Requires the installed Hermes settings schema')
 test.slow()
 const file=join(dir,'.hermes','profiles','jasper','config.yaml')
 await appendFile(file,'\nbrowser:\n  use_real_profile: true\n  cdp_url: http://127.0.0.1:9222\n  engine: lightpanda\n  cloud_provider: browser-use\n  auto_local_for_private_urls: false\n')
 await open(page)
 await resize(520,500)
 const dialog=panel(page)
 await dialog.getByRole('searchbox',{name:'Search all Hermes settings'}).fill('browser.use_real_profile')
 await expect(dialog.getByText(/managed Chrome currently/)).toBeVisible(hermesResponse)
 await dialog.getByRole('button',{name:/Use default browser/}).click()
 await dialog.getByRole('button',{name:/Route private sites locally/}).click()
 await dialog.getByRole('button',{name:/Switch to automatic/}).click()
 await button(page,'Review changes').click()
 await expect(dialog.locator('.review-line')).toHaveCount(3)
 expect(await readFile(file,'utf8')).toContain('127.0.0.1:9222')
 await expect(dialog.getByRole('button',{name:/Use local browsing Ordinary browsing still uses/})).toBeVisible()
 await dialog.getByRole('button',{name:/Use local browsing/}).click()
 await expect(dialog.locator('.review-line')).toHaveCount(4)
 expect(await dialog.locator('.agent-scroll').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThan(2)
 await button(page,'Save to Hermes').click()
 await expect(dialog.locator('.agent-save')).toHaveCount(0,hermesResponse)
 const saved=await readFile(file,'utf8')
 expect(saved).not.toContain('127.0.0.1:9222')
 expect(saved).toContain('engine: auto')
 expect(saved).toContain('auto_local_for_private_urls: true')
})

test('review chat attachments, workspace, memory, safety and retention in a single installed profile', async ({
  hq: { page, dir, resize },
}, info) => {
  test.skip(!localSource(), 'Requires the installed Hermes settings schema')
  test.slow()
  await open(page)
  const dialog = panel(page)
  const search = dialog.getByRole('searchbox', { name: 'Search all Hermes settings' })
  const target = join(dir, '.hermes', 'profiles', 'jasper', 'config.yaml')
  const other = join(dir, '.hermes', 'profiles', 'atlas', 'config.yaml')
  const initial = await readFile(target, 'utf8')
  const untouched = await readFile(other, 'utf8')
  await resize(520, 500)
  await search.fill('image attachments')
  const image = dialog.getByRole('combobox', { name: 'Image attachments' })
  await expect(image).toHaveValue('auto', { timeout: 30000 })
  await image.selectOption('text')
  await search.fill('terminal.docker_image')
  const docker = dialog.locator('[data-key="terminal.docker_image"]')
  await expect(docker).toHaveCount(0)
  await search.fill('terminal.backend')
  const backend = dialog.getByRole('combobox', {name:'Terminal backend'})
  await backend.selectOption('docker')
  await search.fill('terminal.docker_image')
  await expect(docker).toBeVisible()
  await search.fill('terminal.modal_image')
  await expect(dialog.locator('[data-key="terminal.modal_image"]')).toHaveCount(0)
  await search.fill('terminal.backend')
  await backend.selectOption('local')
  for (const [key, label, next] of [
    ['approvals.mode', 'Approval mode', 'manual'],
    ['code_execution.mode', 'Code execution mode', 'strict'],
  ]) {
    await search.fill(key)
    await dialog.getByRole('combobox', { name: label }).selectOption(next)
  }
  for (const key of ['desktop.repo_scan_roots', 'desktop.repo_scan_exclude_paths', 'terminal.env_passthrough',
    'terminal.backend', 'security.redact_secrets', 'checkpoints.enabled', 'terminal.persistent_shell']) {
    await search.fill(key)
    const field = dialog.locator('[data-key="' + key + '"]')
    await expect(field).toBeVisible()
    await expect(field.locator('input, select, button').first()).toBeEnabled()
  }
  // The snapshot limit follows its switch, as on iPhone.
  await search.fill('checkpoints.enabled')
  const checkpoints = dialog.locator('[data-key="checkpoints.enabled"]').getByRole('switch')
  if (await checkpoints.getAttribute('aria-checked') !== 'true') {
    await search.fill('checkpoints.max_snapshots')
    await expect(dialog.locator('[data-key="checkpoints.max_snapshots"] .config-edit')).toHaveAttribute('inert')
    await search.fill('checkpoints.enabled')
    await checkpoints.click()
  }
  for (const [key, next] of [
    ['memory.memory_char_limit', '2600'],
    ['compression.threshold', '0.65'],
    ['file_read_max_chars', '82000'],
    ['tool_output.max_lines', '1720'],
    ['agent.api_max_retries', '2'],
    ['checkpoints.max_snapshots', '18'],
  ]) {
    await search.fill(key)
    await dialog.locator('[data-key="' + key + '"] input').fill(next)
  }
  await button(page, 'Review changes').press('Enter')
  await expect(dialog.locator('.agent-top h2')).toHaveText('Review changes')
  expect(await readFile(target, 'utf8')).toBe(initial)
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    expect(await dialog.locator('.agent-scroll').evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThan(2)
    await page.screenshot({ path: info.outputPath('review-' + colorScheme + '.png') })
  }
  await button(page, 'Save to Hermes').press('Enter')
  await expect(dialog.getByText(/Saved in Hermes/)).toBeVisible({ timeout: 30000 })
  expect(await readFile(other, 'utf8')).toBe(untouched)
  const saved = await readFile(target, 'utf8')
  for (const field of ['image_input_mode: text', 'mode: strict', 'mode: manual', 'memory_char_limit: 2600',
    'threshold: 0.65', 'file_read_max_chars: 82000', 'max_lines: 1720', 'api_max_retries: 2', 'max_snapshots: 18']) {
    expect(saved).toContain(field)
  }
})

test('maintenance reviews the selected Bot’s audit and archive and follows its own process', async ({
  hq: { page, server, app, resize },
}) => {
  const address = server.gateway.address()
  if (!address || typeof address === 'string') throw Error('Expected the local fixture.')
  type ReceiptDemo = typeof globalThis & { maintenancePosts: string[] }
  await app.evaluate((_, port) => {
    const demo = globalThis as ReceiptDemo
    demo.maintenancePosts = []
    const original = globalThis.fetch
    globalThis.fetch = async (input, options) => {
      const url = new URL(input instanceof Request ? input.url : input)
      if (url.origin !== 'http://127.0.0.1:' + port) return original(input, options)
      const path = url.pathname
      if (path === '/api/hermes/update/check') return Response.json({ update_available: false })
      if (path === '/api/hermes/update/receipt') return Response.json({ summary: {} })
      if (url.searchParams.get('profile') !== 'jasper' ||
          new Headers(options?.headers).get('x-hermes-gateway-ticket') !== 'fixture-jasper')
        return new Response(null, { status: 403 })
      const name = path.split('/')[3]
      if (options?.method === 'POST' && ['security-audit', 'backup'].includes(name)) {
        demo.maintenancePosts.push(name)
        return Response.json({ ok: true, name, pid: 701 })
      }
      if (path === '/api/actions/' + name + '/status')
        return Response.json({ name, pid: 701, running: false, exit_code: 0, lines: [
          'Output for Atlas', '=== ' + name + ' started today ===', 'password=sample-only',
        ] })
      return new Response(null, {status:404})
    }
  }, address.port)
  const writes = () => app.evaluate(() => (globalThis as ReceiptDemo).maintenancePosts)
  await jasper(page)
  await page.evaluate(() => { navigator.clipboard.writeText = async (text) => { document.body.dataset.copied = text } })
  await page.locator('#composer').fill('Draft for Jasper')
  await accountAction(page, 'Advanced Bot settings')
  await tab(page, 'System & setup')
  await panel(page).getByRole('button', { name: /Gateway maintenance/ }).click()
  const dialog = panel(page)
  for (const [name, operation, details, theme] of [
    ['Security audit', 'security-audit', /settings and skills of @jasper/, 'light'],
    ['Create backup', 'backup', /@jasper.*credentials/, 'dark'],
  ] as const) {
    await resize(520, 500)
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' })
    const before = await writes()
    const review = button(page, 'Review ' + name)
    await review.press('Enter')
    await expect(dialog.getByText(details)).toBeVisible()
    await button(page, 'Cancel').press('Enter')
    expect(await writes()).toEqual(before)
    await review.press('Enter')
    await button(page, 'Confirm').scrollIntoViewIfNeeded()
    await dialog.screenshot({ path: 'test-results/maintenance-' + theme + '.png', scale: 'css' })
    await button(page, 'Confirm').press('Enter')
    await expect(dialog.getByLabel('Check operation')).toHaveValue(operation)
    await expect(dialog.getByText('Completed', {exact:true})).toBeVisible()
    const log = dialog.locator('pre')
    await expect(log).toContainText('=== ' + operation)
    await expect(log).toContainText('[redacted]')
    await expect(log).not.toContainText('sample-only')
    await expect(log).not.toContainText('Atlas')
    await button(page, 'Copy output').click()
    await expect.poll(() => page.evaluate(() => document.body.dataset.copied)).toBe('=== ' + operation + ' started today ===\npassword=[redacted]')
    await expect(button(page, 'Save output…')).toBeVisible()
    expect(await writes()).toEqual([...before, operation])
    expect(await dialog.locator('.agent-scroll').evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThan(2)
  }
  await page.keyboard.press('Escape')
  await expect(page.locator('#composer')).toHaveValue('Draft for Jasper')
})

test('maintenance reviews the release channel, waits for active work, and cancels the correct update', async ({
  hq: { page, server, resize },
}) => {
  let channel = 'stable'
  const action_id = 'reviewed-update'
  const active_work = [{work_id:'jasper-1',profile:'jasper',title:'Review drawing',current_tool:'Render'}]
  let cancelled = false
  const api = services(server, ({path, method, body, profile, query}) => {
    if (profile !== 'default') return 403
    if (path === '/api/hermes/update/check') return {
      update_available: true, current_version: '2', source_version: '1', rollback_to:'1',
      channel, channel_selectable: true, install_method: 'git', can_apply: true,
    }
    if (path === '/api/hermes/update/channel' && method === 'POST') {
      channel = String(body.channel)
      return { channel }
    }
    if (path === '/api/hermes/update/active-work') return {active_work}
    if (path === '/api/hermes/update') return {ok:true,name:'hermes-update',action_id}
    if (path === '/api/hermes/update/cancel' && body.action_id === action_id) {
      cancelled = true
      return {ok:true,cancelled:true,pending_exit:false}
    }
    if (path === '/api/actions/hermes-update/status' && query.get('action_id') === action_id) return {
      name:'hermes-update', action_id, running:!cancelled, cancelled,
      waiting_for_idle:!cancelled, can_cancel:!cancelled, active_work, wait_remaining_s:90,
      receipt:{action_id:'older-run', outcome:'success',post_version:'stale version'},
    }
    return 404
  })
  const writes = () => api.filter((call) => call.method === 'POST').map((call) => [call.path,call.body])
  await jasper(page)
  await page.locator('#composer').fill('Retain this draft.')
  await accountAction(page, 'Advanced Bot settings')
  await tab(page, 'System & setup')
  const dialog = panel(page)
  await dialog.getByRole('button', { name: /Gateway maintenance/ }).click()
  const picker = dialog.getByLabel('Hermes update channel')
  await expect(picker).toHaveValue('stable')
  await picker.selectOption('canary')
  await expect(dialog).toContainText('Use canary for all Bots')
  expect(writes()).toEqual([])
  await button(page,'Change channel').press('Enter')
  await expect(dialog).toContainText('Hermes update channel changed.')
  await expect(picker).toHaveValue('canary')
  await button(page,'Review Update Hermes').press('Enter')
  await expect(dialog).toContainText('Updating moves Hermes back to 1.')
  await expect(dialog).toContainText('@jasper · Review drawing · Render')
  await button(page,'Confirm').press('Enter')
  await expect(dialog).toContainText('Waiting for active work · up to 90s')
  await expect(dialog).not.toContainText('stale version')
  await resize(520,500)
  await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'})
  await button(page,'Cancel update…').scrollIntoViewIfNeeded()
  await dialog.screenshot({path:'test-results/update-wait-dark.png',scale:'css'})
  await button(page,'Cancel update…').press('Enter')
  await expect(dialog).toContainText('Cancel this update?')
  await page.emulateMedia({colorScheme:'light',reducedMotion:'reduce'})
  await button(page,'Cancel update').scrollIntoViewIfNeeded()
  await dialog.screenshot({path:'test-results/update-cancel-light.png',scale:'css'})
  expect(writes()).toEqual([['/api/hermes/update/channel',{channel:'canary'}],['/api/hermes/update',{}]])
  await button(page,'Cancel update').dblclick()
  await expect(dialog).toContainText('Update cancelled')
  expect(writes()).toEqual([
    ['/api/hermes/update/channel',{channel:'canary'}],
    ['/api/hermes/update',{}],
    ['/api/hermes/update/cancel',{action_id}],
  ])
  await page.keyboard.press('Escape')
  await expect(page.locator('#composer')).toHaveValue('Retain this draft.')
})

test('maintenance rechecks the active work after reconnect and distinguishes a partial update from success', async ({
  hq: { page, server },
}) => {
  const action_id = 'waiting-update'
  let offline = true
  let forced = false
  let work = 'Line drawing'
  const api = services(server, ({path, body}) => {
    if (path === '/api/hermes/update/check') return {update_available:false}
    if (path === '/api/actions/hermes-update/status') {
      if (offline) return 503
      return forced
        ? { action_id,running:false,exit_code:0,receipt:{action_id,outcome:'partial',followups:[{step:'Restart',reason:'Review gateway'}]} }
        : { action_id,running:true,waiting_for_idle:true,active_work:[{work_id:work,profile:'atlas',title:work}] }
    }
    if (path === '/api/hermes/update' && body.escalate === true) {
      forced = true
      return {name:'hermes-update',ok:true,forced:true,action_id}
    }
    return 404
  })
  await open(page)
  await tab(page,'System & setup')
  const dialog = panel(page)
  await dialog.getByRole('button',{name:/Gateway maintenance/}).click()
  await dialog.getByLabel('Check operation').selectOption('hermes-update')
  await expect(dialog).toContainText('Check again after reconnecting')
  offline = false
  await dialog.getByText('Check again after reconnecting').click()
  await expect(dialog).toContainText('Line drawing')
  await button(page,'Stop work…').click()
  work = 'Replacement drawing'
  await button(page,'Stop work').click()
  await expect(dialog).toContainText('The active work changed.')
  await expect(dialog).toContainText('Replacement drawing')
  expect(api.filter((call) => call.method === 'POST')).toHaveLength(0)
  await button(page,'Stop work…').click()
  await button(page,'Stop work').click()
  await expect(dialog).toContainText('Update result · partial')
  await expect(dialog).toContainText('Restart · Review gateway')
  await expect(button(page,'Stop work…')).toHaveCount(0)
  expect(api.filter((call) => call.method === 'POST').map((call) => call.body)).toEqual([{action_id,escalate:true,force:true}])
})

test('Gateway usage history compares each Bot once, switches daily measures and retains a good report on failure',async({
  hq:{page,server,resize},
},info)=>{
  test.slow()
  let available=true
  const people=['default','atlas','jasper']
  server.profiles=server.profiles.filter(b=>people.includes(b.name))
  const calls=services(server,({path,profile,query})=>{
    if (path!=='/api/analytics/usage') return
    const days=Number(query.get('days'))
    if (!available || days===90&&profile==='jasper') return 503
    if(days===7) return {period_days:days,totals:{total_input:0,total_output:0,total_sessions:0,total_estimated_cost:0},daily:[]}
    const base=people.indexOf(profile)+1
    return {
      profile,period_days:days,
      totals:{total_input:(days===365?Array.from({length:365},(_,i)=>14+(i*73)%81).reduce((a,b)=>a+b,0):1370)*base,
        total_output:(days===365?18*365:246)*base,total_estimated_cost:base*0.25,total_sessions:(days===365?730:20)*base,total_cache_read:10*base,total_cache_write:2*base},
      daily:Array.from({length:days===365?365:14},(_,i)=>({
        day:new Date(Date.UTC(2026,0,1+i)).toISOString().slice(0,10),
        input_tokens:base*(days===365 ? 14+(i*73)%81 : i===5?500:i%2===0?90:40),
        output_tokens:base*(days===365 ? 18 : i===5?50:i===1?16:15),
        sessions:base*(days===365 ? 2 : i===2?7:1),
      })),
      by_model:days===365?[]:[{model:'First model',input_tokens:700*base,output_tokens:108*base,sessions:11*base,estimated_cost:base*0.12},
                {model:'Second model',input_tokens:670*base,output_tokens:138*base,sessions:9*base,estimated_cost:base*0.13}],
      skills:{top_skills:[{skill:'Sketch',total_count:base*10},{skill:'Review',total_count:base*5}]},
      other:'OMIT_THIS_METADATA',
    }
  })
  await page.reload()
  await resize(1340,900)
  await jasper(page)
  await page.locator('#composer').fill('My cost comparison')
  await accountAction(page,'Advanced Bot settings')
  await tab(page,'System & setup')
  await panel(page).getByRole('button',{name:/Gateway usage history/}).click()
  const report=panel(page).locator('.gateway-report')
  const requests=()=>calls.filter(c=>c.path==='/api/analytics/usage')
  const period=report.getByLabel('Reporting period')
  const metric=report.getByLabel('Daily metric')
  const graph=report.getByRole('slider')
  await expect(graph).toHaveAccessibleName('Daily tokens')
  expect(requests().map(c=>c.profile).sort()).toEqual([...people].sort())
  await expect(report).toContainText('9,696')
  await expect(report).toContainText('120')
  await expect(report).toContainText('$1.50')
  await expect(report).toContainText('60 read · 12 written')
  await expect(report).toContainText('50% of listed tokens')
  await expect(report).toContainText('60 uses')
  await expect(report).not.toContainText('OMIT_THIS_METADATA')
  await graph.press('Home')
  await expect(graph).toHaveAttribute('aria-valuetext',/630 tokens/)
  await graph.press('PageUp')
  await graph.press('ArrowLeft')
  await graph.press('ArrowLeft')
  await expect(graph).toHaveAttribute('aria-valuetext',/3,300 tokens/)
  await page.emulateMedia({colorScheme:'light',reducedMotion:'reduce'})
  const heights = await graph.evaluate(chart => Array.from(chart.children, column => ({
    background: getComputedStyle(column).backgroundColor,
    fraction: Array.from(column.children, bar => bar.getBoundingClientRect().height).reduce((a,b)=>a+b,0) / chart.clientHeight,
  })))
  expect(heights[0].background).toBe('rgba(0, 0, 0, 0)')
  expect(heights[0].fraction).toBeCloseTo(630/3300,2)
  expect(heights[5].fraction).toBeCloseTo(1,2)
  expect(await report.locator('.gateway-timeline').evaluate(e=>e.scrollHeight-e.clientHeight)).toBeLessThan(2)
  await page.screenshot({path:info.outputPath('gateway-history-wide.png'),scale:'css'})
  await accessible(page)
  await metric.selectOption('sessions')
  await expect(graph).toHaveAccessibleName('Daily sessions')
  await graph.press('Home')
  await graph.press('ArrowRight')
  await graph.press('ArrowRight')
  await expect(graph).toHaveAttribute('aria-valuetext',/42 sessions/)
  await report.locator('summary').press('Enter')
  await expect(report.locator('.usage-details .row')).toHaveCount(14)
  await period.selectOption('7')
  await expect(report).toContainText('No usage recorded for this period.')
  await expect(graph).toHaveCount(0)
  await period.selectOption('90')
  await expect(report).toContainText('2 of 3 Bots responded.')
  await expect(report).not.toContainText('@jasper')
  await period.selectOption('365')
  await expect(graph).toHaveAttribute('aria-valuemax','365')
  await graph.press('End')
  await expect(graph).toHaveAttribute('aria-valuenow','365')
  await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'})
  await resize(520,500)
  await graph.press('Home')
  await graph.press('ArrowRight')
  await graph.scrollIntoViewIfNeeded()
  await page.screenshot({path:info.outputPath('gateway-history-compact.png'),scale:'css'})
  expect(await report.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThan(2)
  await accessible(page)
  available=false
  await period.selectOption('30')
  await expect(report.getByRole('alert')).toBeVisible()
  await expect(report).toContainText('Showing the last successful 365-day report.')
  await expect(graph).toHaveAttribute('aria-valuemax','365')
  available=true
  await report.getByRole('button',{name:'Try again'}).click()
  await expect(graph).toHaveAttribute('aria-valuemax','14')
  await expect(report.getByRole('alert')).toHaveCount(0)
  await report.getByRole('button',{name:'Refresh gateway totals'}).press('Enter')
  await expect.poll(()=>requests().length).toBe(21)
  await expect(graph).toHaveAttribute('aria-valuemax','14')
  await expect(report).toContainText('All Bots on this gateway.')
  await page.keyboard.press('Escape')
  await expect(page.locator('#composer')).toHaveValue('My cost comparison')
})
