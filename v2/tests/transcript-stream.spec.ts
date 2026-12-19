import { test, expect, jasper, isolateTestPointer } from './support/fixture'

const sid = 'jasper-main'

test('a revised stream finishes with the exact one-shot Markdown, redactions and delivery placement', async ({
  hq: { page, server },
}) => {
  const text = [
    '<think>HIDDEN_EXAMPLE</think>**Materials** and [the list][parts]',
    '| Item | Count |\n| --- | ---: |\n| Copper | 2 |',
    'Inline $E=mc^2$',
    'MEDIA:"/tmp/studio-guide.pdf"',
    '[parts]: https://fixture.invalid/list',
    '```js\nconst amount = 2;\n\n// still inside the broken fence',
  ].join('\n\n')
  server.threads.set(sid, [{ row_id: 1, role: 'assistant', text }])
  await page.getByTitle('Jasper', { exact: true }).click()
  const replies = page.locator('.chat .assistant .markdown')
  await expect(replies.first().locator('.katex')).toHaveCount(1)
  const expected = await replies.first().innerHTML()
  const emit = (type: string, payload: Record<string, unknown>) =>
    server.send('jasper', sid, type, payload, 'rich')
  emit('message.start', {})
  emit('message.delta', { text: '**Old title**\n\n```js\nconst start = ' })
  await expect(replies).toHaveCount(2)
  const tail = replies.last()
  const heading = await tail.locator('strong').elementHandle()
  emit('message.delta', { text: '123;\n\n// more' })
  await expect(tail.locator('pre')).toContainText('// more')
  expect(await heading.evaluate((node) => node.isConnected)).toBe(true)
  await expect(tail.locator('.hljs-keyword')).toHaveText('const')
  emit('message.delta', { text: '[Agenda](https://fixture.invalid/private-token', replace: true })
  await expect(tail).toContainText('Agenda')
  await page.waitForTimeout(350)
  await expect(tail).not.toContainText('private-token')
  emit('message.delta', { text: ')' })
  await expect(tail.locator('a')).toHaveText('Agenda')
  emit('message.delta', { text, replace: true })
  await expect(tail).toContainText('Materials')
  await expect(tail).not.toContainText(/Old title|HIDDEN_EXAMPLE|\/tmp\//)
  emit('message.complete', { text, status: 'completed' })
  await expect(tail.locator('.file-chip strong')).toHaveText('studio-guide.pdf')
  await expect(tail.locator('a')).toHaveAttribute('href', 'https://fixture.invalid/list')
  await expect(tail.locator('table')).toHaveCount(1)
  await expect.poll(() => tail.innerHTML()).toBe(expected)
})

test('a broad Find keeps its Range and manual scroll while incoming matches race Earlier', async ({
  hq: { page, server, resize },
}) => {
  const rows = Array.from({ length: 110 }, (_, i) => ({
    row_id: i + 1,
    role: 'assistant',
    text: i === 3 ? 'Z' : i === 40 ? 'A **Ź**' : i === 90 ? '```js\nconst z=0;\n```' : 'Item ' + i,
  }))
  server.threads.set(sid, rows)
  const answer = server.answer.bind(server)
  let release!: () => void
  const wait = new Promise<void>((resolve) => {
    release = resolve
  })
  server.answer = (profile, method, params) =>
    method === 'session.transcript' && params.cursor
      ? wait.then(() => answer(profile, method, params))
      : answer(profile, method, params)
  await page.getByTitle('Jasper', { exact: true }).click()
  await resize(520, 500)
  await page.getByRole('button', { name: 'Chat actions' }).press('Enter')
  await page.getByRole('menuitem', { name: 'Find in chat' }).press('Enter')
  const field = page.getByRole('textbox', { name: 'Find in chat' })
  const status = page.locator('.find-bar [role=status]')
  await field.fill('z')
  await field.press('Enter')
  await expect(status).toHaveText('1 / 2')
  const pane = page.locator('.chat .transcript')
  await expect(pane.locator('[data-mid="row:41"]')).toBeInViewport()
  await page.evaluate(() => {
    const selected = [...CSS.highlights.get('hq-current')!][0]
    let scans = 0
    const walker = document.createTreeWalker.bind(document)
    document.createTreeWalker = (root, ...args) => {
      if (root instanceof Element && root.closest('[data-mid^="row:"]')) scans++
      return walker(root, ...args)
    }
    Reflect.set(window, 'checkFind', () => [scans, CSS.highlights.get('hq-current')?.has(selected)])
  })
  const earlier = page.getByRole('button', { name: 'Earlier', exact: true })
  await earlier.click()
  await expect(earlier).toBeDisabled()
  await pane.evaluate((el) => {
    el.scrollTop = 170
  })
  server.send('jasper', sid, 'message.start', {}, 'more')
  server.send('jasper', sid, 'message.delta', { text: 'z' }, 'more')
  await expect(status).toHaveText('1 / 3')
  server.send('jasper', sid, 'message.delta', { text: 'z' }, 'more')
  await expect(status).toHaveText('1 / 4')
  expect(await page.evaluate(() => Reflect.get(window, 'checkFind')())).toEqual([0, true])
  expect(await pane.evaluate((el) => el.scrollTop)).toBe(170)
  release()
  await expect(status).toHaveText('1 / 5')
  await expect(pane.locator('[data-mid="row:4"]')).toBeInViewport()
  await field.press('Escape')
  await expect(page.locator('#composer')).toBeFocused()
  expect(
    await page.evaluate(() => CSS.highlights.has('hq-current') || CSS.highlights.has('hq-results')),
  ).toBe(false)
})

test('return restores a windowed row and its offset after another chat has been active', async ({
  hq: { app, page, server },
}) => {
  await isolateTestPointer(app, page)
  server.threads.set(
    sid,
    Array.from({ length: 90 }, (_, i) => ({
      row_id: i + 1,
      role: 'assistant',
      text: 'Item ' + i + ' with notes'.repeat(i % 3 ? 8 : 48),
    })),
  )
  const choose = (name: string) => page.locator('.sidebar').getByTitle(name, { exact: true }).click()
  await choose('Jasper')
  const draft = page.locator('#composer')
  await draft.fill('Keep the draft')
  const pane = page.locator('.chat .transcript')
  await expect(pane.locator('.chat-history')).toHaveAttribute('data-groups', '90')
  await pane.evaluate((el) => {
    el.scrollTop = el.scrollHeight / 5
  })
  const settle = () =>
    page.evaluate(
      () =>
        new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
    )
  await settle()
  const anchor = await pane.evaluate((el) => {
    const top = el.getBoundingClientRect().top
    const row = [...el.querySelectorAll<HTMLElement>('[data-history]')].find(
      (r) => r.getBoundingClientRect().bottom > top + 76,
    )!
    return { id: row.dataset.history!, y: row.getBoundingClientRect().top - top }
  })
  await choose('Atlas')
  await expect(page.locator('.chat-title')).toContainText('Atlas')
  await choose('Jasper')
  await expect(draft).toHaveValue('Keep the draft')
  await expect(draft).toBeFocused()
  const row = pane.locator('[data-history="' + anchor.id + '"]')
  await expect(row).toBeInViewport()
  await settle()
  expect(Math.abs((await row.boundingBox())!.y - (await pane.boundingBox())!.y - anchor.y)).toBeLessThan(2)
  expect(await pane.locator('.history-row').count()).toBeLessThan(90)
})

test('tool changes leave one live progress update, preserve the draft and keep failure and prompt notices', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  const draft = page.locator('#composer')
  await draft.fill('Unsent')
  const chat = page.locator('main.chat')
  const polite = chat.locator('.chat-announcement[aria-live=polite]')
  const urgent = chat.locator('.chat-announcement[aria-live=assertive]')
  await polite.evaluate((node) => {
    const spoken: string[] = []
    new MutationObserver(() => {
      if (node.textContent) spoken.push(node.textContent)
    }).observe(node, { subtree: true, characterData: true, childList: true })
    Reflect.set(window, 'updates', spoken)
  })
  const emit = (type: string, payload: Record<string, unknown> = {}, turn = 'tools') =>
    server.send('jasper', sid, type, payload, turn)
  emit('message.start')
  await expect(polite).toHaveText('Working on a reply.')
  for (const [name, phrase] of [
    ['read_file', 'reading agenda.md'],
    ['terminal', 'running a command'],
  ]) {
    const tool = { name, tool_id: name, args: { path: '/tmp/agenda.md', command: 'FIXTURE_ARGUMENT' } }
    emit('tool.start', tool)
    await expect(chat.locator('.working-indicator')).toContainText(phrase)
    await expect(chat.locator('.working-indicator :is([role=status],[aria-live])')).toHaveCount(0)
    await draft.press('a')
    emit('tool.complete', { ...tool, result_text: 'Done' })
  }
  emit('message.complete', { status: 'interrupted' })
  await expect(polite).toHaveText('Reply stopped.')
  expect(await page.evaluate(() => Reflect.get(window, 'updates'))).toEqual([
    'Working on a reply.',
    'Reply stopped.',
  ])
  await expect(draft).toBeFocused()
  await expect(draft).toHaveValue('Unsentaa')
  emit('message.start', {}, 'fail')
  emit('error', { message: 'FIXTURE_FAILURE' }, 'fail')
  await expect(urgent).toHaveText('Reply failed.')
  emit('message.start', {}, 'decision')
  emit('clarify.request', { prompt_id: 'question', question: 'FIXTURE_QUESTION' }, 'decision')
  await expect(polite).toHaveText('A reply needs your input.')
  await expect(urgent).toHaveText('')
})

test('a reply log stays quiet through streaming and a background finish leaves the main draft alone', async ({
  hq: { page, server, resize },
}) => {
  await resize(1440, 900)
  await jasper(page)
  const draft = page.locator('#composer')
  await draft.fill('Main draft')
  await page.locator('.chat .assistant .bubble').last().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Reply in a thread' }).click()
  const reply = page.getByRole('textbox', { name: 'Reply in thread' })
  await reply.fill('Which lighting should we use?')
  await reply.press('Enter')
  const log = page.getByRole('log', { name: 'Thread messages' })
  await expect(log).toHaveAttribute('aria-live', 'off')
  await expect(log).toContainText('Try daylight')
  const child = String(server.calls.find((c) => c.method === 'prompt.submit')!.params.session_id)
  server.send('jasper', child, 'message.start', {}, 'child')
  server.send('jasper', child, 'message.delta', { text: 'A short reply' }, 'child')
  await expect(log).toContainText('A short reply')
  await expect(page.locator('.reply-pane .chat-announcement[aria-live=polite]')).toHaveText(
    'Working on a reply.',
  )
  await page.getByRole('button', { name: 'Close thread' }).press('Enter')
  await expect(draft).toBeFocused()
  server.send(
    'jasper',
    child,
    'message.complete',
    { text: 'Finished elsewhere', status: 'completed' },
    'child',
  )
  await draft.press('a')
  await expect(draft).toHaveValue('Main drafta')
  await expect(page.locator('.chat .chat-announcement[aria-live=polite]')).toHaveText('')
  await expect(page.locator('.chat .transcript .bubble').filter({hasText:'Finished elsewhere'})).toHaveCount(0)
  await expect(page.locator('.chat .thread-marker .thread-summary').filter({hasText:'Finished elsewhere'})).toHaveCount(1)
})
