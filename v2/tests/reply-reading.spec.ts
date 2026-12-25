import { expect, jasper, test } from './support/fixture'

const go = [
  'package main',
  '',
  'func main() {',
  ...Array.from({ length: 18 }, (_, i) => `\tprintln("line ${i}")`),
  '\tprintln("needle")',
  '}',
].join('\n')

test('long words and code fold, and find opens the fold it looks under', async ({ hq: { page, server } }) => {
  const pasted = Array.from({ length: 30 }, (_, i) => 'Pasted line ' + i).join('\n') + '\nhaystack end'
  server.threads
    .get('jasper-main')!
    .push(
      { row_id: 301, role: 'user', text: pasted },
      {
        row_id: 302,
        role: 'assistant',
        text: 'Here it is.\n\n```go\n' + go + '\n```\n\n> [!TIP]\n> Run it **twice**.\n\n> Plain quote',
      },
    )
  await page.getByTitle('Jasper', { exact: true }).click()
  const chat = page.locator('.chat')
  const words = chat.locator('.message.user').last()
  const box = words.locator('.user-content')
  await expect(box).toHaveClass(/folded/)
  const folded = (await box.boundingBox())!.height
  await words.getByRole('button', { name: 'Show more' }).click()
  await expect(box).not.toHaveClass(/folded/)
  expect((await box.boundingBox())!.height).toBeGreaterThan(folded * 2)
  await words.getByRole('button', { name: 'Show less' }).click()
  await expect(box).toHaveClass(/folded/)

  const code = chat.locator('.code-block').last()
  await expect(code.locator('.hljs-keyword').first()).toHaveText('package')
  await expect(code.getByRole('button', { name: /^Show \d+ more lines$/ })).toHaveAttribute(
    'aria-expanded',
    'false',
  )
  await code.locator('.code-toggle').click()
  await expect(code.getByRole('button', { name: 'Show less code' })).toHaveAttribute('aria-expanded', 'true')
  await code.locator('.code-toggle').click()

  const alert = chat.locator('.markdown-alert')
  await expect(alert).toHaveCount(1)
  await expect(alert.locator('.alert-title')).toHaveText('Tip')
  await expect(alert).not.toContainText('[!TIP]')
  await expect(chat.locator('blockquote:not(.markdown-alert)').last()).toHaveText('Plain quote')
  await page.screenshot({ path: 'test-results/reply-reading.png' })

  await page.getByRole('button', { name: 'Chat actions' }).click()
  await page.getByRole('menuitem', { name: 'Find in chat' }).click()
  const find = page.getByRole('textbox', { name: 'Find in chat' })
  await find.fill('needle')
  await expect(code.locator('pre')).not.toHaveClass(/(^| )folded/)
  await find.fill('haystack end')
  await expect(box).not.toHaveClass(/folded/)
})

test('the newest reply offers Read aloud and Regenerate and says how long it took', async ({
  hq: { page, server, resize },
}) => {
  await resize(1700, 900)
  await jasper(page)
  const chat = page.locator('.chat')
  const emit = (type: string, p: Record<string, unknown> = {}) =>
    server.send('jasper', 'jasper-main', type, p, 'timed')
  emit('message.start')
  await expect(chat.locator('.working-indicator')).toBeVisible()
  await page.waitForTimeout(1600)
  const persisted = { user_row_id: 401, final_assistant_row_id: 402 }
  server.threads
    .get('jasper-main')!
    .push(
      { row_id: 401, role: 'user', text: 'Timed?' },
      { row_id: 402, role: 'assistant', text: 'All timed.' },
    )
  emit('message.complete', { text: 'All timed.', persisted_turn: persisted })
  const reply = chat.locator('.message.assistant').last()
  await expect(reply).toContainText('All timed.')
  await reply.hover()
  await expect(reply.getByRole('button', { name: 'Read aloud' })).toBeVisible()
  await expect(reply.locator('.turn-time')).toHaveText(/\d+s$/)
  await expect(chat.getByRole('button', { name: 'Read aloud' })).toHaveCount(1)
  await page.screenshot({ path: 'test-results/reply-actions.png' })
  await page.reload()
  await page.getByTitle('Jasper', { exact: true }).click()
  await reply.hover()
  await expect(reply.locator('.turn-time')).toHaveText(/\d+s$/)
  await reply.getByRole('button', { name: 'Regenerate reply' }).click()
  await expect(page.getByRole('dialog', { name: 'Regenerate reply' })).toBeVisible()
  await page.keyboard.press('Escape')
  // A narrow chat keeps only the menu, which has the same two commands.
  await resize(900, 800)
  await reply.hover()
  await expect(reply.getByRole('button', { name: 'Message actions' })).toBeVisible()
  await expect(reply.getByRole('button', { name: 'Read aloud' })).toBeHidden()
})

test('a failed command shows its exit code and error output apart', async ({ hq: { page, server } }) => {
  server.threads
    .get('jasper-main')!
    .push(
      { row_id: 501, role: 'user', text: 'Build it' },
      {
        row_id: 502,
        role: 'tool',
        tool_call_id: 'b',
        name: 'terminal',
        args: { command: 'make' },
        text: JSON.stringify({ output: 'compiling', stderr: 'missing rule', exit_code: 2 }),
      },
      { row_id: 503, role: 'assistant', text: 'It failed.' },
    )
  await page.getByTitle('Jasper', { exact: true }).click()
  const group = page.locator('.chat .tool-group').last()
  await group.locator(':scope > summary').click()
  const step = group.locator('details').first()
  await expect(step.locator('summary')).toContainText('Exit 2')
  await step.locator('summary').click()
  await expect(step.getByRole('region', { name: 'Output', exact: true })).toHaveText('compiling')
  await expect(step.getByRole('region', { name: 'Error output' })).toHaveText('missing rule')
  await expect(step.locator('.exit-code')).toContainText('2')
})
