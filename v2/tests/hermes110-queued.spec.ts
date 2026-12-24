import { expect, jasper, test, type Fixture } from './support/fixture'

const intercept = (server: Fixture, replace: (method: string, params: Record<string, unknown>) => unknown) => {
  const original = server.answer.bind(server)
  server.answer = (profile, method, params) => {
    const result = replace(method, params)
    if (result instanceof Error) throw result
    return result ?? original(profile, method, params)
  }
}

test('Don’t send takes a message back before Hermes has it, and returns the text', async ({ hq: { page, server } }) => {
  await jasper(page)
  intercept(server, (method, params) => {
    if (method === 'prompt.submit') return new Promise(() => {})
    if (method === 'prompt.cancel' && params.input_id)
      return { admission_id: '', ref: { session_id: 'jasper-main' }, status: 'terminal', outcome: 'cancelled', execution_generation: null }
  })
  const box = page.locator('#composer')
  await box.fill('Compare two fictional samples')
  await box.press('Enter')
  await page.getByRole('button', { name: 'Don’t send' }).click()
  await expect(box).toHaveValue('Compare two fictional samples')
  await expect(page.locator('.delivery')).toHaveCount(0)
})

test('an older gateway hides Don’t send and keeps the message', async ({ hq: { page, server } }) => {
  await jasper(page)
  intercept(server, (method) => {
    if (method === 'prompt.submit') return new Promise(() => {})
    if (method === 'prompt.cancel') return Object.assign(Error('invalid_params'), { code: 4000 })
  })
  await page.locator('#composer').fill('Compare two fictional samples')
  await page.locator('#composer').press('Enter')
  await page.getByRole('button', { name: 'Don’t send' }).click()
  await expect(page.getByRole('button', { name: 'Don’t send' })).toHaveCount(0)
  await expect(page.locator('.delivery')).toContainText('Sending…')
})

test('a correction with a lost answer says what it reached and is not sent again', async ({ hq: { page, server } }) => {
  await jasper(page)
  const box = page.locator('#composer')
  await box.fill('hold samples')
  await box.press('Enter')
  await expect(page.getByRole('button', { name: /^Stop/ })).toBeVisible()
  await box.fill('Use the blue sample')
  await box.press('Enter')
  intercept(server, (method, params) => {
    if (method === 'prompt.steer_queued') return Error('Connection lost while sending.')
    if (method === 'prompt.receipt') return { admission_id: params.admission_id, ref: { session_id: 'jasper-main' },
      status: 'terminal', outcome: 'interrupted', steer_evidence: 'needs_confirmation' }
  })
  await page.getByRole('button', { name: 'Send now' }).click()
  await expect(page.getByText('The Bot may not have seen this. Check its reply.')).toBeVisible()
  expect(server.calls.filter((c) => c.method === 'prompt.steer_queued')).toHaveLength(1)
})
