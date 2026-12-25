import type { Page } from '@playwright/test'
import { groupMeta, roomId } from '../electron/groupMirror'
import { expect, jasper, test, type Fixture } from './support/fixture'
import { services } from './support/services'

test.use({ withAgent: true })

const id = 'qa09-hosted'
const group = (page: Page, room = id) => page.locator(`.bot-button[data-profile="room:${room}"]`)
async function menu(page: Page, action: string, room = id) {
  await group(page, room).click({ button: 'right' })
  await page.getByRole('menuitem', { name: action, exact: true }).press('Enter')
}
function seed(server: Fixture) {
  const room = {
    name: 'Paper club',
    room_id: id,
    revision: 4,
    latest_seq: 0,
    members: [
      { profile: 'jasper', member_id: 'first', handle: 'oak', display_name: 'Jasper' },
      { profile: 'atlas', member_id: 'second', handle: 'map', display_name: 'Jasper' },
    ],
  }
  const driver = {
    working: false,
    blocked: false,
    routing_modes: ['everyone', 'lead'],
    pending_actions: [] as unknown[],
  }
  server.rooms.push(room)
  server.roomLogs.set(id, [])
  server.roomDrivers.set(id, driver)
  const refresh = () => server.send('default', '', 'groups.changed', { room_ids: [id] })
  return { room, driver, refresh }
}
const request = {
  kind: 'approval',
  task_id: 'task-1',
  execution_generation: 1,
  member_id: 'second',
  approval: { prompt_id: 'fixture-request', command: 'Read fictional notes', choices: ['once', 'deny'] },
}

test('a pinned group and direct search reach the same room and insert the selected member’s room handle', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  const input = page.locator('#composer')
  await input.fill('Keep Jasper’s draft')
  const { room, refresh } = seed(server)
  refresh()
  await menu(page, 'Pin group')
  const pin = page.locator('.pin-grid').getByTitle(room.name, { exact: true })
  await pin.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Edit group members', exact: true }).press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Edit group members' })
  await expect(dialog.getByRole('button', { name: /Atlas.*@map/ })).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Escape')
  await expect(input).toHaveValue('Keep Jasper’s draft')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  const search = page.getByRole('dialog', { name: 'Search' }).getByRole('combobox')
  await search.fill(room.name)
  await search.press('Enter')
  await expect(page.locator('.chat-title .chat-name')).toHaveText(room.name)
  await input.pressSequentially('@atl')
  await expect(page.getByRole('option', { name: /Atlas/ })).toBeVisible()
  await input.fill('')
  await input.pressSequentially('@ma')
  await expect(page.getByRole('option', { name: /Atlas/ })).toBeVisible()
  await input.press('Tab')
  await expect(input).toHaveValue('@map ')
  await input.pressSequentially('Review sample')
  await input.press('Enter')
  await expect
    .poll(() => server.calls.filter((c) => c.method === 'groups.send'))
    .toMatchObject([
      {
        profile: 'default',
        params: { room_id: id, payload: { text: '@map Review sample' } },
      },
    ])
  await page.locator('.bot-button[data-profile="jasper"]').click()
  await expect(input).toHaveValue('Keep Jasper’s draft')
  await pin.click()
  await expect(page.locator('.bubble').first()).toHaveText('@map Review sample')
  expect(server.calls.filter((c) => ['groups.members.update', 'prompt.submit'].includes(c.method))).toEqual(
    [],
  )
})

test('duplicate names, room aliases and a deleted member remain distinguishable without leaving the open chat', async ({
  hq: { page, server, resize },
}, info) => {
  await jasper(page)
  const input = page.locator('#composer')
  await input.fill('Private direct draft')
  const { room } = seed(server)
  room.members.push({ profile: 'retired', member_id: 'tulip', display_name: 'Jasper', handle: 'former' })
  server.profiles.find((p) => p.name === 'atlas')!.ui_meta['hermes-bots'].title = 'Jasper'
  await page.reload()
  await expect(input).toHaveValue('Private direct draft')
  await menu(page, 'Group info')
  const panel = page.getByRole('dialog', { name: 'Group info' })
  await panel.getByLabel('Who replies').selectOption('lead')
  const lead = panel.getByLabel('Lead Bot')
  await expect(lead.getByRole('option')).toHaveText([/Jasper.*@oak/, /Jasper.*@map/, /Jasper.*@former/])
  await lead.selectOption('tulip')
  await expect(panel.getByRole('alert')).toContainText('available Lead Bot')
  await expect(panel.getByRole('button', { name: 'Save group info' })).toBeDisabled()
  expect(server.calls.filter((c) => c.method === 'groups.context')).toHaveLength(0)
  await lead.selectOption('second')
  await panel.getByRole('button', { name: 'Save group info' }).press('Enter')
  await expect.poll(() => server.roomContexts.get(id)?.lead_member_id).toBe('second')
  await panel.locator('summary').filter({ hasText: '@former' }).click()
  await expect(panel).toContainText('no longer available')
  await expect(panel.getByRole('button', { name: /Chat with/ })).toHaveCount(0)
  await panel.locator('summary').filter({ hasText: '@map' }).click()
  await panel.getByLabel('Approvals for Jasper (@atlas)').selectOption('smart')
  await expect(panel.getByRole('button', { name: 'Apply to Jasper (@atlas)' })).toBeVisible()
  await panel.getByRole('button', { name: 'Cancel', exact: true }).press('Enter')
  expect(server.calls.filter((c) => c.method === 'config.set')).toHaveLength(0)
  await panel.getByRole('button', { name: 'Edit members' }).click()
  const editor = page.getByRole('dialog', { name: 'Edit group members' })
  const save = editor.getByRole('button', { name: 'Save members' })
  const search = editor.getByRole('searchbox')
  await expect(save).toBeDisabled()
  await search.fill('@atlas')
  const chosen = editor.getByRole('button', { name: /Jasper.*@atlas/ })
  await expect(chosen).toHaveAttribute('aria-pressed', 'true')
  await expect(chosen).toContainText('@map')
  await search.fill('@oak')
  await expect(editor.getByRole('button', { name: /Jasper.*@jasper/ })).toBeVisible()
  await search.clear()
  await expect(page.getByText('Group info saved', { exact: true })).toBeHidden()
  for (const [colorScheme, width, height] of [
    ['light', 1440, 900],
    ['dark', 520, 500],
  ] as const) {
    await resize(width, height)
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
    expect(await editor.locator('.dialog-body').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    await editor.screenshot({ path: info.outputPath('members-' + colorScheme + '.png'), scale: 'css' })
  }
  await editor.getByRole('button', { name: /Remove @retired/ }).press('Enter')
  await editor.getByRole('button', { name: 'Tulip', exact: true }).press('Enter')
  await save.press('Enter')
  await expect(editor).toBeHidden()
  expect(server.calls.filter((c) => c.method === 'groups.members.update')).toMatchObject([
    {
      profile: 'default',
      params: {
        room_id: id,
        expected_revision: 4,
        members: [
          { profile: 'jasper', member_id: 'first', handle: 'oak' },
          { profile: 'atlas', member_id: 'second', handle: 'map' },
          { profile: 'tulip', member_id: 'tulip-2', handle: 'tulip' },
        ],
      },
    },
  ])
  await expect(input).toHaveValue('Private direct draft')
  expect(server.calls.filter((c) => c.method === 'prompt.submit' || c.method === 'groups.send')).toEqual([])
})

test('deletion and handle changes protect a pending member request even when its group is closed', async ({
  hq: { page, server },
}) => {
  const calls = services(server, () => 403)
  await jasper(page)
  const { driver, refresh } = seed(server)
  refresh()
  await expect(group(page)).toBeVisible()
  await page.locator('#composer').fill('Keep the direct draft')
  for (const action of ['Delete Bot', 'Change handle']) {
    await page.locator('.bot-button[data-profile="atlas"]').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Edit Bot', exact: true }).press('Enter')
    await page.getByRole('button', { name: action + '…' }).press('Enter')
    const panel = page.getByRole('dialog')
    if (action === 'Change handle') await panel.getByLabel('New handle').fill('atlas-paper')
    await panel.getByLabel('Type atlas to confirm').fill('atlas')
    // The request arrives after the confirmation dialog opened.
    driver.pending_actions = [request]
    await panel.getByRole('button', { name: action, exact: true }).press('Enter')
    await expect(panel.getByRole('alert')).toContainText('Paper club')
    await panel.getByRole('button', { name: 'Cancel' }).click()
    const message = await page.evaluate(async (kind) => {
      const q = { profile: 'atlas', confirmation: 'atlas', displayName: 'Atlas' }
      try {
        if (kind === 'Change handle') await window.hq.call('changeBotHandle', { ...q, next: 'atlas-paper' })
        else await window.hq.call('deleteBot', q)
        return 'Unexpected success'
      } catch (e) {
        return String(e)
      }
    }, action)
    expect(message).toContain('Paper club')
    driver.pending_actions = []
    await expect(page.locator('#composer')).toHaveValue('Keep the direct draft')
  }
  expect(calls.filter((c) => c.method !== 'GET')).toEqual([])
  expect(
    server.calls.filter((c) =>
      ['groups.approve', 'groups.members.update', 'groups.stop', 'prompt.submit'].includes(c.method),
    ),
  ).toEqual([])
})

test('a roster refresh or pending approval cannot silently change the reviewed membership', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  const { room, driver, refresh } = seed(server)
  refresh()
  const editor = page.getByRole('dialog', { name: 'Edit group members' })
  const save = editor.getByRole('button', { name: 'Save members' })
  const open = async () => {
    await menu(page, 'Edit group members')
    await editor.getByRole('button', { name: /Tulip/ }).click()
    await expect(save).toBeEnabled()
  }
  await open()
  room.members.push({ profile: 'scout', member_id: 'third', display_name: 'Scout', handle: 'guide' })
  room.revision++
  room.name = 'Changed elsewhere'
  refresh()
  await expect(group(page)).toHaveAttribute('title', room.name)
  await expect(save).toBeDisabled()
  await expect(editor.getByRole('alert')).toContainText('changed')
  await page.keyboard.press('Escape')
  await open()
  driver.pending_actions = [request]
  await save.press('Enter')
  await expect(editor.getByRole('alert')).toContainText('pending')
  expect(server.calls.filter((c) => c.method === 'groups.members.update')).toHaveLength(0)
  expect(room.members.map((m) => m.profile)).toEqual(['jasper', 'atlas', 'scout'])
})

test('scheduled jobs on the group row can only be denied here and leave the draft intact', async ({
  hq: { page, server, resize },
}) => {
  await jasper(page)
  const { driver, refresh } = seed(server)
  driver.pending_actions = [{ ...request, jobs: [{ index: 1, name: 'Weekly brief', summary: 'Monday' }] }]
  refresh()
  await group(page).click()
  const prompt = page.getByRole('group', { name: 'Group requests' })
  await expect(prompt).toContainText('Choose which jobs to allow')
  await page.locator('#composer').fill('Keep this draft')
  await resize(520, 500)
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await expect(prompt.getByRole('button', { name: 'Allow once' })).toHaveCount(0)
  await prompt.getByRole('button', { name: 'Deny', exact: true }).press('Enter')
  await expect.poll(() => server.calls.filter(c => c.method === 'groups.approve').map(c => c.params.choice)).toEqual(['deny'])
  await expect(page.locator('#composer')).toHaveValue('Keep this draft')
})

test('a changed roster invalidates a hosted approval even if its task and preview are reused', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  const { room, driver, refresh } = seed(server)
  driver.pending_actions = [request]
  refresh()
  await group(page).click()
  const prompt = page.getByRole('group', { name: 'Group requests' })
  await expect(prompt).toContainText('Read fictional notes')
  await page.locator('#composer').fill('My group draft')
  room.members[1] = { ...room.members[1], profile: 'scout', handle: 'guide' }
  room.revision++
  await prompt.getByRole('button', { name: 'Allow once' }).press('Enter')
  await expect(prompt).toContainText('changed')
  expect(server.calls.filter((c) => c.method === 'groups.approve')).toEqual([])
  await expect(page.locator('#composer')).toHaveValue('My group draft')
})

test('a legacy round with a pending approval stops only its hidden member, even beside a hosted namesake', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  const { room } = seed(server)
  const root = server.profiles.find((p) => p.name === 'default')!
  const local = roomId(room.name)
  root.ui_meta[groupMeta] = {
    version: 2,
    rooms: {
      [room.name]: {
        revision: 1,
        members: [
          { name: 'jasper', handle: 'oak' },
          { name: 'atlas', handle: 'map' },
        ],
        log: [{ id: 'first', at: 1, text: 'Legacy notes', from: { name: 'jasper', kind: 'member' } }],
      },
    },
  }
  server.groupReply = (profile, _text, sid) => {
    server.send(profile, sid, 'approval.request', {
      prompt_id: 'local',
      description: 'Read fixture notes?',
      choices: ['once', 'deny'],
    })
    return undefined
  }
  await page.reload()
  await expect(group(page)).toBeVisible()
  await group(page, local).click()
  await expect(page.locator('.bubble')).toHaveText('Legacy notes')
  const input = page.locator('#composer')
  await input.fill('@map check the sample')
  await input.press('Enter')
  const prompt = page.getByRole('group', { name: 'Hermes request' })
  await expect(prompt).toContainText('Read fixture notes?', { timeout: 30000 })
  const sent = server.calls.filter((c) => c.method === 'prompt.submit')
  expect(sent).toMatchObject([{ profile: 'atlas' }])
  const sid = sent[0].params.session_id
  expect(server.hiddenGroupSessions.has(sid)).toBe(true)
  await menu(page, 'Group info', local)
  const panel = page.getByRole('dialog', { name: 'Group info' })
  await panel.locator('summary').filter({ hasText: 'Disband group' }).click()
  await expect(panel).toContainText('Finish pending replies')
  await page.keyboard.press('Escape')
  const answer = server.answer.bind(server)
  server.answer = (profile, method, params) => {
    const result = answer(profile, method, params)
    return method === 'session.interrupt' ? { hold_stored: false } : result
  }
  const stop = page.getByRole('button', { name: 'Stop reply' })
  await stop.evaluate((b) => {
    ;(b as HTMLElement).click()
    ;(b as HTMLElement).click()
  })
  await expect(page.getByText(/They may send if Hermes restarts/)).toBeVisible()
  await expect(prompt).toHaveCount(0)
  await expect(stop).toHaveCount(0)
  expect(server.calls.filter((c) => c.method === 'session.interrupt')).toMatchObject([
    {
      profile: 'atlas',
      params: { session_id: sid, execution_generation: 1, hold_queue: true },
    },
  ])
  expect(
    server.calls.filter((c) =>
      ['groups.stop', 'groups.approve', 'approval.respond', 'groups.send'].includes(c.method),
    ),
  ).toEqual([])
  await page.reload()
  await expect(page.locator('.bubble')).toHaveText(['Legacy notes', '@map check the sample'])
  expect(JSON.stringify(root.ui_meta[groupMeta])).not.toContain('Read fixture notes?')
  expect(server.calls.filter((c) => c.method === 'prompt.submit')).toHaveLength(1)
})

test('renaming a legacy group keeps its verified hidden thread and original history after reload', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  const root = server.profiles.find((p) => p.name === 'default')!
  const local = roomId('Studio notes')
  root.ui_meta[groupMeta] = {
    version: 2,
    rooms: {
      'Studio notes': {
        revision: 1,
        members: [{ name: 'jasper' }, { name: 'atlas' }],
        log: [{ id: 'first', at: 1, text: 'Legacy sample', from: { name: 'jasper', kind: 'member' } }],
      },
    },
  }
  const direct = structuredClone(server.threads.get('jasper-main'))
  await page.reload()
  await group(page, local).click()
  const input = page.locator('#composer')
  await input.fill('@jasper Review it.')
  await input.press('Enter')
  const latest = page.locator('.assistant .bubble').last()
  await expect(latest).toHaveText('Jasper checked the drawing.')
  await expect(page.getByRole('button', { name: 'Stop reply' })).toHaveCount(0)
  await menu(page, 'Group info', local)
  const panel = page.getByRole('dialog', { name: 'Group info' })
  await panel.locator('summary').filter({ hasText: 'Name and photo' }).click()
  await panel.getByLabel('Group name').fill('Art notes')
  await panel.getByRole('button', { name: 'Save name and photo' }).click()
  await expect(group(page, local)).toHaveAttribute('title', 'Art notes')
  await page.reload()
  await expect(page.locator('.bubble').first()).toHaveText('Legacy sample')
  await latest.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Reply', exact: true }).press('Enter')
  await input.fill('@jasper Revise it.')
  await input.press('Enter')
  await expect(latest).toHaveText('Jasper revised the drawing.')
  const submitted = server.calls.filter((c) => c.method === 'prompt.submit')
  expect(submitted).toHaveLength(2)
  expect(submitted[1].params.session_id).toBe(submitted[0].params.session_id)
  expect(submitted[1].params.text).toContain('Art notes')
  expect(submitted[1].params.text).not.toContain('Legacy sample')
  expect(server.calls.filter((c) => c.method === 'session.create')).toHaveLength(1)
  expect(server.threads.get('jasper-main')).toEqual(direct)
})

test('a stopped or blocked round hides Continue even with stale driver or log information', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  const { room, driver, refresh } = seed(server)
  Object.assign(driver, { bounded_discussion_event_id: 'old' })
  const log = server.roomLogs.get(id)!
  function append(kind: string, payload: Record<string, string>) {
    const seq = ++room.latest_seq
    log.push({
      room_id: id,
      kind,
      seq,
      event_id: 'event-' + seq,
      actor: { kind: 'gateway', id: 'agent' },
      created_at: Date.now() / 1000,
      payload,
    })
    refresh()
  }
  append('room.activity', { status: 'bounded', discussion_event_id: 'old' })
  await group(page).click()
  const resume = page.getByRole('button', { name: 'Continue discussion' })
  await expect(resume).toBeVisible()
  append('room.stop_requested', {})
  await expect(resume).toHaveCount(0)
  append('room.activity', { status: 'bounded', discussion_event_id: 'new' })
  await expect(resume).toBeVisible()
  driver.blocked = true
  refresh()
  await expect(resume).toHaveCount(0)
  expect(server.calls.filter((c) => c.method === 'groups.continue')).toHaveLength(0)
})

test('a linked member with a local namesake has an independent mention and never becomes a local profile', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  const { room, refresh } = seed(server)
  Object.assign(room.members[1], {
    profile: 'jasper',
    handle: 'ash',
    display_name: 'Archive partner',
    target: { kind: 'peer', profile: 'jasper', connection_id: 'peer1' },
  })
  refresh()
  await group(page).click()
  const input = page.locator('#composer')
  await input.pressSequentially('@as')
  const peer = page.getByRole('option', { name: /Archive partner/ })
  await expect(peer).toContainText('@ash')
  await input.press('Tab')
  await expect(input).toHaveValue('@ash ')
  await input.fill('')
  await expect(input).toHaveValue('')
  await input.pressSequentially('@oak')
  await expect(page.getByRole('option', { name: /Jasper/ })).toContainText('@oak')
  await input.press('Tab')
  await expect(input).toHaveValue('@oak ')
  expect(server.calls.filter((c) => c.method === 'groups.send')).toHaveLength(0)
})

test('a new selection immediately after accepting a mention survives the next paint', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  const { refresh } = seed(server)
  refresh()
  await group(page).click()
  const input = page.locator('#composer')
  await input.fill('Review @oa')
  await expect(page.getByRole('option', { name: /@oak/ })).toBeVisible()
  // Make a new selection at the first frame after Tab, before any deferred
  // restoration can overwrite it. This also exercises a partial selection.
  await input.evaluate((field: HTMLTextAreaElement) => {
    field.addEventListener(
      'keydown',
      () => {
        requestAnimationFrame(() => field.setSelectionRange(7, field.value.length))
      },
      { once: true, capture: true },
    )
  })
  await input.press('Tab')
  await expect(input).toHaveValue('Review @oak ')
  const selected = await input.evaluate(
    (field: HTMLTextAreaElement) =>
      new Promise<string>((resolve) =>
        requestAnimationFrame(() => resolve(field.value.slice(field.selectionStart, field.selectionEnd))),
      ),
  )
  expect(selected).toBe('@oak ')
  await input.press('Backspace')
  await expect(input).toHaveValue('Review ')
  await input.pressSequentially('@ma')
  await expect(page.getByRole('option', { name: /@map/ })).toBeVisible()
  await input.press('Tab')
  await expect(input).toHaveValue('Review @map ')
  expect(server.calls.filter((c) => c.method === 'groups.send')).toHaveLength(0)
})
