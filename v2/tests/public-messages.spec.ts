import { test, expect } from './support/fixture'

test('saved, queued and streaming messages show public text only and keep the actual question', async ({
  hq: { page, server },
}) => {
  const history = server.threads.get('jasper-main')!
  const snapshot = '[Your active task list was preserved across context compression]'
  const rows = [
    { role: 'user', text: 'Read this.\n[Hermes HQ Tasks note, not from the person: PRIVATE_TASK]' },
    ...['commentary', 'analysis'].map((phase) => ({
      role: 'assistant',
      display_metadata: { commentary_withheld: true },
      display_commentary: [],
      codex_message_items: [
        {
          role: 'assistant',
          type: 'message',
          phase,
          content: [{ type: 'output_text', text: 'PRIVATE_' + phase }],
        },
      ],
    })),
    { role: 'user', text: snapshot + ' - [x] PRIVATE_LIST' },
    { role: 'user', text: snapshot + '\nWhat does this header mean?' },
    { role: 'assistant', text: 'Use <analysis> in prose. <think>PRIVATE_REASON</think>Done.' },
    { role: 'assistant', text: 'PRIVATE_BODY', display_content: '' },
    { role: 'assistant', text: 'Ready for the next step.' },
  ]
  history.splice(0, history.length, ...rows.map((row, i) => ({ row_id: i + 1, row_kind: 'message', ...row })))
  await page.getByTitle('Jasper', { exact: true }).click()
  const chat = page.locator('.chat .transcript')
  await expect(chat).toContainText('Ready for the next step.')
  await expect(chat.locator('.message.user .user-content')).toHaveText([
    'Read this.',
    snapshot + '\nWhat does this header mean?',
  ])
  await expect(chat).toContainText('Done.')
  await expect(chat).not.toContainText('PRIVATE_')
  const send = (type: string, payload: Record<string, unknown>) =>
    server.send('jasper', 'jasper-main', type, payload, 'sample')
  send('session.info', {
    pending: [
      { admission_id: 'automation', status: 'queued', automation: true, text: 'PRIVATE_AUTOMATION' },
      {
        admission_id: 'notice',
        status: 'queued',
        display_kind: 'internal_notification',
        text: 'PRIVATE_NOTICE',
      },
      {
        admission_id: 'person',
        status: 'queued',
        controls: ['replace'],
        text: 'One more question.\n<memory-context>PRIVATE_MEMORY</memory-context>',
      },
    ],
  })
  const queue = page.locator('.queue')
  await expect(queue).toContainText('One more question.')
  await expect(queue).not.toContainText('PRIVATE_')
  await expect(queue.getByRole('button', { name: 'Cancel queued message' })).toHaveCount(1)
  await queue.getByRole('button', { name: 'Edit queued message' }).click()
  await expect(queue.locator('textarea')).toHaveValue('One more question.')
  await page.keyboard.press('Escape')
  send('session.info', { pending: [] })
  send('message.start', {})
  send('message.delta', { text: 'PRIVATE_DELTA', display_metadata: { model_only: true } })
  send('message.interim', { text: 'PRIVATE_INTERIM', display_metadata: { commentary_withheld: true } })
  send('message.delta', { text: 'Public progress.' })
  await expect(chat).toContainText('Public progress.')
  await expect(chat).not.toContainText('PRIVATE_')
  send('message.complete', { text: 'PRIVATE_FINAL', display_content: 'All set.' })
  await expect(chat).toContainText('All set.')
  await expect(chat).not.toContainText('PRIVATE_')
})
