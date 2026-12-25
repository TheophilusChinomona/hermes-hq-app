import { expect, test, jasper, Fixture } from './support/fixture'
import { base, installStudio } from './support/studio'
import type { ElectronApplication, Page } from '@playwright/test'

type Demo = typeof globalThis & { studioAttempts: number; modelWrites: string[] }
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
async function models(app: ElectronApplication, studio: Fixture) {
  await installStudio(app, studio)
  await app.evaluate(({}, base) => {
    const mock = globalThis as Demo
    mock.studioAttempts = 1
    mock.modelWrites = []
    const next = globalThis.fetch
    const slot = { provider: 'fixture', model: 'studio' }
    const vision = { task: 'vision', label: 'Vision', ...slot }
    let presets = {
      default_preset: 'daily',
      active_preset: 'daily',
      presets: {
        daily: {
          reference_models: [slot, { ...slot, model: 'draft' }],
          aggregator: { ...slot, model: 'review' },
          fanout: 'user_turn',
          enabled: true,
        },
      },
    }
    const config = {
      delegation: { max_spawn_depth: 2, backend: 'default' },
      fallback_model: { ...slot, api_key: 'hidden-fixture-legacy' },
      fallback_providers: [{ provider: 'fixture', model: 'review', custom: 'one' }],
    }
    const routes = {
      configured: 'default',
      backends: [{ name: 'default' }, { name: 'model_map' }, { name: 'profile_routes' }],
      model_map: {
        options: [{ name: 'drafts', description: 'Rough drafts', ...slot, api_key: 'hidden-fixture-route' }],
        default: 'drafts',
      },
      profile_routes: { profiles: [] },
      profiles: ['jasper', 'atlas'],
    }
    const saved = { names: ['Morning'], active: 'Morning' }
    globalThis.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input)
      const path = url.pathname
      if (
        url.origin !== base ||
        !['/api/providers/oauth','/api/credentials/pool','/api/providers/custom-endpoints','/api/model/', '/api/config', '/api/delegation/', '/api/plugins/advanced-delegation/presets'].some(
          (p) => path.startsWith(p),
        )
      )
        return next(input, init)
      if (
        new Headers(init?.headers).get('authorization') !== 'Bearer fixture-access' ||
        url.searchParams.get('profile') !== 'jasper'
      )
        return new Response(null, { status: 403 })
      if(path==='/api/providers/oauth')return Response.json({providers:[{
        id:'garden',name:'Garden Studio',status:{logged_in:false,token_preview:'secret-preview'},flow:'pkce'
      }]})
      if(path==='/api/providers/oauth/garden/start')return Response.json({session_id:'private-ticket',auth_url:'https://garden.example.test/account?state=hidden',user_code:'ABCD-1234'})
      if(path==='/api/providers/oauth/garden/poll/private-ticket')return Response.json({status:'pending'})
      if(path==='/api/providers/oauth/garden/submit')return Response.json({status:JSON.parse(String(init?.body)).code==='orchard'?'approved':'denied'})
      if (init?.method === 'GET') {
        if(path==='/api/credentials/pool')return Response.json({providers:[]})
        if(path==='/api/providers/custom-endpoints')return Response.json({endpoints:[]})
        if (path === '/api/model/auxiliary') return Response.json({ tasks: [vision], main: slot })
        if (path === '/api/model/moa') return Response.json(presets)
        if (path === '/api/config') return Response.json(config)
        if (path === '/api/delegation/routing') return Response.json(routes)
        if (path === '/api/plugins/advanced-delegation/presets') return Response.json(saved)
        return new Response(null, { status: 404 })
      }
      const body = JSON.parse(String(init?.body))
      if (path === '/api/model/set') {
        if (body.task !== 'vision' || body.scope !== 'auxiliary') throw Error('Unexpected helper')
        if (body.model && !body.confirm_expensive_model)
          return Response.json({
            ok: false,
            confirm_required: true,
            confirm_message: 'Confirm the higher cost.',
          })
        Object.assign(vision, body)
      } else if (path === '/api/model/moa') presets = body
      else if (path === '/api/config') {
        if (body.config.delegation) Object.assign(config.delegation, body.config.delegation)
        if (body.config.fallback_providers) {
          const list = body.config.fallback_providers
          if (
            list[0].api_key !== 'hidden-fixture-legacy' ||
            list[1].custom !== 'one' ||
            body.unset[0][0] !== 'fallback_model'
          )
            throw Error('Lost a field')
          config.fallback_providers = list
          Reflect.deleteProperty(config, 'fallback_model')
        }
      } else if (path === '/api/delegation/backend') routes.configured = body.backend
      else if (path === '/api/delegation/backends/model_map') {
        if (body.options[0].original_name !== 'drafts' || body.options[0].api_key !== 'hidden-fixture-route')
          throw Error('Lost credential')
        routes.model_map = body
      } else if (path === '/api/delegation/backends/profile_routes') routes.profile_routes = body
      else if (path === '/api/plugins/advanced-delegation/presets' && body.action === 'save')
        saved.names.push(body.name)
      else throw Error('Unexpected write')
      mock.modelWrites.push(path)
      return Response.json({ ok: true })
    }
  }, base)
}
test('provider account allowances follow Usage Bars without inventing limits for keys', async ({
  hq: { page, app },
}) => {
  const studio = new Fixture()
  try {
    const answer = studio.answer.bind(studio)
    studio.answer = (profile, method, params) => method === 'model.options' && profile === 'jasper'
      ? { providers: [{ slug: 'fixture', name: 'Studio', models: ['demo'], usage: { accounts: [
          { id: 'quota', label: 'Plan login', state: 'ready', windows: [{ label: 'Weekly', used_percent: 20 }] },
          { id: 'key', label: 'API key', state: 'unknown', windows: [] },
        ] } }] }
      : answer(profile, method, params)
    await models(app, studio)
    await app.evaluate(({}, base) => {
      const next = globalThis.fetch
      globalThis.fetch = async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input)
        if (url.origin === base && url.pathname === '/api/credentials/pool')
          return Response.json({ providers: [{ provider: 'fixture', entries: [
            { id: 'quota', index: 1, label: 'Plan login', last_status: 'ready' },
            { id: 'key', index: 2, label: 'API key', last_status: 'ready' },
          ] }] })
        return next(input, init)
      }
    }, base)
    await jasper(page)
    await page.evaluate(address => window.hq.call('gatewayAdd', { address, name: 'Studio' }), base)
    await expect.poll(() => app.windows().length).toBe(2)
    const remote = app.windows().find(window => window !== page)!
    await jasper(remote)
    for (const direction of ['used', 'left'] as const) {
      await button(remote, 'Settings').click()
      const settings = remote.getByRole('dialog', { name: 'Settings', exact: true })
      await settings.getByRole('button', { name: 'Appearance', exact: true }).click()
      await settings.getByLabel('Usage Bars', { exact: true }).selectOption(direction)
      await remote.keyboard.press('Escape')
      await button(remote, 'Search').click()
      const search = remote.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
      await search.fill('Provider accounts')
      await search.press('Enter')
      const account = remote.locator('.row').filter({ hasText: 'Plan login' })
      const amount = direction === 'left' ? 80 : 20
      await expect(account).toContainText(amount + '% ' + direction)
      await expect(account.getByRole('meter')).toHaveJSProperty('value', amount)
      await expect(account.getByRole('meter')).toHaveAttribute('aria-valuetext', amount + '% ' + direction)
      const key = remote.locator('.row').filter({ hasText: /^API key/ })
      await expect(key).toBeVisible()
      await expect(key.getByRole('meter')).toHaveCount(0)
      await remote.keyboard.press('Escape')
    }
  } finally {
    for (const socket of studio.gateway.clients) socket.terminate()
    studio.gateway.close()
  }
})

test('connected model editors review, verify and reload choices for the selected Bot only', async ({
  hq: { page, app },
}) => {
  test.setTimeout(185000)
  const studio = new Fixture()
  try {
    await models(app, studio)
    await jasper(page)
    await page.evaluate((address) => window.hq.call('gatewayAdd', { address, name: 'Studio' }), base)
    await expect.poll(() => app.windows().length).toBe(2)
    const remote = app.windows().find((w) => w !== page)!
    await jasper(remote)
    const shell = await app.browserWindow(remote)
    try {
      await shell.evaluate((win) => win.setSize(520, 500))
    } finally {
      await shell.dispose()
    }
    await remote.waitForFunction(() => innerWidth === 520 && innerHeight === 500)
    await remote.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
    const open = async (name: string) => {
      const dialog = remote.getByRole('dialog', { name: 'Settings', exact: true })
      if (await dialog.isVisible()) {
        await remote.keyboard.press('Escape')
        await expect(dialog).toBeHidden()
      }
      await button(remote, 'Search').click()
      const search = remote.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
      await search.fill(name)
      await search.press('Enter')
      await expect(remote.locator('.agent-top h2')).toHaveText(name)
      if(!['Custom endpoints','Provider accounts'].includes(name))await expect(remote.locator('.model-setup fieldset')).toBeVisible()
    }
    const shot = async (name: string) => {
      await expect
        .poll(() => remote.locator('.agent-scroll').evaluate((el) => el.scrollWidth - el.clientWidth))
        .toBeLessThanOrEqual(1)
      await remote.screenshot({ path: 'test-results/' + name + '.png', scale: 'css' })
    }
    const click = (name: string) => button(remote, name).click()
    const field = (name: string) => remote.getByLabel(name, { exact: true })
    const label = (name: string) => remote.locator('.model-setup .row').filter({ has:remote.getByText(name,{exact:true}) })
    const save = async () => {
      await click('Save in Hermes')
      await expect(remote.locator('.model-setup [role=status]')).toContainText('verified in Hermes')
    }
    await open('Provider accounts')
    await expect(field('New API key')).toHaveAttribute('type','password')
    const garden=remote.locator('.agent-disclosure summary').filter({hasText:'Garden Studio'})
    await expect(garden).toBeVisible()
    await garden.click()
    await click('Sign in')
    await expect(button(remote,'Open garden.example.test')).toBeVisible()
    await expect(remote.locator('.agent-scroll')).not.toContainText('secret-preview')
    await expect(remote.locator('.agent-scroll')).not.toContainText('state=hidden')
    const code=field('Authorization code or callback URL')
    await expect(code).toHaveAttribute('type','password')
    await code.fill('orchard')
    await shot('provider-sign-in')
    await click('Submit code')
    await expect(remote.getByText('Signed in. Account list refreshed.')).toBeVisible()
    await open('Custom endpoints')
    await remote.getByText('Add Provider…',{exact:true}).click()
    await remote.getByText('Other service…',{exact:true}).click()
    await expect(field('Base URL')).toBeVisible()
    await expect(field('API key')).toHaveAttribute('type','password')
    await click('Cancel')
    await expect(remote.getByText('Add Provider…',{exact:true})).toBeVisible()
    await open('Helper models')
    await label('Vision').click()
    await field('Helper model').selectOption({ label: 'review · fixture' })
    await shot('helper-light')
    await click('Review helper model')
    await expect(button(remote, 'Back to editing')).toBeFocused()
    await click('Save in Hermes')
    await expect(remote.getByRole('alert')).toHaveText('Confirm the higher cost.')
    await click('Accept cost and save')
    await expect(label('Vision')).toContainText('review')
    await open('Helper models')
    await expect(label('Vision')).toContainText('review')
    await label('Vision').click()
    await click('Use main model')
    await click('Review helper model')
    await save()
    await expect(label('Vision')).toContainText('Main model')
    await open('Mixture of Agents')
    await click('Copy preset')
    await field('Preset name').fill('Extra Notes')
    await click('Create preset')
    await click('Make default')
    await click('Move reference 2 up')
    await field('Run references').selectOption('every_n')
    await remote.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
    await field('Preset').focus()
    await shot('mixture-dark')
    await click('Review presets')
    await save()
    await open('Mixture of Agents')
    await expect(field('Preset')).toHaveValue('extra_notes')
    await expect(field('Run references')).toHaveValue('every_n')
    await expect(field('Reference model 1').locator('option:checked')).toContainText('draft')
    await open('Subagent defaults')
    const limit = remote.getByRole('spinbutton', { name: 'Maximum depth' })
    await limit.fill('3')
    await remote.keyboard.press('Escape')
    await expect(remote.getByRole('alertdialog')).toBeVisible()
    await click('Keep editing')
    await click('Review subagent defaults')
    await save()
    await expect(limit).toHaveValue('3')
    await open('Fallback model chain')
    await click('Keep in list')
    await click('Move fallback 2 up')
    await click('Review fallbacks')
    await save()
    await expect(remote.locator('.model-setup')).not.toContainText('Older fallback')
    await open('Subagent routing')
    await label('Edit model routes').click()
    await field('Route name').fill('outline')
    await click('Review model routes')
    await save()
    await label('Edit profile routes').click()
    await field('Add profile').selectOption('atlas')
    await field('Default route').selectOption('atlas')
    await click('Review profile routes')
    await save()
    await label('Routing presets').click()
    await field('Routing preset name').fill('Evening')
    await click('Review preset')
    await save()
    await label('Routing presets').click()
    await expect(remote.locator('.model-setup')).toContainText('Evening')
    await click('All routing settings')
    await label('Model routes').click()
    await save()
    await open('Subagent routing')
    await expect(label('Model routes')).toContainText('Selected')
    await expect(label('Edit model routes')).toContainText('outline')
    await expect(label('Edit profile routes')).toContainText('atlas')
    await shot('routing-dark')
    await expect(remote.locator('body')).not.toContainText('hidden-fixture')
    expect((await app.evaluate(() => (globalThis as Demo).modelWrites)).length).toBe(9)
  } finally {
    for (const socket of studio.gateway.clients) socket.terminate()
    studio.gateway.close()
  }
})
