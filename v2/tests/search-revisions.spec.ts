import { expect, jasper, test } from './support/fixture'
import { services } from './support/services'

function pause() {
  let release!: () => void
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  return { pending, release }
}

test('a late history result keeps the keyboard on the selected settings destination', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  const slow = pause()
  const answer = server.answer.bind(server)
  server.threads.set('atlas-style', [{ role: 'assistant', row_id: 1, text: 'Poster' }])
  server.titles.set('atlas-style', 'Spellcheck notes')
  server.answer = (profile, method, params) => {
    if (profile === 'atlas' && method === 'session.list' && params.query === 'spellcheck')
      return slow.pending.then(() => answer(profile, method, params))
    return answer(profile, method, params)
  }
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  const search = page.getByRole('dialog', { name: 'Search', exact: true })
  const field = search.getByRole('combobox')
  const selected = search.getByRole('option', { selected: true })
  try {
    await field.fill('spellcheck')
    await expect
      .poll(() =>
        server.calls.some(
          (c) => c.profile === 'atlas' && c.method === 'session.list' && c.params.query === 'spellcheck',
        ),
      )
      .toBe(true)
    for (const key of ['ArrowUp', 'ArrowDown', 'ArrowUp']) await field.press(key)
    await expect(selected).toContainText('Search Hermes settings for')
  } finally {
    slow.release()
  }
  await expect(search.getByText('Spellcheck notes', { exact: true })).toBeVisible()
  await expect(field).toBeFocused()
  await expect(selected).toContainText('Search Hermes settings for')
  await field.fill('')
  await expect(search.getByText('Spellcheck notes')).toHaveCount(0)
  await field.fill('spellcheck')
  await field.press('Enter')
  await expect(
    page.getByRole('dialog', { name: 'Settings', exact: true }).locator('.agent-top h2'),
  ).toHaveText('Typing & shortcuts')
})

test('Sessions shows a fast Bot before a delayed Bot and rejects late results after backspace and archive filtering', async ({
  hq: { page, app, server },
}) => {
  const gate = pause()
  const answer = server.answer.bind(server)
  for (const id of ['jasper-blue', 'atlas-blue']) {
    server.threads.set(id, [{ role: 'assistant', row_id: 1, text: 'Paper samples' }])
    server.titles.set(id, 'Cobalt ' + id)
  }
  services(server, ({ path }) => (path === '/api/sessions/search' ? { results: [] } : 404))
  let started = false
  server.answer = (profile, method, params) => {
    // Keep the query-only matches out of the warm, unfiltered picker.
    if (method === 'session.list' && !params.query && !params.title && params.scope === 'stored') {
      const page = answer(profile, method, params) as { sessions: { id: string }[] }
      return { ...page, sessions: page.sessions.filter((row) => !row.id.endsWith('-blue')) }
    }
    if (profile === 'atlas' && method === 'session.list' && params.query === 'cobalt') {
      started = true
      return gate.pending.then(() => answer(profile, method, params))
    }
    return answer(profile, method, params)
  }
  await jasper(page)
  await app.evaluate(({ Menu }) => {
    const item = Menu.getApplicationMenu()!
      .items.flatMap((x) => x.submenu?.items ?? [])
      .find((x) => x.label === 'Search Sessions…')
    if (!item?.enabled) throw Error('Expected Sessions menu')
    item.click()
  })
  const list = page.getByRole('main', { name: 'Sessions' })
  const field = list.getByRole('searchbox', { name: 'Search all chats' })
  try {
    // Return opens the first match, so the search runs from typing alone.
    await field.fill('cobalt')
    await expect.poll(() => started).toBe(true)
    await expect(list.getByText('Cobalt jasper-blue', { exact: true })).toBeVisible()
    await expect(list.getByText('Cobalt atlas-blue', { exact: true })).toHaveCount(0)
    await expect(field).toBeFocused()
    await field.press('Backspace')
    await list.getByLabel('Filter all chats').selectOption('archived')
  } finally {
    gate.release()
  }
  await page.evaluate(() => window.hq.call('sessions', { profile: 'atlas', scope: 'live' }))
  await expect(field).toHaveValue('cobal')
  await expect(list.locator('.session-conversation')).toHaveCount(0)
  await list.getByLabel('Filter all chats').selectOption('all')
  await expect(list.locator('.session-conversation')).toHaveCount(2)
})

test('a command completion cannot survive selection, composition and an edit back to the original range', async ({
  hq: { server, page },
}) => {
  await jasper(page)
  const gate = pause()
  const answer = server.answer.bind(server)
  let reads = 0
  server.answer = (profile, method, params) => {
    if (method === 'commands.catalog') return { pairs: [['/model', 'Set model']] }
    if (method === 'complete.slash') {
      const reply = (name: string) => ({ items: [{ text: name, display: name }], replace_from: 7 })
      if (++reads === 1) return gate.pending.then(() => reply('stale'))
      return reply('studio')
    }
    return answer(profile, method, params)
  }
  const field = page.locator('#composer')
  const list = page.getByRole('listbox', { name: 'Hermes commands' })
  try {
    await field.fill('/model st')
    await expect.poll(() => reads).toBe(1)
    await field.press('Shift+ArrowLeft')
    await field.dispatchEvent('keydown', { key: 'Enter', code: 'Enter', isComposing: true, bubbles: true })
    await field.dispatchEvent('keydown', { key: 'Dead', bubbles: true })
    const long = '手紙 🍋 '.repeat(2048)
    await field.fill(long)
    await field.press('Shift+ArrowLeft')
    await expect(list).toHaveCount(0)
    await expect(field).toHaveValue(long)
    await field.press('x')
    await expect(field).toHaveValue(long.slice(0, -1) + 'x')
    await field.press('ControlOrMeta+z')
    await expect(field).toHaveValue(long)
    await field.fill('/model st')
    await expect(list).toContainText('studio')
  } finally {
    gate.release()
  }
  await page.evaluate(() => window.hq.call('sessions', { profile: 'jasper', scope: 'live' }))
  await field.press('Tab')
  await expect(field).toHaveValue('/model studio ')
  expect(
    server.calls.filter((c) => ['prompt.submit', 'slash.exec', 'command.dispatch'].includes(c.method)),
  ).toHaveLength(0)
})

test('a large draft editor survives typing and resets when the same call changes recipient details', async ({
  hq: { page, server },
}) => {
  const rows = server.threads.get('jasper-main')!
  const draft = (cc: string) => ({
    role: 'tool',
    row_id: 901,
    name: 'draft_message',
    tool_call_id: 'review',
    args: { app: 'Mail', to: 'June', cc: [cc], body: 'Sample '.repeat(1600) },
    text: '{"ok":true}',
  })
  rows.push(draft('Atlas'))
  await page.getByTitle('Jasper', { exact: true }).click()
  const card = page.getByRole('article', { name: 'Mail draft' })
  await card.getByRole('button', { name: 'Edit draft' }).click()
  const editor = card.getByRole('textbox', { name: 'Message' })
  await editor.fill('Keep this revision')
  await page.locator('#composer').pressSequentially('Separate draft')
  await expect(editor).toHaveValue('Keep this revision')
  rows[rows.length - 1] = draft('Scout')
  server.send('jasper', 'jasper-main', 'session.replay_gap', {})
  await expect(card).toContainText('Cc: Scout')
  await expect(editor).toHaveCount(0)
  await expect(page.locator('#composer')).toHaveValue('Separate draft')
  expect(server.calls.filter((c) => c.method === 'prompt.submit')).toHaveLength(0)
})
