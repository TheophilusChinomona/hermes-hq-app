import { expect, jasper, test } from './support/fixture'

const sid = 'jasper-main'
test('a connected app call without an answer asks to be checked, not retried', async ({ hq: { page, server } }, info) => {
  await jasper(page)
  const run = { tool_id: 'call', name: 'connectors__notes__CREATE_PAGE', args: { title: 'Plan' } }
  server.send('jasper', sid, 'message.start', {})
  server.send('jasper', sid, 'tool.start', run)
  server.send('jasper', sid, 'tool.complete', { ...run, result: JSON.stringify({ error: { code: 'OUTCOME_UNKNOWN', message: 'No answer came back.' } }) })
  server.send('jasper', sid, 'message.complete', { text: 'I am not sure the page was made.' })
  const group = page.locator('.tool-group').last()
  await group.locator('summary').first().click()
  await expect(group.getByLabel('Outcome unknown').first()).toBeVisible()
  await expect(group).not.toContainText('Failed')
  const step = group.locator('details').last()
  await step.locator('summary').click()
  await expect(step).toContainText('It may have gone through. Check the app before trying again.')
  await page.screenshot({ path: info.outputPath('outcome.png'), scale: 'css' })
})
