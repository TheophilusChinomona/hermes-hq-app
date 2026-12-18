import { localSource } from '../electron/connection'
import { AxeBuilder } from '@axe-core/playwright'
import { test, expect, hermesResponse, jasper } from './support/fixture'

test('Jobs filters schedules, fits both layouts, and confirms removal', async ({
  hq: { page, resize, server },
}) => {
  await jasper(page)
  await page
    .getByRole('navigation', { name: 'Workspace' })
    .getByRole('button', { name: 'Jobs', exact: true })
    .click()
  const jobs = page.locator('.jobs-workspace')
  const rows = jobs.locator('.job-summary')
  await expect(rows).toHaveCount(5)
  await expect(jobs).toContainText('Morning briefing')
  await expect(jobs).toContainText('Weekdays at 8:00 AM')
  await expect(jobs).toContainText('Paused')
  for (const [width, height] of [
    [1440, 900],
    [520, 500],
  ]) {
    await resize(width, height)
    for (const theme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' })
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
      await page.mouse.move(4, 4)
      await page.screenshot({ path: 'test-results/jobs-' + width + '-' + theme + '.png', scale: 'css' })
      expect(await jobs.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
      await expect(jobs.getByRole('button', { name: 'New job' })).toBeInViewport()
    }
  }
  const issues = await new AxeBuilder({ page })
    .include('.jobs-workspace')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .setLegacyMode()
    .analyze()
  expect(issues.violations.filter((issue) => ['serious', 'critical'].includes(issue.impact || ''))).toEqual(
    [],
  )
  const picker = jobs.getByRole('button', { name: 'Filter jobs, All jobs' })
  await picker.press('Enter')
  await expect(page.getByRole('menuitem', { name: 'All jobs 5' })).toHaveAttribute('aria-current', 'true')
  await expect(page.getByRole('menuitem', { name: 'Paused 1' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(picker).toBeFocused()
  await picker.click()
  await expect(picker).toHaveAttribute('aria-expanded', 'true')
  await picker.click()
  await expect(picker).toHaveAttribute('aria-expanded', 'false')
  await picker.click()
  await page.getByRole('menuitem', { name: 'Paused 1' }).click()
  await expect(jobs.getByRole('button', { name: 'Filter jobs, Paused' })).toBeVisible()
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText('Material availability')
  await jobs.getByRole('searchbox').fill('Morning')
  await expect(jobs).toContainText('No matching jobs')
  await jobs.getByRole('button', { name: 'Clear filters' }).click()
  await expect(rows).toHaveCount(5)
  const briefing = rows.filter({ hasText: 'Morning briefing' })
  await briefing.press('Enter')
  await expect(briefing).toHaveAttribute('aria-expanded', 'true')
  await expect(jobs.locator('.job-details')).toContainText('0 8 * * 1-5')
  await jobs.getByRole('button', { name: 'Pause', exact: true }).click()
  await expect(briefing).toContainText('Paused')
  await briefing.click()
  await jobs.getByRole('button', { name: 'Resume' }).click()
  await expect(briefing).toContainText('Active')
  await briefing.click()
  await jobs.getByRole('button', { name: 'Remove' }).click()
  const calls = () =>
    server.calls.filter((call) => call.method === 'cron.manage' && call.params.action !== 'list')
  expect(calls().map((call) => call.params.action)).toEqual(['pause', 'resume'])
  await jobs.getByRole('button', { name: 'Confirm removal' }).click()
  await expect(rows).toHaveCount(4)
  expect(calls().at(-1)).toMatchObject({ profile: 'jasper', params: { action: 'remove', name: 'studio-0' } })
})

test('Jobs guards a new schedule and submits it to the selected Bot', async ({ hq: { page, server } }) => {
  await jasper(page)
  const rail = page.getByRole('navigation', { name: 'Workspace' })
  const jobs = page.locator('.jobs-workspace')
  await rail.getByRole('button', { name: 'Jobs', exact: true }).click()
  await jobs.getByRole('button', { name: 'New job' }).click()
  const create = jobs.getByRole('button', { name: 'Create job' })
  await expect(create).toBeDisabled()
  await jobs.getByLabel('Name', { exact: true }).fill('Review reminders')
  await rail.getByRole('button', { name: 'Chat', exact: true }).click()
  await page.getByRole('button', { name: 'Keep editing', exact: true }).click()
  await expect(jobs.getByLabel('Name', { exact: true })).toHaveValue('Review reminders')
  await jobs.getByLabel('Schedule', { exact: true }).fill('0 10 * * 1')
  await jobs.getByLabel('Instructions for Jasper').fill('Review this week’s meetings')
  await create.click()
  await expect(jobs).toContainText('Review reminders')
  expect(server.calls.filter((c) => c.method === 'cron.manage' && c.params.action === 'add')).toEqual([
    expect.objectContaining({
      profile: 'jasper',
      params: expect.objectContaining({
        name: 'Review reminders',
        schedule: '0 10 * * 1',
        prompt: 'Review this week’s meetings',
        deliver: 'bot-chat',
      }),
    }),
  ])
  await page.getByLabel('Workspace Bot').selectOption('atlas')
  await expect(jobs).toContainText('No jobs for Atlas yet')
  await expect(jobs).not.toContainText('Review reminders')
  await rail.getByRole('button', { name: 'Chat', exact: true }).click()
  await expect(jobs).toHaveCount(0)
  await expect(page.locator('.chat-title .chat-name')).toHaveText('Jasper')
})

test('combined job issues dismiss per Bot, and Inbox notifications and read state are scoped', async ({
  hq: { page, server },
}) => {
  server.jobs.set('atlas', [
    {
      job_id: 'studio-0',
      name: 'Late shipment',
      state: 'scheduled',
      enabled: true,
      schedule: '0 6 * * 1',
      next_run_at: '2022-01-01T12:00:00Z',
    },
  ])
  await jasper(page)
  await page.locator('.place-bar').getByRole('button', { name: 'Jobs', exact: true }).click()
  const jobs = page.locator('.jobs-workspace')
  await jobs.getByRole('button', { name: 'All Bots' }).click()
  await expect(jobs).toContainText('Late shipment')
  await jobs.getByRole('button', { name: 'Filter jobs, All jobs' }).click()
  await page.getByRole('menuitem', { name: /^Issues/ }).click()
  await jobs.getByRole('button', { name: /Late shipment/ }).click()
  await jobs.getByRole('button', { name: 'Dismiss issue' }).click()
  await jobs.getByRole('button', { name: 'Refresh jobs' }).click()
  await expect(jobs).not.toContainText('Late shipment')
  const inbox = async () => {
    await page.locator('.place-bar').getByRole('button', { name: 'More' }).click()
    await page
      .getByRole('group', { name: 'More destinations' })
      .getByRole('button', { name: 'Inbox', exact: true })
      .click()
  }
  await inbox()
  const alerts = page.getByRole('switch', { name: 'Inbox notifications' })
  await expect(alerts).toHaveAttribute('aria-checked', 'false')
  await alerts.press('Space')
  await expect(alerts).toHaveAttribute('aria-checked', 'true')
  await page.getByRole('button', { name: /Daily brief/ }).click()
  await expect.poll(() => server.unread).toBe(false)
  await expect(page.locator('#composer')).toBeVisible()
  await inbox()
  await expect(alerts).toHaveAttribute('aria-checked', 'true')
  await page.getByRole('button', { name: 'Mark unread' }).click()
  await expect.poll(() => server.unread).toBe(true)
})

test('Inbox keeps the result accessible when the receipt fails and reconciles another device on focus',async({hq:{page,server}})=>{
  const original=server.answer.bind(server)
  server.answer=(profile,method,params)=>method==='inbox.read'?{session_id:'wrong',unread:false}:original(profile,method,params)
  await jasper(page)
  const open=async()=>{
    await page.locator('.place-bar').getByRole('button',{name:'More'}).click()
    await page.getByRole('group',{name:'More destinations'}).getByRole('button',{name:'Inbox',exact:true}).click()
  }
  await open()
  await page.getByRole('button',{name:'Mark read'}).click()
  await expect(page.getByRole('alert')).toContainText('did not confirm')
  await page.getByRole('button',{name:/Daily brief/}).click()
  await expect(page.locator('#composer')).toBeVisible()
  expect(server.unread).toBe(true)
  await open()
  await expect(page.getByRole('button',{name:'Unread (1)'})).toBeVisible()
  server.unread=false
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')))
  await expect(page.getByRole('button',{name:'Unread (0)'})).toBeVisible()
  await expect(page.getByRole('button',{name:'Mark unread'})).toBeVisible()
})

test.describe('local scheduler', () => {
  test.use({ withAgent: true })
  test('a blueprint can be reviewed and the selected job can be edited without replacing it', async ({
    hq: { page, server },
  }) => {
    test.skip(!localSource(), 'Requires the installed Hermes scheduler')
    test.slow() // Create, catalog, preview, edit and verify via separate scheduler calls.
    await jasper(page)
    const fields = {
      name: 'Studio open hours',
      schedule: '0 9 * * 3',
      prompt: 'Prepare the agenda.',
      deliver: 'inbox',
      provider: 'fixture',
      model: 'studio',
    }
    const id = await page.evaluate(
      async (fields) =>
        (await window.hq.call('jobDetails', { action: 'create', profile: 'jasper', fields })).id!,
      fields,
    )
    server.jobs.get('jasper')!.push({ ...fields, job_id: id, state: 'scheduled', enabled: true })
    await page.locator('.place-bar').getByRole('button', { name: 'Jobs', exact: true }).click()
    const jobs = page.locator('.jobs-workspace')
    await jobs.getByRole('button', { name: 'New job' }).click()
    await page.getByLabel('Blueprint', { exact: true }).selectOption('morning-brief')
    await page.getByLabel(/What time/).fill('09:25')
    await jobs.getByRole('button', { name: 'Review blueprint' }).click()
    await expect(jobs.getByLabel('Time', { exact: true })).toHaveValue('09:25', hermesResponse)
    await jobs.getByRole('button', { name: 'Cancel' }).click()
    await jobs.getByRole('button', { name: /Studio open hours/ }).click()
    await jobs.getByRole('button', { name: 'Edit', exact: true }).click()
    await expect(jobs.getByLabel('Frequency')).toHaveValue('weekly', hermesResponse)
    await jobs.getByLabel('Time', { exact: true }).fill('11:30')
    await jobs.getByRole('button', { name: 'Save changes' }).click()
    await expect(jobs.locator('.job-editor')).toHaveCount(0, hermesResponse)
    const edited = await page.evaluate(
      async (id) => (await window.hq.call('jobDetails', { action: 'get', profile: 'jasper', id })).job,
      id,
    )
    expect(edited).toEqual({ ...fields, schedule: '30 11 * * 3' })
  })
})

test('Inbox hides quiet and private results, retains distinct runs and marks only the reviewed session',async ({
  hq:{page,server,resize},
}) => {
  const answer=server.answer.bind(server)
  const row = {
    session_id:'jasper-main', job_id:'printing', job_name:'Print shop', profile:'jasper',
    preview:'<think>PRIVATE_PLAN</think>Proof ready.', delivered_at:Date.now()/1000, unread:true, running:false,
  }
  server.answer=(profile,method,params)=>{
    if (method==='inbox.list' && profile==='jasper') {
      const current = {...row,unread:server.unread}
      const items = [current,current,
        {...row,session_id:'quiet',preview:'[SILENT]'},
        {...row,session_id:'hidden',preview:'PRIVATE_LOG',model_only:true},
        {...row,session_id:'other',profile:'atlas',job_name:'Unrelated job'},
        {...row,session_id:'fail',display_kind:'failed_turn',preview:'PRIVATE_ERROR'},
      ]
      return {items,unread_count:items.filter(item=>item.unread).length}
    }
    return answer(profile,method,params)
  }
  await jasper(page)
  await page.locator('#composer').fill('Local draft')
  await page.locator('.place-bar').getByRole('button',{name:'More'}).click()
  await page.getByRole('group',{name:'More destinations'}).getByRole('button',{name:'Inbox',exact:true}).click()
  await resize(520,500)
  const inbox=page.getByRole('main',{name:'Inbox'})
  await expect(inbox.locator('.inbox-item')).toHaveCount(2)
  await expect(inbox).not.toContainText(/PRIVATE_|SILENT|Unrelated job/)
  await expect(inbox).toContainText('Proof ready.')
  await expect(inbox).toContainText('could not deliver a result')
  await inbox.getByRole('button',{name:'Unread (2)'}).press('Enter')
  await inbox.locator('.inbox-item').filter({hasText:'Proof ready.'}).press('Enter')
  await expect(page.locator('#composer')).toHaveValue('Local draft')
  const marks=()=>server.calls.filter(c=>c.method==='inbox.read')
  await expect.poll(marks).toHaveLength(1)
  expect(marks()[0]).toMatchObject({profile:'jasper',params:{session_id:'jasper-main',read:true}})
})
