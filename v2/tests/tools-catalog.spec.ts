import type { Page } from '@playwright/test'
import { expect, jasper, test } from './support/fixture'
import { services } from './support/services'

const picture =
  'iVBORw0KGgoAAAANSUhEUgAAAGAAAAAwCAIAAABhdOiYAAAAUElEQVR4nO3QQQ0AIBDAMMC/5+ONAvZoFSzZnpml7LqdA5BRBllkkEUGWWSQRQZZZJBFBllkkEUGWWSQRQZZZJBFBllkkEUGWWSQRQZZZJA98QABxRt+YrMAAAAASUVORK5CYII='
const more = async (page: Page, name: string) => {
  await page.locator('.place-bar').getByRole('button', { name: 'More', exact: true }).click()
  await page
    .getByRole('group', { name: 'More destinations' })
    .getByRole('button', { name, exact: true })
    .click()
}
const listing = (name: string, patch: object = {}) => ({
  name,
  repo: 'https://github.com/studio/' + name,
  tier: 'community',
  category: 'tools',
  maintainer: 'studio',
  stars: 40,
  ...patch,
})

test('the Marketplace has themed shelves, a publisher filter and full listing pages', async ({
  hq: { page, app },
}, info) => {
  const raw = 'https://raw.githubusercontent.com/studio/beacon/'
  const plugins = [
    listing('beacon', {
      description: 'Lights the way. Disclosure — sends titles to a lamp.',
      version: '1.2.0',
      sha: 'b'.repeat(40),
      stars: 1799,
      platforms: ['macos', 'linux'],
      requiresHermes: '>=0.21.3',
      capabilities: { requiresEnv: ['BEACON_KEY'] },
      docsUrl: 'https://example.com/docs',
      image: raw + 'a.png',
      readmeUrl: raw + 'README.md',
    }),
    listing('lantern'),
    listing('relay', { category: 'platform' }),
  ]
  const skills = ['optional', 'NVIDIA', 'OpenAI'].map((source, i) => ({
    name: 'Skill ' + i,
    source,
    author: 'studio',
    slug: 'studio/skill-' + i,
    description: 'Example',
    installIdentifier: i ? 'studio/skills/skill-' + i : 'official/notes/skill-0',
  }))
  await app.evaluate(
    ({ clipboard, shell }, { plugins, skills, picture, raw }) => {
      const next = globalThis.fetch
      globalThis.fetch = async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input)
        if (url.href === raw + 'a.png') return new Response(Buffer.from(picture, 'base64'))
        if (url.href === raw + 'README.md')
          return new Response(
            '<p align="center">Beacon</p>\n\n## Setup\n\n[Guide](https://example.com/guide) and [file](docs/a.md)',
          )
        if (url.pathname.endsWith('/SKILL.md'))
          return new Response('---\nname: x\n---\nRead the lights first.')
        if (!['hermesagent.com', 'nousresearch.github.io', 'hermes-agent.nousresearch.com'].includes(url.hostname))
          return next(input, init)
        return Response.json(url.pathname.endsWith('plugins.json') ? plugins : skills)
      }
      clipboard.writeText('')
      const opened: string[] = []
      Object.assign(globalThis, { openedLinks: opened })
      shell.openExternal = async (url) => void opened.push(url)
    },
    { plugins, skills, picture, raw },
  )
  await jasper(page)
  await page.locator('#composer').fill('Keep my draft')
  await more(page, 'Skills & Plugins')
  const d = page.getByRole('dialog', { name: 'Skills & Plugins' })
  for (const title of [
    'Quality of Life Improvements',
    'Spotlight: studio',
    'Skills from Nous',
    'Talk to Hermes Anywhere',
    'Developer?',
  ])
    await expect(d.getByText(title, { exact: true })).toBeVisible()
  await d.screenshot({ path: info.outputPath('shelves.png'), scale: 'css' })
  await d.getByText('Spotlight: studio', { exact: true }).scrollIntoViewIfNeeded()
  await d.screenshot({ path: info.outputPath('shelves-2.png'), scale: 'css' })
  await d.getByRole('button', { name: /Open the Marketplace Website/ }).click()
  await d.getByRole('button', { name: /See All Skills/ }).click()
  await expect(d.getByText('3 results')).toBeVisible()
  await d.getByLabel('Publisher').selectOption('NVIDIA')
  await expect(d.getByText('1 results')).toBeVisible()
  await d.getByRole('button', { name: /Skill 1/ }).click()
  await d.getByRole('button', { name: 'Copy Command' }).click()
  await expect
    .poll(() => app.evaluate(({ clipboard }) => clipboard.readText()))
    .toBe('hermes skills install studio/skills/skill-1')
  await d.getByRole('button', { name: 'Read the Skill' }).click()
  const reader = page.getByRole('dialog', { name: 'Skill 1', exact: true })
  await expect(reader).toContainText('Read the lights first.')
  await expect(reader).not.toContainText('name: x')
  await page.keyboard.press('Escape')
  await d.getByRole('button', { name: 'Back to catalog' }).click()
  await d.getByRole('button', { name: 'Clear filters' }).click()
  await d.getByLabel('Listing type').selectOption('')
  await d
    .getByRole('button', { name: /beacon/ })
    .first()
    .click()
  await expect(d.getByRole('img', { name: 'Picture of beacon' })).toBeVisible()
  await expect(d).toContainText('Sends titles to a lamp.')
  await expect(d).toContainText('1.2.0 · commit bbbbbbb')
  await expect(d).toContainText('macOS and Linux')
  await expect(d).toContainText('0.21.3 or newer')
  await expect(d).toContainText('It needs a key once it’s installed: BEACON_KEY.')
  await d.screenshot({ path: info.outputPath('listing.png'), scale: 'css' })
  await d.getByText('More by studio').scrollIntoViewIfNeeded()
  await d.screenshot({ path: info.outputPath('listing-2.png'), scale: 'css' })
  await d.getByRole('button', { name: 'Read the README' }).click()
  const readme = page.getByRole('dialog', { name: 'beacon README' })
  await expect(readme.getByRole('heading', { name: 'Setup' })).toBeVisible()
  await expect(readme).not.toContainText('<p')
  await readme.screenshot({ path: info.outputPath('readme.png'), scale: 'css' })
  await readme.getByRole('link', { name: 'Guide' }).click()
  await page.keyboard.press('Escape')
  await d.getByRole('button', { name: /See in the Hermes Marketplace/ }).click()
  await expect
    .poll(() => app.evaluate(() => (globalThis as unknown as { openedLinks: string[] }).openedLinks))
    .toEqual([
      'https://hermes-agent.nousresearch.com/marketplace',
      'https://example.com/guide',
      'https://hermes-agent.nousresearch.com/marketplace/beacon',
    ])
  await d.getByRole('button', { name: /lantern/ }).click()
  await expect(d.getByRole('button', { name: /beacon/ })).toBeVisible()
  await d.getByRole('button', { name: 'Back to catalog' }).click()
  await d.getByRole('button', { name: /Telegram/ }).click()
  await expect(page.getByRole('dialog', { name: 'Settings', exact: true })).toContainText('Channels')
  await page.keyboard.press('Escape')
  await expect(page.locator('#composer')).toHaveValue('Keep my draft')
})

test('a repository install can stay off, replace a copy and pin one commit', async ({
  hq: { page, server },
}, info) => {
  const sha = 'a'.repeat(40)
  const original = server.answer.bind(server)
  server.answer = (profile, method, p) =>
    method !== 'plugins.manage'
      ? original(profile, method, p)
      : p.action === 'inspect'
        ? { ok: true, agent: true, sha, agent_name: 'Notes' }
        : p.action === 'install'
          ? { ok: p.force === true, error: 'notes is already installed' }
          : original(profile, method, p)
  await jasper(page)
  await more(page, 'Skills & Plugins')
  const d = page.getByRole('dialog', { name: 'Skills & Plugins' })
  await d.getByRole('button', { name: 'Install by name or URL' }).click()
  await d.getByLabel('GitHub repository').fill('studio/notes')
  await d.getByLabel('Pin to Commit (Optional)').fill('main')
  await expect(d.getByRole('alert')).toContainText('full 40-character commit SHA')
  await expect(d.getByRole('button', { name: 'Review plugin' })).toBeDisabled()
  await d.getByLabel('Pin to Commit (Optional)').fill(sha)
  await d.getByRole('switch', { name: 'Turn On After Installing' }).click()
  await d.screenshot({ path: info.outputPath('install-options.png'), scale: 'css' })
  await d.getByRole('button', { name: 'Review plugin' }).click()
  await expect(d).toContainText('This installs code, switched off')
  await d.getByRole('button', { name: 'Install Notes' }).click()
  await expect(d.getByRole('alert')).toContainText('Turn on Replace If Already Installed')
  await d.getByRole('button', { name: 'Done' }).click()
  await d.getByRole('switch', { name: 'Replace If Already Installed' }).click()
  await d.getByRole('button', { name: 'Review plugin' }).click()
  await d.getByRole('button', { name: 'Install Notes' }).click()
  await expect(d).toContainText('Plugin installed.')
  expect(
    server.calls
      .filter((c) => c.method === 'plugins.manage' && c.params.action === 'install')
      .map((c) => c.params),
  ).toMatchObject([
    { identifier: 'studio/notes', ref: sha, enable: false },
    { identifier: 'studio/notes', ref: sha, enable: false, force: true },
  ])
})

test('Terminal shows where commands run and asks before a backend that isn’t set up, and Vision leads to its model', async ({
  hq: { app, page, server },
}, info) => {
  const original = server.answer.bind(server)
  server.answer = (profile, method, q) => {
    const result = original(profile, method, q)
    return method === 'profiles.describe' && q.name === 'jasper'
      ? {
          ...(result as object),
          toolsets: ['terminal', 'vision', 'computer_use'].map((name) => ({
            name,
            label: name,
            enabled: true,
          })),
        }
      : result
  }
  // The local fixture has no gateway owner, so its model settings are answered here.
  await app.evaluate(({ ipcMain, BrowserWindow }) => {
    type Handler = (event: unknown, key: string, payload: unknown) => Promise<unknown>
    const handler = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })._invokeHandlers.get(
      'hq:call',
    )!
    const slot = { provider: 'fixture', model: 'studio' }
    BrowserWindow.getAllWindows()[0].webContents.ipc.handle(
      'hq:call',
      (event, key: string, payload: unknown) =>
        key === 'modelSetup'
          ? Promise.resolve({
              area: 'helpers',
              revision: 'x',
              data: {
                main: slot,
                tasks: [
                  {
                    task: 'vision',
                    label: 'Vision',
                    hint: '',
                    plugin: '',
                    inherit: '',
                    endpoint: '',
                    effort: '',
                    ...slot,
                  },
                ],
              },
            })
          : handler(event, key, payload),
    )
  })
  let active = 'local'
  const calls = services(server, ({ path, method, body }) => {
    if (path === '/api/tools/terminal/backend' && method === 'PUT') {
      active = String(body.backend)
      return { ok: true }
    }
    if (path === '/api/tools/terminal/backends')
      return {
        active,
        backends: [
          { name: 'local', label: 'Local', description: 'Runs on the Hermes computer', status: 'ready' },
          {
            name: 'docker',
            label: 'Docker',
            description: 'Runs in a container',
            status: 'needs_setup',
            detail: 'Docker is not running.',
          },
        ],
      }
    return 404
  })
  await jasper(page)
  await page.getByRole('button', { name: 'Search', exact: true }).first().click()
  const input = page.getByRole('dialog', { name: 'Search', exact: true }).getByRole('combobox')
  await input.fill('Tools & permissions')
  await expect(page.getByRole('option').first()).toContainText('Tools & permissions')
  await input.press('Enter')
  const panel = page.getByRole('dialog', { name: 'Settings', exact: true })
  await panel.getByRole('button', { name: 'Configure terminal' }).click()
  const editor = page.getByRole('dialog', { name: 'Configure terminal' })
  await expect(editor).toContainText('Docker is not running.')
  await editor.screenshot({ path: info.outputPath('backends.png'), scale: 'css' })
  await editor.getByRole('button', { name: /Docker/ }).click()
  const ask = page.getByRole('dialog', { name: 'Select Docker Anyway?' })
  await expect(ask).toContainText('no terminal or file tools until setup is finished')
  await ask.getByRole('button', { name: 'Cancel' }).click()
  expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(0)
  await editor.getByRole('button', { name: /Docker/ }).click()
  await ask.getByRole('button', { name: 'Select Anyway' }).click()
  await expect(editor.getByRole('alert')).toContainText('commands will fail until setup is complete')
  await editor.getByRole('button', { name: 'Use Local' }).click()
  await expect(editor.getByRole('status')).toContainText('Terminal commands now run locally.')
  expect(calls.filter((c) => c.method === 'PUT').map((c) => c.body)).toEqual([
    { backend: 'docker' },
    { backend: 'local' },
  ])
  await page.keyboard.press('Escape')
  await panel.getByRole('button', { name: 'Configure computer_use' }).click()
  await expect(page.getByRole('dialog', { name: 'Configure computer_use' })).toContainText(
    'Computer Use needs permissions granted on the screen',
  )
  await page.keyboard.press('Escape')
  await panel.getByRole('button', { name: 'Configure vision' }).click()
  await page
    .getByRole('dialog', { name: 'Configure vision' })
    .getByRole('button', { name: 'Choose Vision Model' })
    .click()
  await expect(page.getByRole('dialog', { name: 'Configure vision' })).toHaveCount(0)
  await expect(panel).toContainText('Helper models')
})
