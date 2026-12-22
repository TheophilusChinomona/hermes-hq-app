import type { Page } from 'playwright'
import { test, expect, accountAction, jasper, type Fixture } from './support/fixture'

const models = (page: Page) => page.getByRole('dialog', { name: 'Model', exact: true })
async function open(page: Page) {
  await page.getByRole('button', { name: 'Composer actions' }).click()
  await page.getByRole('menuitem', { name: 'Model' }).click()
  await expect(models(page).getByRole('button', { name: 'studio', exact: true })).toBeVisible()
}

function sampleCatalog(server: Fixture) {
  const answer = server.answer.bind(server)
  server.answer = (profile, method, params) => {
    if (method !== 'model.options') return answer(profile, method, params)
    return {
      provider: 'fixture',
      model: 'studio',
      providers: [
        {
          slug: 'fixture',
          name: 'Local',
          models: ['studio', 'draft', 'review'],
          unavailable_models: ['draft'],
        },
        {
          slug: 'north',
          name: 'North',
          models: ['north-v2', 'north-paper'],
          capabilities: {
            'north-paper': { reasoning: false },
            'north-v2': {
              reasoning: true,
              reasoning_efforts: ['low', 'medium', 'high'],
              can_disable_reasoning: false,
            },
          },
        },
      ],
    }
  }
}

test('the model picker opens on a legacy gateway without losing the draft', async ({ hq: { page, server } }) => {
  sampleCatalog(server)
  const catalog = server.answer.bind(server)
  server.answer = (profile, method, params) => {
    if (method === 'model.options' && Object.hasOwn(params, 'picker_usage'))
      throw Object.assign(new Error('invalid_params'), { code: 4001 })
    return catalog(profile, method, params)
  }
  await jasper(page)
  await page.locator('#composer').fill('Keep my draft')
  await open(page)
  await expect(models(page).getByRole('button', { name: 'review', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('#composer')).toHaveValue('Keep my draft')
  const reads = server.calls.filter(c => c.profile === 'jasper' && c.method === 'model.options')
  expect(reads.filter(c => Object.hasOwn(c.params, 'picker_usage'))).toHaveLength(1)
  expect(reads.some(c => !Object.hasOwn(c.params, 'picker_usage'))).toBe(true)
})

test('chat model and effort stage together and apply only to the saved conversation', async ({
  hq: { page, server, resize },
}) => {
  await resize(1440, 900)
  sampleCatalog(server)
  await jasper(page)
  await page.locator('#composer').fill('Keep my draft')
  await open(page)
  const dialog = models(page)
  const search = dialog.getByRole('searchbox', { name: 'Search models' })
  const review = dialog.getByRole('button', { name: 'review', exact: true })
  await expect(search).toBeFocused()
  await expect(dialog.getByRole('button', { name: 'draft', exact: true })).toBeDisabled()
  await expect(dialog.getByRole('radio', { name: 'Profile default' })).toBeChecked()
  await page.mouse.move(10, 80)
  await dialog.screenshot({ path: 'test-results/model-controls-dark.png', scale: 'css' })
  await search.fill('local review')
  await search.press('ArrowDown')
  await expect(review).toBeFocused()
  await review.press('Enter')
  await expect(review).toHaveAttribute('aria-pressed', 'true')
  await dialog.getByRole('radio', { name: 'Medium' }).click()
  await page.keyboard.press('ArrowRight')
  await expect(dialog.getByRole('radio', { name: 'High', exact: true })).toBeChecked()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('.chat-model')).toHaveText('Studio')
  expect(server.calls.filter((c) => c.method === 'session.mutate')).toEqual([])
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await resize(520, 500)
  await open(page)
  await dialog.getByRole('combobox', { name: 'Provider' }).selectOption('north')
  await dialog.getByRole('button', { name: /north-paper$/ }).click()
  await expect(dialog.getByText('This model has no adjustable effort.')).toBeVisible()
  await dialog.getByRole('button', { name: /north-v2$/ }).click()
  await expect(dialog.getByRole('radio')).toHaveCount(4)
  await dialog.getByRole('radio', { name: 'High', exact: true }).click()
  const submit = dialog.getByRole('button', { name: 'Apply changes' })
  await expect(submit).toBeInViewport({ ratio: 1 })
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  await dialog.screenshot({ path: 'test-results/model-controls-small.png', scale: 'css' })
  await submit.click()
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('.chat-model')).toHaveText('North V2')
  await expect(page.locator('#composer')).toHaveValue('Keep my draft')
  const writes = server.calls.filter((c) => c.method === 'session.mutate')
  expect(writes).toHaveLength(1)
  expect(writes[0]).toMatchObject({
    profile: 'jasper',
    params: { session_id: 'jasper-main', operation: 'reasoning', payload: { effort: 'high' } },
  })
  expect(server.calls.some((c) => c.method === 'profiles.configure' && c.params.model)).toBe(false)
})

test('Bot defaults preserve a specific chat model and require provider confirmation', async ({
  hq: { page, server, resize },
}) => {
  await resize(1440, 900)
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  const answer = server.answer.bind(server)
  server.answer = (profile, method, params) => {
    if (method === 'profiles.configure' && params.model === 'draft' && !params.confirm_expensive_model)
      return { ok: false, confirm_required: true, confirm_message: 'This model costs more.' }
    return answer(profile, method, params)
  }
  await jasper(page)
  await open(page)
  await models(page).getByRole('button', { name: 'review', exact: true }).click()
  await models(page).getByRole('button', { name: 'Use model' }).click()
  await accountAction(page, 'Advanced Bot settings')
  const agent = page.getByRole('dialog', { name: 'Settings', exact: true })
  await agent.getByRole('button', { name: 'Models & providers', exact: true }).click()
  await expect(agent.getByRole('button', { name: /Current chat Review/ })).toBeVisible()
  await page.mouse.move(10, 80)
  await expect(agent.locator('summary').filter({ hasText: 'Local' })).toBeVisible()
  await agent.screenshot({ path: 'test-results/model-controls-providers.png', scale: 'css' })
  await agent.getByRole('button', { name: /Default for Jasper/ }).click()
  const dialog = page.getByRole('dialog', { name: 'Bot model' })
  await expect(dialog.getByText('Jasper · Hermes profile')).toBeVisible()
  await expect(dialog.getByRole('radio')).toHaveCount(0)
  await dialog.getByRole('button', { name: 'draft', exact: true }).click()
  await page.mouse.move(10, 80)
  await dialog.screenshot({ path: 'test-results/model-controls-default.png', scale: 'css' })
  await dialog.getByRole('button', { name: 'Save model' }).click()
  await expect(dialog.getByRole('alert')).toContainText('This model costs more.')
  await dialog.getByRole('button', { name: 'Confirm' }).click()
  await expect(dialog).toHaveCount(0)
  const writes = server.calls.filter((c) => c.method === 'profiles.configure' && c.params.model)
  expect(writes.map((c) => c.params.confirm_expensive_model)).toEqual([false, true])
  expect(writes.every((c) => c.params.name === 'jasper')).toBe(true)
  expect(server.calls.findLast((c) => c.method === 'model.options')?.params.session_id).toBeUndefined()
  await expect(page.locator('.chat-model')).toHaveText('Review')
})

test('a failed effort update leaves the draft model unapplied and allows retry', async ({
  hq: { page, server },
}) => {
  const answer = server.answer.bind(server)
  let rejectChange = true
  server.answer = (profile, method, params) => {
    if (method === 'session.mutate' && params.operation === 'reasoning' && rejectChange)
      throw Error('The conversation changed.')
    return answer(profile, method, params)
  }
  await jasper(page)
  await open(page)
  const dialog = models(page)
  const choice = dialog.getByRole('button', { name: 'review', exact: true })
  await choice.click()
  await dialog.getByRole('radio', { name: 'Medium' }).click()
  const apply = dialog.getByRole('button', { name: 'Apply changes' })
  await apply.click()
  await expect(dialog.getByRole('alert')).toContainText('The conversation changed.')
  await expect(choice).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.chat-model')).toHaveText('Studio')
  rejectChange = false
  await apply.click()
  await expect(page.locator('.chat-model')).toHaveText('Review')
})

test('quick thinking keeps the draft and shows the current chat’s context and tightest allowance', async ({
  hq: { page, server, resize },
}) => {
  const answer = server.answer.bind(server)
  server.answer = (profile, method, params) => {
    if (method === 'session.stats') return { context_tokens: 24000, context_length: 128000 }
    if (method === 'model.options') {
      if (params.picker_usage) return { providers: [] }
      return {
        provider: 'fixture',
        model: 'studio',
        providers: [
          {
            slug: 'fixture',
            name: 'Local',
            models: ['studio'],
            capabilities: { studio: { reasoning: true, reasoning_efforts: ['low', 'medium', 'high'] } },
            usage: {
              windows: [
                { label: 'Weekly', used_percent: 28 },
                { label: 'Daily', used_percent: 10 },
              ],
            },
          },
        ],
      }
    }
    return answer(profile, method, params)
  }
  await jasper(page)
  await resize(520, 500)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const field = page.locator('#composer')
  await field.fill('Check the timeline')
  await field.hover()
  await page.mouse.wheel(0, 80)
  const quick = page.locator('.quick-thinking')
  await expect(quick.getByText('19% used')).toBeVisible()
  await expect(quick.getByText('72% left')).toBeVisible()
  await expect(quick.getByText('Weekly')).toBeVisible()
  await quick.getByRole('radio', { name: 'Medium' }).click()
  await page.keyboard.press('ArrowRight')
  await expect(quick.getByRole('radio', { name: 'High' })).toBeChecked()
  await quick.screenshot({ path: 'test-results/quick-thinking.png' })
  await page.keyboard.press('Escape')
  await expect(field).toHaveValue('Check the timeline')
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'no-preference' })
  await resize(1440, 900)
  await page.getByRole('button', { name: 'Composer actions' }).click()
  await page.getByRole('menuitem', { name: 'Quick thinking' }).click()
  await expect(quick.getByRole('radio', { name: 'Profile default' })).toBeChecked()
  await expect(quick.getByText('72% left')).toBeVisible()
  await quick.screenshot({ path: 'test-results/quick-thinking-light.png' })
  await quick.locator('.quick-model').click()
  await expect(models(page).getByRole('searchbox')).toBeVisible()
  await page.keyboard.press('Escape')
  await field.focus()
  await field.hover()
  await page.mouse.wheel(0, 80)
  await quick.getByRole('radio', { name: 'Low' }).click()
  await quick.getByRole('button', { name: 'Apply changes' }).click()
  await expect(quick).toHaveCount(0)
  await expect(field).toHaveValue('Check the timeline')
  expect(server.calls.filter((c) => c.method === 'session.mutate')).toMatchObject([
    {
      profile: 'jasper',
      params: { session_id: 'jasper-main', operation: 'reasoning', payload: { effort: 'low' } },
    },
  ])
})

test('model collections keep search and provider scope without switching the chat', async ({
  hq: { page, server, resize },
}) => {
  sampleCatalog(server)
  await jasper(page)
  await resize(520, 500)
  await open(page)
  const dialog = models(page)
  const search = dialog.getByRole('searchbox')
  const filters = dialog.getByRole('group', { name: 'Model collection' })
  await dialog.getByRole('button', { name: 'Star Review · Local' }).click()
  await filters.getByRole('button', { name: 'Favorites' }).click()
  await expect(dialog.locator('.model-choice')).toHaveCount(1)
  await filters.getByRole('button', { name: 'Recent' }).click()
  await expect(dialog.locator('.model-choice')).toHaveCount(0)
  await filters.getByRole('button', { name: 'Favorites' }).click()
  await dialog.getByRole('combobox', { name: 'Provider' }).selectOption('north')
  await expect(dialog.getByText('No matching models')).toBeVisible()
  await dialog.getByRole('button', { name: 'Show all models' }).click()
  await search.fill('north paper')
  await expect(dialog.locator('.model-choice')).toHaveCount(1)
  await filters.getByRole('button', { name: 'Recent' }).click()
  await expect(search).toHaveValue('north paper')
  await filters.getByRole('button', { name: 'All', exact: true }).click()
  await expect(dialog.getByRole('button', { name: /north-paper$/ })).toBeVisible()
  await search.clear()
  await dialog.screenshot({ path: 'test-results/model-browser.png' })
  await page.keyboard.press('Escape')
  expect(server.calls.filter((c) => c.method === 'session.mutate')).toEqual([])
})

test('quick thinking and model details load on-demand providers without excluding the current session provider', async ({
  hq: { page, server },
}) => {
  const answer = server.answer.bind(server)
  const policy = { on_demand: true, display_mode: 'persistent', precision: 1, summary_label: 'Monthly allowance' }
  server.answer = (profile, method, params) => {
    if (method === 'session.resume' && profile === 'jasper') {
      const base = answer(profile, method, params) as Record<string, unknown>
      const info = (base.info ?? {}) as Record<string, unknown>
      return { ...base, info: { ...info, provider: 'google-ai-ultra', model: 'gemini-4-neon' } }
    }
    if (method === 'session.stats') return { context_tokens: 16000, context_length: 128000 }
    if (method === 'model.options') {
      if (params.picker_usage) {
        // Real Hermes excludes the session's provider when session_id is passed with picker_usage: true.
        if (params.session_id) return { providers: [] }
        return {
          providers: [
            {
              slug: 'google-ai-ultra',
              name: 'Google AI Ultra plan',
              models: [],
              usage: { ...policy, windows: [{ label: 'Monthly allowance', used_percent: 25.4 }] },
            },
          ],
        }
      }
      return {
        provider: 'google-ai-ultra',
        model: 'gemini-4-neon',
        providers: [
          {
            slug: 'google-ai-ultra',
            name: 'Google AI Ultra plan',
            authenticated: true,
            models: ['gemini-4-neon'],
            capabilities: { 'gemini-4-neon': { reasoning: true, reasoning_efforts: ['low', 'medium', 'high'] } },
            usage: policy,
          },
        ],
      }
    }
    return answer(profile, method, params)
  }
  await jasper(page)
  await page.getByRole('button', { name: 'Composer actions' }).click()
  await page.getByRole('menuitem', { name: 'Quick thinking' }).click()
  const quick = page.locator('.quick-thinking')
  await expect(quick.getByText('74.6% left')).toBeVisible()
  await expect(quick.getByText('Monthly allowance')).toBeVisible()
  await quick.getByRole('button', { name: 'More', exact: true }).click()
  const dialog = models(page)
  await expect(dialog.getByText('74.6% left')).toBeVisible()
  await page.keyboard.press('Escape')
})
