import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from './support/fixture'
import { gateway, openStudio } from './support/open-claw'

test.use({ withAgent: true })
const picture =
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC'
type Seen = typeof globalThis & { opened: string[] }

test('a linked chat reads, opens, finds, exports, quotes and answers like a chat on this gateway', async ({
  hq,
}, info) => {
  const { page, app, dir, server } = hq
  const studio = await gateway(false)
  try {
    await app.evaluate(({ shell }) => {
      const seen = globalThis as Seen
      seen.opened = []
      shell.openExternal = async (url) => void seen.opened.push(url)
    })
    const home = join(dir, '.hermes/profiles/jasper')
    const at = (name: string) => join(home, name)
    await writeFile(at('proofs.md'), '# Proof sheet\n\n|Ink|Sheets|\n|---|---|\n|Blue|12|')
    await writeFile(at('oak.png'), Buffer.from(picture, 'base64'))
    const remote = await openStudio(hq, studio)
    const now = Date.now() / 1000
    const rows = server.threads.get('jasper-main')!
    rows.push(
      ...Array.from({ length: 6 }, (_, i) => ({
        role: i % 2 ? 'assistant' : 'user',
        text: 'Older note ' + i,
        row_id: 700 + i,
        timestamp: now + i,
      })),
      {
        role: 'tool',
        name: 'terminal',
        args: { command: 'ls proofs' },
        tool_call_id: 'step-1',
        row_id: 801,
        timestamp: now + 10,
        text: 'proof-one\n'.repeat(4000),
      },
      {
        role: 'assistant',
        row_id: 802,
        timestamp: now + 11,
        reasoning: 'Compare both inks before answering.',
        text: [
          'Blue is **ready**. [Ink guide](https://example.com/inks) · [Sheet](' +
            at('proofs.md') +
            ') · [Brain](#gbrain/notes) · ![Remote](https://example.com/a.png)',
          '|Ink|Count|\n|---|---|\n|Blue|3|\n|Gold|5|',
          '```mermaid\nflowchart LR\n  A[Proof] --> B[Print]\n```',
          'MEDIA: ' + at('proofs.md'),
          'MEDIA: ' + at('oak.png'),
        ].join('\n\n'),
      },
      {
        role: 'tool',
        name: 'ask_to_act',
        args: { question: 'Which ink first?', choices: ['Blue', 'Gold'] },
        tool_call_id: 'ask-1',
        row_id: 803,
        timestamp: now + 12,
        text: '{"ok":true}',
      },
    )
    const win = await app.browserWindow(remote)
    await win.evaluate((w) => w.setSize(1200, 860))
    await win.dispose()
    await remote.evaluate(() => {
      const prefs = JSON.parse(localStorage.getItem('hq.settings') || '{}')
      localStorage.setItem(
        'hq.settings',
        JSON.stringify({ ...prefs, readableThoughts: true, keepSteps: true }),
      )
    })
    await remote.reload()
    await remote.locator('#composer').fill('Only for Nova')
    await remote.getByRole('button', { name: 'Create chat or section', exact: true }).click()
    await remote.getByRole('menuitem', { name: 'Add Bots from gateways' }).click()
    const picker = remote.getByRole('dialog', { name: 'Add Bots from gateways' })
    await picker.getByRole('searchbox').fill('Jasper')
    await picker.getByRole('switch', { name: /Jasper.*Local Hermes/ }).click()
    await remote.getByRole('button', { name: 'Done', exact: true }).click()
    await remote
      .getByRole('region', { name: 'Linked Bots' })
      .getByRole('button', { name: /Jasper/ })
      .click()
    const chat = remote.getByRole('dialog', { name: 'Jasper · Main chat' })
    const log = chat.getByRole('log')
    const input = chat.getByRole('textbox', { name: 'Message Jasper' })
    const bubble = log.locator('.message.assistant').filter({ hasText: 'Blue is ready' })
    await expect(bubble).toBeVisible()
    await expect(log.locator('.photo-tile img')).toBeVisible()
    await expect(bubble.locator('.chat-diagram .diagram-picture')).toBeVisible()
    await remote.screenshot({ path: info.outputPath('linked-reading.png') })

    // Links: the web opens, a named file opens here, and nothing else is live.
    await bubble.getByRole('link', { name: 'Ink guide' }).click()
    await expect
      .poll(() => app.evaluate(() => (globalThis as Seen).opened))
      .toContain('https://example.com/inks')
    await expect(bubble.getByRole('link')).toHaveCount(1)
    await expect(bubble.getByRole('button', { name: /Brain|Remote/ })).toHaveCount(0)
    await bubble.getByRole('button', { name: 'Sheet', exact: true }).click()
    const viewer = remote.getByRole('dialog', { name: 'proofs.md' })
    await expect(viewer.getByRole('heading', { name: 'Proof sheet' })).toBeVisible()
    await expect(viewer.locator('td').first()).toHaveText('Blue')
    await expect(viewer.getByRole('button', { name: 'Save a copy' })).toBeEnabled()
    await remote.screenshot({ path: info.outputPath('linked-file.png') })
    await remote.keyboard.press('Escape')
    await expect(viewer).toHaveCount(0)
    await expect(chat).toBeVisible()
    await log.locator('.photo-tile').click()
    await expect(remote.getByRole('dialog', { name: 'oak.png' }).locator('img').first()).toBeVisible()
    await remote.keyboard.press('Escape')

    // Tables, thinking and the full result of a step.
    await bubble.getByRole('button', { name: 'Expand table' }).click()
    await expect(remote.locator('.chat-table')).toContainText('2 rows')
    await remote.keyboard.press('Escape')
    await bubble.locator('.thought-detail summary').click()
    await expect(bubble.locator('.thought-detail')).toContainText('Compare both inks')
    const steps = log.locator('.tool-group').last()
    await steps.locator('summary').first().click()
    await steps.locator('details summary').first().click()
    await expect(steps.getByRole('region', { name: 'Output' })).toContainText('proof-one')
    await steps.getByRole('button', { name: 'Next' }).click()
    await expect(steps.locator('.output-pager')).toContainText('Page 2')

    // Find stays in this dialog.
    await chat.getByRole('button', { name: 'Chat actions' }).click()
    await remote.getByRole('menuitem', { name: 'Find in chat' }).click()
    const find = chat.getByRole('textbox', { name: 'Find in chat' })
    await expect(find).toBeFocused()
    await find.fill('Older note 3')
    await expect(chat.locator('.find-bar small')).toContainText('1')
    await find.press('Escape')
    await expect(find).toHaveCount(0)
    await expect(chat).toBeVisible()

    // Reply keeps the draft as it is. The quote waits above it and goes out in front of the words.
    await bubble.locator('.bubble').click({ button: 'right', position: { x: 12, y: 6 } })
    const menu = remote.getByRole('menu')
    await expect(menu.getByRole('menuitem', { name: 'Read aloud' })).toBeVisible()
    for (const name of [/Branch/, /Regenerate/, /Pin/, /Unread/, /Archive/, /Library/, /Forward/])
      await expect(menu.getByRole('menuitem', { name })).toHaveCount(0)
    await remote.screenshot({ path: info.outputPath('linked-menu.png') })
    await menu.getByRole('menuitem', { name: 'Reply', exact: true }).click()
    const quote = chat.locator('.quote-preview')
    await expect(quote).toContainText(/^Replying to Jasper Blue is ready/)
    await expect(input).toHaveValue('')
    await expect(input).toBeFocused()
    await input.press('Escape')
    await expect(quote).toHaveCount(0)
    await expect(chat).toBeVisible()
    await input.fill('Keep this linked draft')

    // The reader's own words can be kept, as in any chat.
    const mine = log.locator('.message.user .bubble').last()
    await mine.click({ button: 'right', position: { x: 12, y: 6 } })
    await menu.getByRole('menuitem', { name: 'Save as Prompt' }).click()
    await mine.click({ button: 'right', position: { x: 12, y: 6 } })
    await expect(menu.getByRole('menuitem', { name: 'Saved to Prompts' })).toBeDisabled()
    await remote.keyboard.press('Escape')

    // Export holds the whole chat.
    const saved = join(dir, 'export.md')
    await app.evaluate(({ dialog }, path) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: path })
    }, saved)
    await chat.getByRole('button', { name: 'Chat actions' }).click()
    await remote.getByRole('menuitem', { name: 'Export conversation…' }).click()
    await remote
      .getByRole('dialog', { name: 'Share' })
      .getByRole('button', { name: /Export conversation/ })
      .click()
    await expect.poll(() => readFile(saved, 'utf8').catch(() => '')).toMatch(/Older note 0[\s\S]*Blue is/)
    await remote.keyboard.press('Escape')

    // An answer goes to the Bot by itself, and the draft stays.
    const card = log.locator('.result-card').filter({ hasText: 'Which ink first?' })
    await card.getByRole('button', { name: 'Gold', exact: true }).click()
    await card.getByRole('button', { name: 'Confirm choice' }).click()
    await expect(card.locator('.result-receipt')).toBeVisible()
    const sent = server.calls.filter((call) => call.method === 'prompt.submit')
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ profile: 'jasper', params: { session_id: 'jasper-main' } })
    expect(String((sent[0].params as { text: string }).text)).toMatch(/^\[Hermes HQ ask .*: 2\]/)
    await expect(input).toHaveValue('Keep this linked draft')
    await remote.screenshot({ path: info.outputPath('linked-answer.png') })
    await remote.keyboard.press('Escape')
    await expect(remote.locator('#composer')).toHaveValue('Only for Nova')
    await expect(page.locator('#composer')).toHaveValue('')
    expect(studio.calls.some((call) => call.method === 'chat.send')).toBe(false)
  } finally {
    studio.close()
  }
})
