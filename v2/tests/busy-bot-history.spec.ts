import { test, expect } from './support/fixture'
import { linkedHistory } from './support/linked-history'

for (const source of ['ordinary', 'linked'] as const) {
  test(source + ' settled bot exchanges stay folded while working and keep a manual disclosure through updates', async ({ hq }) => {
    const raw = [
      { role: 'user', text: "Message from agent 'Ivy': First teammate finding", display_kind: 'internal_notification', admission_id: 'one' },
      { role: 'assistant', text: 'Thanks, Ivy. Check the first sample.', admission_id: 'one' },
      { role: 'user', text: 'Keep my own note visible.' },
      { role: 'user', text: "Message from agent 'Ivy': Second teammate finding", display_kind: 'internal_notification', admission_id: 'two' },
      { role: 'assistant', text: 'Thanks, Ivy. Check the second sample.', admission_id: 'two' },
      { role: 'user', text: 'Prepare my report.', admission_id: 'current' },
      { role: 'assistant', text: 'Your report is being prepared.', admission_id: 'current' },
    ].map((row, i) => ({ ...row, content: row.text, row_id: i + 1, timestamp: Date.now() / 1000 }))
    const linked = source === 'linked' ? await linkedHistory(hq, raw, 'current') : undefined
    if (!linked) {
      hq.server.threads.set('jasper-main', raw)
      hq.server.active.set('jasper-main', 'current')
      await hq.page.locator('.bot-button[data-profile="jasper"]').click()
    }
    const chat = linked?.chat ?? hq.page.locator('.chat')
    const studio = linked?.studio ?? hq.server
    try {
      await expect(chat).toContainText('Keep my own note visible.')
      await expect(chat).toContainText('Your report is being prepared.')
      const groups = chat.locator('.activity-group')
      await expect(groups).toHaveCount(2)
      await expect(groups.first().locator('summary')).toContainText('With Ivy')
      await expect(groups.first()).not.toHaveAttribute('open', '')
      await groups.first().locator('summary').click()
      await groups.first().evaluate(el => { (window as any).__openedActivity = el })
      studio.send('jasper', 'jasper-main', 'message.start', {}, 'current')
      studio.send('jasper', 'jasper-main', 'message.interim', { text: 'Checking your report.' }, 'current')
      await expect(chat).toContainText('Checking your report.')
      await expect(groups).toHaveCount(2)
      await expect(groups.first()).toHaveAttribute('open', '')
      expect(await groups.first().evaluate(el => el === (window as any).__openedActivity)).toBe(true)
      studio.send('jasper', 'jasper-main', 'message.complete', { text: 'Your report is ready.', status: 'completed' }, 'current')
      studio.active.delete('jasper-main')
      await expect(chat).toContainText('Your report is ready.')
      await expect(groups.first()).toHaveAttribute('open', '')
      if (linked) {
        await hq.page.keyboard.press('Escape')
        await hq.page.reload()
        await hq.page.getByTitle('Jasper · @jasper · Studio', { exact: true }).click()
      } else {
        await hq.page.locator('.bot-button[data-profile="atlas"]').click()
        await hq.page.locator('.bot-button[data-profile="jasper"]').click()
      }
      await expect(groups).toHaveCount(2)
      await expect(groups.first()).not.toHaveAttribute('open', '')
    } finally { linked?.close() }
  })
}
