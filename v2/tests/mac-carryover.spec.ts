import { projectOptions } from './support/projects'
import type { Locator } from '@playwright/test'
import { test, expect, jasper, otherChats } from './support/fixture'
test.use({ withAgent: true })
test('scheduled and internal sessions stay out of ordinary chats without hiding a human title', async ({
  hq: { server, page, resize },
}) => {
  for (const [id, source] of [
    ['night', 'CRON'],
    ['internal', 'tool'],
    ['once', 'oneshot'],
    ['human', 'gui'],
  ]) {
    server.threads.set('jasper-' + id, [{ row_id: 89, role: 'assistant', text: 'Ready.' }])
    server.titles.set('jasper-' + id, id === 'human' ? 'Cron jobs planning' : id + ' result')
    server.sessionSources.set('jasper-' + id, source)
  }
  await jasper(page)
  await resize(520, 500)
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' })
  await page.getByRole('button', { name: 'Other chats with Jasper' }).click()
  const drawer = otherChats(page)
  await expect(drawer).toContainText('Cron jobs planning')
  await expect(drawer).not.toContainText(/night result|once result|internal result/)
  await drawer.getByLabel('Filter sessions').selectOption('scheduled')
  await expect(drawer).toContainText('night result')
  await expect(drawer).not.toContainText('internal result')
  await drawer.getByLabel('Filter sessions').selectOption('oneOff')
  await expect(drawer).toContainText('once result')
  await drawer.getByRole('button', { name: 'All Bots' }).click()
  await expect(drawer).toContainText('Cron jobs planning')
  await expect(drawer).not.toContainText(/night result|once result|internal result/)
})
test('rail context menu reorders and restores focus without changing a draft', async ({
  hq: { page, resize },
}) => {
  await jasper(page)
  await resize(1200, 850)
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'light' })
  await page.locator('#composer').fill('Stay here')
  const rail = page.getByRole('navigation', { name: 'Workspace' })
  const chat = rail.getByRole('button', { name: 'Chat', exact: true })
  await chat.click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Move up' })).toBeDisabled()
  await page.getByRole('menuitem', { name: 'Move down' }).click()
  await expect(rail.locator('.place-bar [data-place]').nth(1)).toHaveAttribute('data-place', 'bots')
  await chat.press('Shift+F10')
  await page.keyboard.press('Escape')
  await expect(chat).toBeFocused()
  await expect(page.locator('#composer')).toHaveValue('Stay here')
})
test('a child menu edits the targeted chat without moving the current draft', async ({
  hq: { server, page, resize },
}) => {
  server.threads.set('jasper-doc', [{ row_id: 82, role: 'assistant', text: 'Ready' }])
  server.titles.set('jasper-doc', 'Printer specs')
  server.pinnedSessions.add('jasper-doc')
  await jasper(page)
  await resize(1200, 850)
  await page.locator('#composer').fill('Keep my draft')
  await page.getByTitle('Jasper', { exact: true }).click({ button: 'right' })
  const item = (name: string) => page.getByRole('menuitem', { name, exact: true })
  await item('Chats under Jasper').press('ArrowRight')
  await item('Pinned only').press('Enter')
  await page.getByRole('group', { name: 'Chats under Jasper' }).getByTitle('Printer specs').press('Shift+F10')
  await item('Rename chat').click()
  await page.getByLabel('Chat title', { exact: true }).fill('Updated printer specs')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('group', { name: 'Chats under Jasper' })).toContainText('Updated printer specs')
  await expect(page.locator('#composer')).toHaveValue('Keep my draft')
})
test('project options and pins stay in the project, and Done archives the chat for every device', async ({
  hq: { server, page, resize },
}) => {
  server.projectLists.set('jasper', [{ id: 'book', slug: 'book', name: 'Book release', created_at: 100 }])
  server.projectRows.set('jasper/book', [{ id: 'jasper-side', title: 'Print run' }])
  server.threads.set('jasper-side', [{ row_id: 1, role: 'user', text: 'Check the print run.' }])
  server.titles.set('jasper-side', 'Print run')
  await jasper(page)
  await resize(520, 500)
  const projects = await projectOptions(page, 'Book release')
  await projects.getByLabel('Project notifications').selectOption('mute')
  await projects.getByRole('switch', { name: 'Pins stay in project' }).click()
  await projects.getByRole('button', { name: 'Appearance and new chat defaults' }).click()
  await projects.getByLabel('Project color').selectOption('8')
  await projects.getByLabel('Project reasoning').selectOption('high')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Other chats with Jasper' }).click()
  const drawer = otherChats(page)
  await drawer.getByRole('button', { name: 'Projects', exact: true }).click()
  await drawer.locator('.project-directory .row').filter({ hasText: 'Book release' }).click()
  await drawer.getByRole('button', { name: /^Print run/ }).hover()
  await drawer.getByRole('button', { name: 'Pin in project: Print run' }).click()
  await expect(drawer.locator('.project-chat .session-summary')).toContainText('Pinned')
  await drawer.getByRole('button', { name: 'Mark done: Print run' }).click()
  await expect(drawer.getByRole('button', { name: 'Mark not done: Print run' })).toBeVisible()
  await drawer.getByRole('button', { name: 'Back to projects' }).click()
  await expect(drawer.getByRole('img', {name:'Project muted'})).toBeVisible()
  await drawer
    .getByRole('button', { name: /Book release/ })
    .first()
    .click()
  await expect(drawer.getByLabel('Project notifications')).toHaveCount(0)
  await expect(drawer.getByRole('button', { name: 'Unpin from project: Print run' })).toBeVisible()
  // Done is the gateway's archive, so the iPhone shows the same chats there.
  expect(server.archivedSessions.has('jasper-side')).toBe(true)
  await drawer.getByRole('button', { name: /^Print run/ }).hover()
  await drawer.getByRole('button', { name: 'Mark not done: Print run' }).click()
  await expect(drawer.getByRole('button', { name: 'Mark done: Print run' })).toBeVisible()
  expect(server.archivedSessions.has('jasper-side')).toBe(false)
  await page.keyboard.press('Escape')
  await projectOptions(page, 'Book release')
  await expect(projects.getByLabel('Project notifications')).toHaveValue('mute')
  await projects.getByRole('button', { name: 'Appearance and new chat defaults' }).click()
  await expect(projects.getByLabel('Project reasoning')).toHaveValue('high')
})
test('appearance settings render and reset at small sizes without affecting a draft', async ({
  hq: { page, resize },
}) => {
  await jasper(page)
  await resize(520, 500)
  await page.locator('#composer').fill('Keep my draft')
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ reducedMotion: 'reduce', colorScheme })
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Settings' })
    await dialog.getByRole('button', { name: 'Settings navigation' }).click()
    await dialog.getByRole('navigation').getByRole('button', { name: 'Appearance', exact: true }).click()
    const backgrounds = dialog.getByRole('radiogroup', { name: 'Chat background' })
    await backgrounds.getByRole('radio', { name: 'Dots' }).check()
    await expect(page.locator('html')).toHaveAttribute('data-chat-background', 'dots')
    await dialog.getByLabel('Bubble style', { exact: true }).selectOption('square')
    await expect(page.locator('html')).toHaveAttribute('data-bubble', 'square')
    await backgrounds.getByRole('radio', { name: 'None' }).check()
    await expect(page.locator('html')).toHaveAttribute('data-chat-background', 'plain')
    await expect(page.locator('html')).toHaveAttribute('data-bubble', 'square')
    await dialog.getByRole('button', { name: 'Reset chat appearance' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-bubble', 'rounded')
    await page.keyboard.press('Escape')
    await expect(page.locator('#composer')).toHaveValue('Keep my draft')
  }
})
test('share and branch use the selected row while the original chat stays put', async ({
  hq: { page, server },
}) => {
  server.threads.set('jasper-spec', [{ row_id: 54, role: 'assistant', text: 'Print details' }])
  server.titles.set('jasper-spec', 'Paper selection')
  await jasper(page)
  await page.locator('#composer').fill('Keep this separate')
  await page.getByRole('button', { name: 'Other chats with Jasper' }).click()
  const row = otherChats(page)
    .getByRole('button', { name: /Paper selection/ })
    .first()
  await row.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Share or export chat…' }).click()
  await expect(page.getByRole('dialog', { name: 'Share' })).toContainText('Paper selection')
  await page.keyboard.press('Escape')
  await row.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Branch in new chat' }).click()
  await expect
    .poll(() =>
      server.calls
        .filter((c) => c.method === 'session.mutate' && c.params.operation === 'branch')
        .map((c) => c.params.session_id),
    )
    .toEqual(['jasper-spec'])
  // The copy opens, and the first chat keeps its draft.
  await expect(page.locator('.chat-name')).toContainText('Branch · Paper selection')
  await expect(page.locator('#composer')).toHaveValue('')
  await page.getByRole('button', { name: 'Back to Jasper' }).click()
  await expect(page.locator('#composer')).toHaveValue('Keep this separate')
})
test('local voice preferences and licenses are accessible without opening a microphone', async ({
  hq: { page, resize },
}) => {
  await jasper(page)
  await resize(1250, 900)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true })
  const open = (name: string) =>
    dialog.getByRole('navigation').getByRole('button', { name, exact: true }).click()
  await open('Voice & microphone')
  await dialog.getByLabel('Dictation shortcut', { exact: true }).selectOption('KeyD')
  await open('Notifications')
  await expect(dialog.getByLabel('Completion sound', { exact: true })).toHaveValue('')
  await open('Voice & microphone')
  await expect(dialog.getByLabel('Dictation shortcut', { exact: true })).toHaveValue('KeyD')
  await open('About HQ Bot')
  await dialog.getByRole('button', { name: 'Open source licenses' }).click()
  await expect(page.getByRole('dialog', { name: 'Open source licenses' })).toContainText('MIT License')
})
test('list filters combine and clear without losing the draft', async ({ hq: { page, server } }) => {
  server.threads.set('jasper-spec', [{ row_id: 54, role: 'assistant', text: 'Print details' }])
  server.titles.set('jasper-spec', 'Paper selection')
  await jasper(page)
  await page.locator('#composer').fill('Keep this separate')
  await page.getByRole('button', { name: 'Other chats with Jasper' }).click()
  const drawer = otherChats(page)
  const view = drawer.getByRole('button', { name: /Sort and group chats/ })
  const item = (name: string) => page.getByRole('menuitem', { name, exact: true })
  await expect(drawer).toContainText('Paper selection')
  for (const [submenu, option] of [
    ['Sort by', 'Created'],
    ['Group by', 'Status'],
    ['Folder filter', 'Home'],
    ['Status filter', 'Working'],
  ]) {
    await view.click()
    await item(submenu).press('ArrowRight')
    const role = submenu.endsWith('filter') ? 'menuitemcheckbox' : 'menuitemradio'
    await page.getByRole(role, { name: option, exact: true }).press('Enter')
  }
  await expect(drawer).not.toContainText('Paper selection')
  await expect(view).toHaveAccessibleName(/2 filters/)
  await view.click()
  await item('Clear filters').click()
  await expect(drawer).toContainText('Paper selection')
  await expect(page.locator('#composer')).toHaveValue('Keep this separate')
})
test('source switches label archived chats, open them for reading and keep internal runs opt-in', async ({
  hq: { page, server },
}) => {
  for (const [id, source] of [
    ['night', 'cron'],
    ['app', 'telegram'],
    ['old', 'gui'],
  ]) {
    server.threads.set('jasper-' + id, [{ row_id: 89, role: 'assistant', text: 'Ready.' }])
    server.titles.set('jasper-' + id, id + ' result')
    server.sessionSources.set('jasper-' + id, source)
  }
  await jasper(page)
  await page.locator('#composer').fill('Stay here')
  await page.getByRole('button', { name: 'Other chats with Jasper' }).click()
  const drawer = otherChats(page)
  const item = (name: string) => page.getByRole('menuitem', { name, exact: true })
  const toggle = async (name: string) => {
    await drawer.getByRole('button', { name: /Sort and group chats/ }).click()
    await item('Include in All chats').press('ArrowRight')
    await page.getByRole('menuitemcheckbox', { name, exact: true }).press('Enter')
  }
  await drawer
    .getByRole('button', { name: /old result/ })
    .first()
    .click({ button: 'right' })
  await item('Archive chat').click()
  await expect(drawer).not.toContainText('old result')
  await toggle('Archived chats')
  await expect(drawer).toContainText('old result')
  await expect(drawer.getByRole('button', { name: 'Restore chat' })).toBeVisible()
  await toggle('Other apps')
  await expect(drawer).not.toContainText('app result')
  await toggle('Background runs')
  await expect(drawer).toContainText('night result')
  await drawer.getByRole('button', { name: 'All Bots' }).click()
  await expect(drawer.getByRole('button', { name: /old result/ })).toContainText('Archived')
  await expect(drawer).toContainText('night result')
  await expect(drawer).not.toContainText('app result')
  await expect(page.locator('#composer')).toHaveValue('Stay here')
})

test('More offers keyboard promotion for a work page and prevents duplicate pins',async({hq:{page}})=>{
 await jasper(page)
 const rail=page.locator('.place-bar')
 await rail.getByRole('button',{name:'More',exact:true}).click()
 const more=page.getByRole('group',{name:'More destinations'})
 await more.getByRole('button',{name:'Tasks',exact:true}).press('Shift+F10')
 await page.getByRole('menuitem',{name:'Pin to sidebar'}).click()
 await expect(rail.getByRole('button',{name:'Tasks',exact:true})).toHaveCount(1)
 await rail.getByRole('button',{name:'More',exact:true}).click()
 await more.getByRole('button',{name:'Tasks',exact:true}).click({button:'right'})
 await expect(page.getByRole('menuitem',{name:'Pin to sidebar'})).toHaveCount(0)
 await expect(page.getByRole('menuitem',{name:'Unpin from sidebar'})).toBeVisible()
})
test('interface choices and toolbar controls persist with a draft and reset on the smallest layout',async({hq:{page,resize}})=>{
 await jasper(page)
 await resize(520,500)
 await page.locator('#composer').fill('Fictional draft')
 for(const colorScheme of ['dark','light'] as const){
  await page.emulateMedia({colorScheme,reducedMotion:'reduce'})
  await page.getByRole('button',{name:'Settings',exact:true}).click()
  const panel=page.getByRole('dialog',{name:'Settings'})
  await panel.getByRole('button',{name:'Settings navigation'}).click()
  await panel.getByRole('navigation').getByRole('button',{name:'Appearance',exact:true}).click()
  await panel.getByLabel('App look',{exact:true}).selectOption('paper')
  await panel.getByLabel('Interface corners',{exact:true}).selectOption('square')
  await panel.getByLabel('Interface text',{exact:true}).selectOption('larger')
  await panel.getByLabel('Interface spacing',{exact:true}).selectOption('compact')
  await panel.getByRole('switch',{name:'Attach files'}).click()
  await expect(page.locator('html')).toHaveAttribute('data-ui-look','paper')
  await expect(page.locator('html')).toHaveAttribute('data-ui-scale','larger')
  await panel.getByText('Reset interface and chat appearance',{exact:true}).click()
  await expect(page.locator('html')).toHaveAttribute('data-ui-scale','standard')
  await page.keyboard.press('Escape')
  await expect(page.locator('#composer')).toHaveValue('Fictional draft')
 }
})
test('chat inspector remembers visibility and direct page choices independently per Bot',async({hq:{page,resize}})=>{
 await resize(1440,900)
 await jasper(page)
 await page.locator('#composer').fill('Preserve this chat')
 await page.getByRole('tab',{name:'Library',exact:true}).click()
 await page.getByTitle('Atlas',{exact:true}).click()
 await page.getByRole('tab',{name:'Tool calls',exact:true}).click()
 await page.getByRole('button',{name:'Close details',exact:true}).click()
 await page.getByTitle('Jasper',{exact:true}).click()
 await expect(page.getByRole('tab',{name:'Library',exact:true})).toHaveAttribute('aria-selected','true')
 await page.getByTitle('Atlas',{exact:true}).click()
 await expect(page.locator('.inspector')).toBeHidden()
 await page.getByTitle('Jasper',{exact:true}).click()
 await page.getByRole('button',{name:'Search',exact:true}).click()
 const search=page.getByRole('combobox')
 await search.fill('Chat helpers')
 await search.press('Enter')
 await expect(page.locator('.inspector')).toContainText('No helpers in this chat.')
 await expect(page.locator('#composer')).toHaveValue('Preserve this chat')
})

test('a reviewed cron run stays out of tabs, nested chats, unread badges and recent results after a generic resume', async ({
  hq: { page, server, resize },
}) => {
  const run = 'jasper-midnight'
  for (const [id, title] of [[run, 'Midnight schedule'], ['jasper-paper', 'Paper choices']]) {
    server.threads.set(id, [{ row_id: 1, role: 'assistant', text: title + ' record.' }])
    server.titles.set(id, title)
    server.pinnedSessions.add(id)
  }
  // The fixture intentionally returns gui in session.resume, like a live continuation.
  server.sessionSources.set(run, 'CRON')
  await jasper(page)
  await resize(1240, 850)
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'light' })
  const bot = page.locator('.bot-entry').filter({ has: page.locator('[data-profile="jasper"]') })
  await bot.getByTitle('Jasper', { exact: true }).press('Shift+F10')
  await page.getByRole('menuitem', { name: 'Chats under Jasper' }).press('ArrowRight')
  await page.getByRole('menuitem', { name: 'Pinned only' }).press('Enter')
  const children = page.getByRole('group', { name: 'Chats under Jasper' })
  const tabs = page.getByRole('group', { name: 'Chat tabs for Jasper' })
  await expect(children).toContainText('Paper choices')
  await expect(children).not.toContainText('Midnight schedule')
  await expect(tabs).toContainText('Paper choices')
  await expect(tabs).not.toContainText('Midnight schedule')
  const input = page.locator('#composer')
  await input.fill('Main draft stays')
  await page.getByRole('button', { name: 'Other chats with Jasper' }).click()
  const drawer = otherChats(page)
  await drawer.getByLabel('Filter sessions').selectOption('scheduled')
  await drawer.getByRole('button', { name: /Midnight schedule/ }).first().click()
  await expect(page.getByText('Midnight schedule record.', { exact: true }).first()).toBeVisible()
  await input.fill('hold a fictional job')
  await input.press('Enter')
  await expect.poll(() => server.active.has(run)).toBe(true)
  await tabs.getByRole('button', { name: /Bot Chat/ }).click()
  await expect(input).toHaveValue('Main draft stays')
  server.complete('jasper', 'Nightly sample finished.', run)
  await expect.poll(() => server.active.has(run)).toBe(false)
  await page.getByTitle('Jasper', { exact: true }).press('Shift+F10')
  await expect(page.getByRole('menuitem', { name: 'Mark as unread', exact: true })).toBeVisible()
  await page.getByRole('menuitem', { name: 'Chat history', exact: true }).press('Enter')
  const history = page.getByRole('dialog', { name: 'Chat history' })
  await expect(history).toContainText('Paper choices')
  await expect(history).not.toContainText('Midnight schedule')
  await history.getByRole('combobox').fill('Midnight')
  await expect(history).toContainText('Midnight schedule')
  await page.keyboard.press('Escape')
  await expect(bot).not.toHaveClass(/unread/)
  await expect(tabs).not.toContainText('Midnight schedule')
  await expect(children).not.toContainText('Midnight schedule')
  await expect(input).toHaveValue('Main draft stays')
})

test('QA01 pointer and Shift+F10 menus keep the selected Bot, conversation, draft and pins', async ({
  hq: { page, server, resize },
}) => {
  server.threads.set('jasper-notes', [{ role: 'assistant', text: 'Look at the proof', row_id: 2 }])
  server.titles.set('jasper-notes', 'Project proof')
  server.pinnedSessions.add('jasper-notes')
  await jasper(page)
  await resize(1440, 900)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const draft = page.locator('#composer')
  await draft.fill('Keep my draft on Jasper')
  const rail = page.locator('.place-bar')
  const button = (name: string) => rail.getByRole('button', { name, exact: true })
  const item = (name: string) => page.getByRole('menuitem', { name, exact: true })
  const chat = button('Chat')
  const more = button('More')
  const jasperRow = page.locator('.bot-button[data-profile="jasper"]')
  const check = async (target: Locator, label: string, keyboard: boolean, origin = target) => {
    if (keyboard) {
      await target.focus()
      await target.press('Shift+F10')
    } else await target.click({ button: 'right' })
    await expect(item(label)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menu')).toHaveCount(0)
    if (keyboard) await expect(origin).toBeFocused()
    await expect(draft).toHaveValue('Keep my draft on Jasper')
    await expect(page.locator('.chat-title .chat-name')).toHaveText('Jasper')
  }
  await jasperRow.click({ button: 'right' })
  await item('Chats under Jasper').press('ArrowRight')
  await item('Pinned only').press('Enter')
  for (const keyboard of [false, true]) {
    await check(chat, 'Move down', keyboard)
    await check(more, 'Add to sidebar', keyboard)
    await more.click()
    const tool = page.getByRole('group', { name: 'More destinations' })
      .getByRole('button', { name: 'Tasks', exact: true })
    await check(tool, 'Pin to sidebar', keyboard, more)
    await check(page.locator('.bot-button[data-profile="atlas"]'), 'Bot Info', keyboard)
    await check(page.locator('.group-title > button').first(), 'Rename section', keyboard)
    await check(page.locator('.chat-tabs [data-chat="jasper-notes"]'), 'Unpin chat', keyboard)
    await check(page.getByRole('group', { name: 'Chats under Jasper' }).getByTitle('Project proof'), 'Rename chat', keyboard)
  }
  await resize(520, 500)
  for (const keyboard of [false, true]) {
    await check(chat, 'Unpin from sidebar', keyboard)
    await check(more, 'Sidebar settings…', keyboard)
  }
  await chat.click({ button: 'right' })
  await expect(item('Unpin from sidebar')).toBeDisabled()
  await page.keyboard.press('Escape')
  await more.press('Shift+F10')
  await item('Add to sidebar').press('ArrowRight')
  await item('Tasks').press('Enter')
  await button('Tasks').press('Shift+F10')
  await item('Move up').press('Enter')
  const order = () => rail.locator('button').evaluateAll(nodes => nodes.map(el => el.getAttribute('aria-label')))
  const expected = ['Chat', 'Kanban', 'Jobs', 'Tasks', 'Files', 'More']
  await expect.poll(order).toEqual(expected)
  await page.reload()
  await expect.poll(order).toEqual(expected)
  await expect(draft).toHaveValue('Keep my draft on Jasper')
  await button('Tasks').click({ button: 'right' })
  await item('Unpin from sidebar').click()
  await expect(button('Tasks')).toHaveCount(0)
  await expect(page.locator('.chat-title .chat-name')).toHaveText('Jasper')
  expect(server.pinnedSessions.has('jasper-notes')).toBe(true)
})

test('QA02 a full page of system runs never hides the next human chat or enters everyday All Bots counts', async ({
  hq: { page, server, resize },
}) => {
  const kinds = ['cron', 'system', 'internal', 'tool', 'oneshot','cron_inbox','kanban','subagent']
  server.liveSessions.add('jasper-main')
  for (let i = 0; i < 100; ++i) {
    const sid = 'jasper-background-' + i
    server.threads.set(sid,[{row_id:1,role:'assistant',text:'Background record'}])
    server.titles.set(sid,'Robot result ' + i)
    server.sessionSources.set(sid,kinds[i % kinds.length])
    server.pinnedSessions.add(sid)
    server.unreadSessions.add(sid)
  }
  const actual = 'jasper-human'
  server.threads.set(actual,[{row_id:1,role:'assistant',text:'A personal scheduling question.'}])
  server.titles.set(actual,'cron')
  server.sessionSources.set(actual,'gui')
  server.pinnedSessions.add(actual)
  await jasper(page)
  await resize(520,500)
  await page.emulateMedia({reducedMotion:'reduce',colorScheme:'light'})
  await page.locator('#composer').fill('A protected main draft')
  await page.getByRole('button',{name:'Other chats with Jasper'}).click()
  const drawer=otherChats(page)
  await expect(drawer.getByRole('button',{name:/^cron\b/i})).toHaveCount(1)
  await expect(drawer).not.toContainText('Robot result')
  expect(server.calls.some(c=>c.method==='session.list' && c.profile==='jasper' && c.params.cursor==='100')).toBe(true)
  await drawer.getByRole('button',{name:'All Bots'}).click()
  await expect(drawer.getByRole('button',{name:/^cron\b/i})).toHaveCount(1)
  await expect(drawer).not.toContainText('Robot result')
  await drawer.getByRole('button',{name:/^cron\b/i}).press('Enter')
  await expect(page.getByText('A personal scheduling question.',{exact:true})).toBeVisible()
  expect(server.calls.filter(c=>c.method==='prompt.submit')).toHaveLength(0)
})

test('QA03 a side chat with a reserved display title still opens exactly its stored session',async({hq:{page,server}})=>{
  await jasper(page)
  await page.locator('#composer').fill('Hold this main draft')
  const id='jasper-imported'
  server.threads.set(id,[{row_id:1,role:'assistant',text:'Only in the imported history.'}])
  server.titles.set(id,'Bot Chat')
  await page.getByRole('button',{name:'Other chats with Jasper'}).click()
  const drawer=otherChats(page)
  await drawer.getByRole('button',{name:'All Bots'}).click()
  const row=drawer.getByRole('button',{name:/^Bot Chat\b/})
  await expect(row).toHaveCount(1)
  await row.press('Enter')
  await expect(page.getByText('Only in the imported history.',{exact:true})).toBeVisible()
  await expect(page.locator('#composer')).toHaveValue('')
  expect(server.calls.filter(c=>c.method==='prompt.submit')).toHaveLength(0)
})


test('QA04 quiet days never sweep up pinned, active or unread chats, and never archives one by itself', async ({hq:{page,server,resize}})=>{
  const now=Math.floor(Date.now()/1000)
  const old=now-8*86400
  server.projectLists.set('jasper',[{id:'papers',slug:'papers',name:'Paper stock',created_at:old}])
  server.projectRows.set('jasper/papers',[
    {id:'jasper-older',title:'Quarterly draft',last_active:old},
    {id:'jasper-recent',title:'Newer reply',last_active:now-86400},
    {id:'jasper-unread',title:'Unread reply',last_active:old,unread:true},
    {id:'jasper-working',title:'Running now',last_active:old,is_active:true},
    {id:'jasper-pinned',title:'Always here',last_active:old,pinned:true},
  ])
  await jasper(page)
  await page.locator('#composer').fill('Do not archive me')
  await resize(520,500)
  await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'})
  const open=async()=>{
    await page.getByRole('button',{name:'Other chats with Jasper'}).click()
    const drawer=otherChats(page)
    await drawer.getByRole('button',{name:'Projects',exact:true}).click()
    await drawer.getByRole('button',{name:/^Paper stock/}).click()
    return drawer
  }
  const projects=await projectOptions(page,'Paper stock')
  await projects.getByRole('switch',{name:'Pins stay in project'}).click()
  await projects.getByLabel('Move quiet chats to Done').selectOption('7')
  await page.keyboard.press('Escape')
  const drawer=await open()
  const action=(name:string)=>drawer.getByRole('button',{name,exact:true})
  await drawer.getByRole('button',{name:/^Quarterly draft/}).hover()
  // Moved here for being quiet, but not archived. Marking it Done archives it, as on the iPhone.
  const quiet=drawer.locator('.section').filter({has:page.locator('.section-title').getByText('Done',{exact:true})})
  await expect(quiet).toContainText('Quarterly draft')
  await expect(quiet).not.toContainText('Newer reply')
  for(const title of ['Newer reply','Unread reply','Running now','Always here'])
    await expect(action('Mark done: '+title)).toBeVisible()
  await action('Pin in project: Quarterly draft').click()
  await expect(quiet).toHaveCount(0)
  await drawer.getByRole('button',{name:/^Quarterly draft/}).hover()
  await action('Unpin from project: Quarterly draft').click()
  await expect(quiet).toContainText('Quarterly draft')
  await page.keyboard.press('Escape')
  await page.reload()
  await expect(page.locator('#composer')).toHaveValue('Do not archive me')
  await open()
  await expect(quiet).toContainText('Quarterly draft')
  await expect(action('Mark done: Quarterly draft')).toHaveCount(1)
  expect(server.archivedSessions.size).toBe(0)
})

test('Done notes from an older version become archived chats, and one that cannot move does not hold the others', async ({hq:{page,server,resize}})=>{
  const at=Math.floor(Date.now()/1000)-3600
  const names={'jasper-side':'Print run','jasper-b':'Cover proof','jasper-c':'Spine width'}
  server.projectLists.set('jasper',[{id:'book',slug:'book',name:'Book release',created_at:at}])
  server.projectRows.set('jasper/book',Object.entries(names).map(([id,title],i)=>({id,title,last_active:at-i})))
  for(const [id,title] of Object.entries(names)){
    server.threads.set(id,[{row_id:1,role:'user',text:title}])
    server.titles.set(id,title)
  }
  await jasper(page)
  await resize(520,500)
  await page.evaluate(ids=>{
    const settings=JSON.parse(localStorage.getItem('hq.settings')||'{}')
    settings.projectDone=Object.fromEntries(ids.map(id=>[JSON.stringify(['id:jasper/book','jasper',id]),true]))
    localStorage.setItem('hq.settings',JSON.stringify(settings))
    localStorage.setItem('hq.draft:jasper::jasper-side',JSON.stringify('Not sent yet'))
  },Object.keys(names))
  await page.reload()
  await page.getByRole('button',{name:'Other chats with Jasper'}).click()
  const drawer=otherChats(page)
  await drawer.getByRole('button',{name:'Projects',exact:true}).click()
  await drawer.getByRole('button',{name:/^Book release/}).click()
  await expect.poll(()=>[...server.archivedSessions].sort()).toEqual(['jasper-b','jasper-c'])
  // The chat with a draft keeps its note for the next visit.
  await expect.poll(()=>page.evaluate(()=>Object.keys(JSON.parse(localStorage.getItem('hq.settings')||'{}').projectDone??{})))
    .toEqual([JSON.stringify(['id:jasper/book','jasper','jasper-side'])])
})
