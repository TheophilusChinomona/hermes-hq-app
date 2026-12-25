import { test, expect } from './support/fixture'
import { gateway, openStudio } from './support/open-claw'
import { toolbox } from './support/open-claw-ui'

test('An OpenClaw chat draws contour lines and sets its approval policy beside the model', async ({
  hq,
}, info) => {
  test.skip(process.platform !== 'darwin')
  const studio = await gateway(false)
  try {
    let file: Record<string, unknown> = { version: 1, defaults: { ask: 'on-miss', security: 'allowlist' } }
    Object.assign(studio.methods, {
      'exec.approvals.get': () => ({ file, hash: 'one', exists: true }),
      'exec.approvals.set': (q: { file: Record<string, unknown> }) => {
        file = q.file
        return { ok: true }
      },
    })
    const page = await openStudio(hq, studio, true)
    await hq.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1100, 760))
    const root = page.locator('html')
    const drawn = () =>
      root.evaluate(
        (el) => getComputedStyle(el).getPropertyValue('--chat-picture').split('%3Ccircle').length - 1,
      )
    await page.getByRole('button', { name: 'Settings', exact: true }).first().click()
    const settings = page.getByRole('dialog').last()
    await settings.getByRole('button', { name: 'Appearance', exact: true }).click()
    await settings.getByRole('switch', { name: 'Desktop look' }).click()
    await expect(root).toHaveAttribute('data-chat-background', 'lines')
    await expect.poll(drawn).toBe(22)
    await expect(hq.page.locator('html')).not.toHaveAttribute('data-chat-background', 'lines')
    const choices = settings.getByRole('radiogroup', { name: 'Chat background' })
    await choices.getByText('None', { exact: true }).click()
    await expect(root).toHaveAttribute('data-chat-background', 'plain')
    await choices.getByText('Contour Lines', { exact: true }).click()
    await expect(root).toHaveAttribute('data-chat-background', 'lines')
    await page.keyboard.press('Escape')
    await page.screenshot({ path: info.outputPath('lines.png') })
    await page.getByRole('button', { name: 'Model and controls for Nova' }).click()
    const model = page.getByRole('dialog', { name: 'Model', exact: true })
    const ask = model.getByLabel('When the gateway asks before a command runs')
    await expect(ask).toHaveValue('on-miss')
    await expect(model).toContainText('Ask when a command is not on the allowlist')
    await ask.selectOption('always')
    await expect(model).toContainText('Ask before every command')
    expect(file).toEqual({ version: 1, defaults: { ask: 'always', security: 'allowlist' } })
    await page.screenshot({ path: info.outputPath('panel.png') })
  } finally {
    studio.close()
  }
})

test('Sessions names the chat a side chat branched from, and cards offer labels in use', async ({
  hq,
}, info) => {
  test.skip(process.platform !== 'darwin')
  const studio = await gateway(false)
  try {
    const now = Date.now()
    const cards: Record<string, unknown>[] = [
      { id: 'c1', title: 'Check inks', status: 'todo', labels: ['proof'] },
    ]
    Object.assign(studio.methods, {
      'sessions.list': () => ({
        sessions: [
          { agentId: 'main', key: 'agent:main:main', sessionId: 'one', updatedAt: now },
          {
            agentId: 'main',
            key: 'agent:main:inks',
            label: 'Ink notes',
            updatedAt: now,
            parentSessionKey: 'agent:main:main',
          },
          {
            agentId: 'main',
            key: 'agent:main:tone',
            label: 'Tone test',
            updatedAt: now,
            forkedFrom: 'agent:main:inks',
          },
        ],
      }),
      'workboard.cards.list': () => ({
        cards,
        boards: [{ id: 'default', name: 'Print tasks', kind: 'cards' }],
      }),
      'workboard.cards.create': (card: Record<string, unknown>) => {
        cards.push({ id: 'c2', ...card })
        return { ok: true }
      },
    })
    const page = await openStudio(hq, studio, true)
    const { click, item, open } = toolbox(page)
    await click('Sessions')
    const list = page.getByRole('main', { name: 'Sessions' })
    await expect(list.locator('.session-conversation', { hasText: /^Ink notes/ })).toContainText(
      '↳ Main chat',
    )
    await expect(list.locator('.session-conversation', { hasText: 'Tone test' })).toContainText('↳ Ink notes')
    await page.screenshot({ path: info.outputPath('sessions.png') })
    await open('Manage Workboard')
    await item('Print tasks').click()
    await click('New card')
    await click('New card')
    await click('Create card')
    await page.getByLabel('Title', { exact: true }).fill('Order ink')
    await click('Add label proof')
    await expect(page.getByLabel('Labels', { exact: true })).toHaveValue('proof')
    await expect(page.getByRole('button', { name: 'Add label proof' })).toHaveCount(0)
    await page.screenshot({ path: info.outputPath('labels.png') })
  } finally {
    studio.close()
  }
})
