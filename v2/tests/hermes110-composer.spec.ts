import { expect, jasper, test } from './support/fixture'

test.use({ withAgent: true })

test('a suggested message fills the draft on Tab and never sends', async ({ hq: { page, server } }) => {
  await jasper(page)
  const box = page.locator('#composer')
  const suggest = (turn_id: string) => {
    server.send('jasper', 'jasper-main', 'message.start', { turn_id })
    server.send('jasper', 'jasper-main', 'message.complete', { text: 'Three samples fit.', status: 'completed' })
    server.send('jasper', 'jasper-main', 'prompt.suggestion', { text: 'Order the first sample', turn_id })
  }
  suggest('turn-1')
  await expect(box).toHaveAttribute('placeholder', 'Order the first sample')
  await box.press('Escape')
  await expect(box).not.toHaveAttribute('placeholder', 'Order the first sample')
  suggest('turn-2')
  await box.press('Tab')
  await expect(box).toHaveValue('Order the first sample')
  expect(server.calls.some((c) => c.method === 'prompt.submit')).toBe(false)
})
