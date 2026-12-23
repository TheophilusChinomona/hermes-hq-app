import type { Page } from '@playwright/test'
import { HEAD_KEY, HEAD_VERSION } from '../src/hq/heads/head'
import { interfaceFonts } from '../src/shared/desktop'
import { swatches } from '../src/shared/types'
import { expect, jasper, test } from './support/fixture'

async function appearance(page: Page) {
  await page.getByRole('button', { name: 'Settings', exact: true }).press('Enter')
  const panel = page.getByRole('dialog', { name: 'Settings', exact: true })
  await panel.getByRole('button', { name: 'Appearance', exact: true }).press('Enter')
  return panel
}

function contrast(first: string, second: string) {
  function luminance(color: string) {
    const [r, g, b] = color
      .match(/\d+/g)!
      .map((n) => Number(n) / 255)
      .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const a = luminance(first),
    b = luminance(second)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

const white = 'rgb(255, 255, 255)'

test('sent messages and send controls keep white text for every accent and follow theme and Bot changes', async ({
  hq: { page, resize, server },
}) => {
  await resize(1440, 900)
  await jasper(page)
  await page.locator('#composer').fill('Keep the Friday draft')
  const browser = page.locator('#browser-toggle')
  await browser.press('Enter')
  await expect(browser).toHaveAttribute('aria-expanded', 'true')
  const panel = await appearance(page)
  const theme = panel.getByLabel('Theme', { exact: true })
  const accent = panel.getByLabel('Accent color', { exact: true })
  const bubble = page.locator('.chat .user .bubble').last()
  const send = page.locator('.compose-bar .send')
  const html = page.locator('html')
  async function check(hex: string, mode: 'dark' | 'light') {
    await expect(html).toHaveAttribute('data-theme', mode)
    await expect(html).toHaveCSS('--bot-color', hex)
    const channels = hex
      .match(/[0-9a-f]{2}/gi)!
      .map((c) => Math.round(parseInt(c, 16) * (mode === 'dark' ? 0.875 : 0.94)))
    const original = 'rgb(' + channels.join(', ') + ')'
    const fill = await bubble.evaluate((el) => getComputedStyle(el).backgroundColor)
    await expect(bubble.locator('.user-content')).toHaveCSS('color', white)
    expect(contrast(white, fill), mode + ' ' + hex).toBeGreaterThanOrEqual(4.7)
    if (contrast(white, original) >= 4.7) expect(fill).toBe(original)
    else {
      // Stop near the target and keep the same hue, even for bright yellow and white.
      expect(contrast(white, fill)).toBeLessThan(5)
      const actual = fill.match(/\d+/g)!.map(Number)
      const scale = Math.max(...actual) / Math.max(...channels)
      channels.forEach((c, i) => expect(Math.abs(c * scale - actual[i])).toBeLessThanOrEqual(1))
    }
    await expect(send).toHaveCSS('color', white)
    await expect(send).toHaveCSS('background-color', fill)
  }
  for (const mode of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: mode === 'dark' ? 'light' : 'dark', reducedMotion: 'reduce' })
    await theme.selectOption(mode)
    for (const hex of Object.values(swatches)) {
      await accent.selectOption(hex)
      await check(hex, mode)
      const icon = await browser.evaluate((el) => getComputedStyle(el).color)
      const surfaces = await page
        .locator('.chat, .sidebar, .chat-title')
        .evaluateAll((elements) => elements.map((el) => getComputedStyle(el).backgroundColor))
      for (const surface of surfaces) {
        expect(contrast(icon, surface), mode + ' ' + hex + ' on ' + surface).toBeGreaterThanOrEqual(4.5)
      }
    }
  }
  await page.reload()
  await expect(html).toHaveAttribute('data-theme', 'dark')
  await expect(page.locator('#composer')).toHaveValue('Keep the Friday draft')
  await check(swatches.Gray, 'dark')
  await appearance(page)
  await theme.selectOption('system')
  await accent.selectOption('bot')
  await page.keyboard.press('Escape')
  await check(swatches.Brown, 'light')
  await page.emulateMedia({ colorScheme: 'dark' })
  await check(swatches.Brown, 'dark')
  server.threads.set('atlas-main', [{ row_id: 1, role: 'user', text: 'A question about the release.' }])
  await page.getByTitle('Atlas', { exact: true }).click()
  await page.locator('#composer').fill('An Atlas draft')
  await check(swatches.Amber, 'dark')
  await page.getByTitle('Jasper', { exact: true }).click()
  await expect(page.locator('#composer')).toHaveValue('Keep the Friday draft')
  await check(swatches.Brown, 'dark')
})

test('Bot color follows the face, with neutral bubbles for paper and ink', async ({
  hq: { page, resize, server },
}) => {
  const faces = [
    ['Jasper', 'sky', 'rgb(39, 112, 217)', 'rgb(39, 112, 217)'],
    ['Atlas', 'slate', 'rgb(107, 118, 136)', 'rgb(107, 118, 136)'],
    ['Tulip', 'paper', 'rgb(216, 216, 216)', 'rgb(68, 68, 68)'],
    ['Orbit', 'ink', 'rgb(10, 10, 10)', 'rgb(62, 62, 62)'],
  ] as const
  for (const [title, color] of faces) {
    const profile = server.profiles.find((p) => p.name === title.toLowerCase())!
    profile.ui_meta[HEAD_KEY] = { v: HEAD_VERSION, theme: 'shape', color }
    profile.ui_meta['hermes-bots'].color = swatches.Pink
    server.threads.set(profile.name + '-main', [
      {
        row_id: 1,
        role: 'user',
        text: '@file:review.html\n@url:https://example.com/plan\n\nCheck the plan.',
      },
    ])
  }
  await page.reload()
  const bubble = page.locator('.chat .user .bubble').last()
  for (const [title, color, light, dark] of faces) {
    await resize(1440, 900)
    await page.getByTitle(title, { exact: true }).click()
    await page.locator('#composer').fill('Draft for ' + title)
    await resize(520, 500)
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      const fill = colorScheme === 'dark' ? dark : light
      await expect(bubble).toHaveCSS('background-color', fill)
      const ink =
        color === 'paper' ? await page.locator('html').evaluate((el) => getComputedStyle(el).color) : white
      expect(contrast(ink, fill)).toBeGreaterThanOrEqual(4.5)
      for (const selector of ['.user-content', '.sent-link', '.file-chip strong', '.file-chip small']) {
        await expect(bubble.locator(selector)).toHaveCSS('color', ink)
      }
      await expect(bubble.locator('.file-chip small')).toHaveCSS('opacity', '1')
      await expect(page.locator('.compose-bar .send')).toHaveCSS('color', ink)
      await expect(page.locator('.compose-bar .send')).toHaveCSS('background-color', fill)
      await expect(page.locator('#composer')).toHaveValue('Draft for ' + title)
    }
  }
})

test('sidebar and chat placement update together and persist without losing the current draft', async ({
  hq: { page, resize, server },
}) => {
  await resize(1280, 800)
  for (let n = 0; n <= 5; n++) {
    const id = 'jasper-sample-' + n
    server.threads.set(id, [{ row_id: 1, role: 'assistant', text: 'Samples' }])
    server.titles.set(id, 'Samples ' + n)
  }
  server.pinnedSessions.add('jasper-sample-0')
  server.unreadSessions.add('jasper-sample-1')
  await jasper(page)
  await page.locator('#composer').fill('Bring the samples')
  const panel = await appearance(page)
  const choices = panel.getByLabel('Chats under Bots', { exact: true })
  const children = page.locator('[aria-label="Chats under Jasper"] button[title]')
  const tabs = page.locator('.chat-tabs')
  await expect(tabs).toBeVisible()
  await expect(page.locator('.pin-grid')).toBeVisible()
  await panel.getByLabel('Pinned Bots', { exact: true }).selectOption('rows')
  await expect(page.locator('.pin-rows')).toBeVisible()
  await choices.selectOption('active')
  await expect(children).toHaveAttribute('title', 'Samples 1')
  await choices.selectOption('pinned')
  await expect(children).toHaveAttribute('title', 'Samples 0')
  for (const n of [1, 2, 3, 5]) {
    await choices.selectOption('recent:' + n)
    await expect(children).toHaveCount(1 + n)
  }
  await choices.selectOption('off')
  await expect(children).toHaveCount(0)
  await choices.selectOption('pinned')
  await panel.getByRole('switch', { name: 'Other chats at the top' }).press('Space')
  await expect(tabs).toHaveCount(0)
  const compact = panel.getByRole('switch', { name: 'Compact sidebar' })
  await compact.press('Space')
  await expect(page.locator('.sidebar')).toBeHidden()
  await page.reload()
  await expect(page.locator('#composer')).toHaveValue('Bring the samples')
  await expect(page.locator('.sidebar')).toBeHidden()
  await appearance(page)
  await expect(compact).toBeChecked()
  await compact.press('Space')
  await expect(page.locator('.pin-rows')).toBeVisible()
  await expect(children).toHaveAttribute('title', 'Samples 0')
  await expect(tabs).toHaveCount(0)
  await panel.getByRole('switch', { name: 'Other chats at the top' }).press('Space')
  await expect(tabs).toBeVisible()
})

test('conversation preferences independently control summaries, cards and file changes at minimum width', async ({
  hq: { page, resize, server },
}) => {
  server.threads.get('jasper-main')!.push(
    {
      role: 'tool',
      row_id: 201,
      tool_call_id: 'edit',
      name: 'edit_file',
      args: { path: 'sample.md' },
      text: JSON.stringify({ ok: true, diff: '@@ -0 +1 @@\n+Oak' }),
    },
    {
      role: 'tool',
      row_id: 202,
      tool_call_id: 'draft',
      name: 'draft_message',
      args: { app: 'Mail', to: 'June', body: 'Bring samples' },
      text: '{"ok":true}',
    },
    { role: 'assistant', row_id: 203, text: 'Ready to review.' },
  )
  await page.getByTitle('Jasper', { exact: true }).click()
  const changes = page.locator('.chat .changes-toggle')
  const draft = page.locator('.chat [aria-label="Mail draft"]')
  await expect(changes).toHaveAttribute('aria-expanded', 'false')
  await expect(draft).toBeVisible()
  const panel = await appearance(page)
  await expect(panel.getByRole('switch', { name: 'Show tool steps' })).toHaveCount(0)
  await expect(panel.getByLabel('Open links in')).toHaveCount(0)
  await panel.getByRole('button', { name: 'Chat & browser', exact: true }).press('Enter')
  await resize(520, 500)
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  const toggle = (name: string) => panel.getByRole('switch', { name, exact: true }).press('Space')
  const files = panel.getByLabel('File changes', { exact: true })
  await toggle('Show completed tool summaries')
  await expect(page.locator('.chat .reveal-steps')).toBeVisible()
  await toggle('Show tool steps')
  await expect(panel.getByLabel('Live tool calls')).toHaveCount(0)
  await expect(page.locator('.chat .reveal-steps')).toHaveCount(0)
  await toggle('Show result cards')
  await expect(draft).toHaveCount(0)
  await files.selectOption('expanded')
  await expect(changes).toHaveAttribute('aria-expanded', 'true')
  await expect(page.locator('.chat .changed-files')).toContainText('+Oak')
  await files.selectOption('hidden')
  await expect(changes).toHaveCount(0)
  await toggle('Show result cards')
  await expect(draft).toBeVisible()
  await files.selectOption('folded')
  await expect(changes).toHaveAttribute('aria-expanded', 'false')
  await toggle('Show tool steps')
  await expect(page.locator('.chat .reveal-steps')).toBeVisible()
  await expect(panel.locator('.agent-scroll')).toHaveCount(1)
  expect(await panel.locator('.agent-scroll').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThan(
    2,
  )
})

test('Installed interface fonts render by name in Settings and chat', async ({ hq: { page, resize } }) => {
  await resize(1440, 900)
  await jasper(page)
  const panel = await appearance(page)
  const picker = panel.getByLabel('Interface font', { exact: true })
  await expect(picker.locator('option')).toHaveCount(20)
  const bundled = ['Barlow Condensed', 'Bebas Neue', 'Manrope', 'Outfit', 'Sora', 'Space Grotesk']
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('DOM.enable')
  await cdp.send('CSS.enable')
  const { root } = await cdp.send('DOM.getDocument')
  for (const [id, family] of interfaceFonts) {
    if (['standard', 'nous', 'system', 'mono'].includes(id)) continue
    await picker.selectOption({ label: family })
    await expect(picker).toHaveValue(id)
    await expect(page.locator('#composer')).toHaveCSS('font-family', new RegExp(family))
    await expect(page.locator('.chat .assistant .bubble').last()).toHaveCSS('font-family', new RegExp(family))
    if (process.platform === 'darwin' || bundled.includes(family)) {
      await page.evaluate(async () => { await document.fonts.ready })
      for (const selector of ['dialog .agent-top h2', '.chat .assistant .markdown p']) {
        const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector })
        const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId })
        if (bundled.includes(family)) expect.soft(fonts.some(font => font.isCustomFont), family).toBe(true)
        // Core Text can include the weight in the heading's family, e.g. Avenir Next Demi Bold.
        expect.soft(fonts.map(font => font.familyName), selector).toContainEqual(expect.stringMatching(new RegExp('^' + family + '( |$)')))
      }
    }
  }
  await cdp.detach()
})

test('Interface font changes titles and chat independently of theme and text size', async ({ hq: { page, resize } }) => {
  await resize(1440, 900)
  await jasper(page)
  const composer = page.locator('#composer')
  await composer.fill('Keep this draft')
  const panel = await appearance(page)
  const font = panel.getByLabel('Interface font', { exact: true })
  const size = panel.getByLabel('Interface text', { exact: true })
  await expect(font).toHaveValue('standard')
  await size.selectOption('large')
  await font.selectOption('nous')
  await expect(panel.locator('.agent-top h2')).toHaveCSS('font-family', /^Oswald/)
  await expect(page.locator('html')).toHaveCSS('font-weight', '500')
  await expect(composer).toHaveCSS('font-family', /Mona Sans/)
  await expect(page.locator('.chat .assistant .bubble').last()).toHaveCSS('font-family', /Mona Sans/)
  expect(await page.evaluate(async () => {
    await document.fonts.ready
    return [...document.fonts].filter(face => face.status === 'loaded').map(face => face.family).join(' ')
  })).toMatch(/Mona Sans.*Oswald|Oswald.*Mona Sans/)
  await panel.getByLabel('Theme', { exact: true }).selectOption('dark')
  await page.reload()
  await expect(composer).toHaveValue('Keep this draft')
  await expect(composer).toHaveCSS('font-family', /Mona Sans/)
  await appearance(page)
  await expect(size).toHaveValue('large')
  await expect(font).toHaveValue('nous')
  await font.selectOption('system')
  await expect(composer).toHaveCSS('font-family', /^system-ui/)
  await font.selectOption('mono')
  await expect(composer).toHaveCSS('font-family', /monospace/)
  await panel.getByRole('button', { name: 'Reset chat appearance', exact: true }).click()
  await expect(font).toHaveValue('mono')
  await panel.getByRole('button', { name: 'Reset interface and chat appearance' }).click()
  await expect(font).toHaveValue('standard')
  await expect(composer).toHaveCSS('font-family', /^Inter/)
})
