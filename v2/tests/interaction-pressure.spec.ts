import { expect, isolateTestPointer, test } from './support/fixture'

const sid = 'jasper-main'
const timing = process.env.HQ_PERF === '1'

// Time events in the renderer, excluding the test driver's IPC. A frame
// callback is a chance to paint, not proof that the display presented it.
async function frameBudget(page: import('@playwright/test').Page, name: string, count: number, limit: number) {
  await expect.poll(() => page.evaluate((n) => performance.getEntriesByName(n).length, name)).toBe(count)
  const samples = await page.evaluate((n) => performance.getEntriesByName(n).map(e => e.duration), name)
  samples.sort((a, b) => a - b)
  const p95 = samples[Math.ceil(samples.length * 0.95) - 1]
  console.log('HQ_PERF', { name, count, p95, max: samples.at(-1), limit })
  expect(p95, name).toBeLessThan(limit)
}

function messages(count: number) {
  const start = Math.floor(Date.now() / 1000) - count - 10
  return Array.from({ length: count }, (_, i) => ({
    row_id: i + 1,
    timestamp: start + i,
    role: i % 2 ? 'assistant' : 'user',
    text: 'Sample ' + (i + 1) + (i % 17 ? '' : ' with detailed notes'.repeat(16)),
  }))
}

test('10,000 paged messages keep a reader and a long draft intact during a burst with overlapping offsets', async ({
  hq: { app, page, server },
}) => {
  test.setTimeout(180_000)
  await isolateTestPointer(app, page)
  const total = 10_000
  server.threads.set(sid, messages(total))
  await page.getByTitle('Jasper', { exact: true }).click()
  const pane = page.getByRole('log', { name: 'Messages' })
  const history = pane.locator('.chat-history')
  await expect(history).toHaveAttribute('data-groups', '90')

  // Exercise the real cursor path, including the partial page at the start.
  // Keep the driver out of the per-frame loop and give each prepend time to
  // restore its anchor before requesting another page.
  const peak = await pane.evaluate(async (el, total) => {
    const frame = () => new Promise<void>((done) => requestAnimationFrame(() => done()))
    const count = () => Number(el.querySelector<HTMLElement>('.chat-history')?.dataset.groups)
    let largest = 0
    while (count() < total) {
      const before = count()
      const earlier = el.querySelector<HTMLButtonElement>('button.earlier')
      if (!earlier || earlier.disabled) throw Error('Paging unavailable at ' + before)
      earlier.click()
      const start = performance.now()
      while (count() === before) {
        if (performance.now() - start > 7000) throw Error('Paging stalled at ' + before)
        await frame()
      }
      await frame()
      await frame()
      largest = Math.max(largest, el.querySelectorAll('.message').length)
    }
    el.scrollTop = el.scrollHeight / 2
    await frame()
    await frame()
    return largest
  }, total)
  await expect(history).toHaveAttribute('data-groups', String(total))
  await expect(pane.locator('.earlier')).toHaveCount(0)
  expect(peak).toBeLessThan(100)
  if (timing) console.log('HQ_PERF', { total, peak })
  const cursors = server.calls.filter(
    (c) => c.method === 'session.transcript' && c.params.session_id === sid && c.params.cursor,
  )
  expect(cursors.map((c) => Number(c.params.cursor))).toEqual(
    Array.from({ length: Math.ceil(total / 90) - 1 }, (_, i) => total - 90 * (i + 1)),
  )

  const box = page.locator('#composer')
  const initial = 'Agenda for 東京 🌐 — ' + 'draft '.repeat(1750)
  await box.fill(initial)
  const anchor = await pane.evaluate(async (el) => {
    await new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())))
    const bounds = el.getBoundingClientRect()
    const row = [...el.querySelectorAll<HTMLElement>('.message')].find((node) => {
      const rect = node.getBoundingClientRect()
      return rect.top > bounds.top + 90 && rect.bottom < bounds.bottom
    })
    if (!row) throw Error('No readable row in the middle of the history')
    return { id: row.dataset.mid, top: row.getBoundingClientRect().top }
  })
  const retained = pane.locator('[data-mid="' + anchor.id + '"]')
  const emit = (type: string, payload: Record<string, unknown>) =>
    server.send('jasper', sid, type, payload, 'pressure')
  emit('message.start', {})
  await expect(page.getByRole('button', { name: 'Stop reply' })).toBeVisible()
  emit('message.delta', { text: 'Superseded', segment: 1, offset: 0 })
  let source = 'Revision 🌐 '
  emit('message.delta', { text: source, segment: 1, offset: 0, replace: true })
  if (timing) await box.evaluate((input) => {
    input.addEventListener('keydown', (event) => {
      const start = event.timeStamp
      requestAnimationFrame(() => performance.measure('typing-frame', { start }))
    }, true)
  })
  const keys = 'abcdefgh'.repeat(timing ? 6 : 1)
  for (const key of keys) {
    for (let i = 0; i < 32; i++) {
      const chunk = key + i + ' '
      // A replayed prefix must not be duplicated when deltas are coalesced.
      const overlap = i % 5 ? 0 : 3
      const offset = source.length - overlap
      emit('message.delta', { segment: 1, offset, text: source.slice(offset) + chunk })
      source += chunk
    }
    await page.keyboard.type(key)
  }
  // No final body to hide dropped, reordered or duplicated stream fragments.
  emit('message.complete', { status: 'completed', persisted_turn: { final_assistant_row_id: total + 1 } })
  await expect(page.getByRole('button', { name: 'Stop reply' })).toHaveCount(0)
  await expect(history).toHaveAttribute('data-groups', String(total + 1))
  await expect(box).toBeFocused()
  await expect(box).toHaveValue(initial + keys)
  await expect(retained).toBeInViewport()
  expect(Math.abs((await retained.boundingBox())!.y - anchor.top)).toBeLessThan(4)
  await page.getByRole('button', { name: 'Scroll to bottom' }).click()
  const last = pane.locator('[data-mid="row:' + (total + 1) + '"] .bubble')
  await expect(last).toBeInViewport()
  await expect(last).toHaveText(source.trim())
  expect(await pane.locator('.message').count()).toBeLessThan(100)
  expect(server.calls.some((c) => c.method === 'prompt.submit')).toBe(false)
  if (timing) await frameBudget(page, 'typing-frame', keys.length, 50)
})

test('Find keeps an accented match across a streamed replacement and ignores hidden content', async ({
  hq: { app, page, server },
}) => {
  await isolateTestPointer(app, page)
  const rows = messages(180)
  rows[103].text = 'First **Café** [Jardin](https://fixture.invalid/private-link)'
  rows[171].text = 'Second Café Jardin'
  server.threads.set(sid, rows)
  await page.getByTitle('Jasper', { exact: true }).click()
  await expect(page.locator('.chat-history')).toHaveAttribute('data-groups', '90')
  await page.getByRole('button', { name: 'Chat actions' }).click()
  await page.getByRole('menuitem', { name: 'Find in chat' }).click()
  const field = page.getByRole('textbox', { name: 'Find in chat' })
  const count = page.locator('.find-bar [role="status"]')
  await field.fill('a')
  await field.fill('cafe jardin')
  await expect(count).toHaveText('2 / 2')
  await field.press('Enter')
  const check = async (total: number) => {
    await expect(count).toHaveText('1 / ' + total)
    await expect(field).toBeFocused()
    await expect(page.locator('.chat [data-mid="row:104"]')).toBeInViewport()
    expect(
      await page.evaluate(() =>
        [...(CSS.highlights.get('hq-current') ?? [])].map((range) => [
          range.startContainer.parentElement?.closest('[data-mid]')?.getAttribute('data-mid'),
          range.toString(),
        ]),
      ),
    ).toEqual([['row:104', 'Café Jardin']])
  }
  await check(2)
  server.send('jasper', sid, 'message.start', {}, 'find')
  for (const [text, hits] of [
    ['A new Café Jardin', 3],
    ['A new sentence without that name', 2],
    ['A new Café Jardin and another Café Jardin', 4],
  ] as const) {
    server.send('jasper', sid, 'message.delta', { text, replace: true, segment: 1, offset: 0 }, 'find')
    await check(hits)
  }
  server.send('jasper', sid, 'message.complete', {
    status: 'completed',
    text: 'Private Café Jardin',
    display_content: 'Only public words',
  }, 'find')
  await check(2)
  await field.fill('private')
  await expect(count).toHaveText('0')
  await field.press('Escape')
  await expect(page.locator('#composer')).toBeFocused()
  await expect(page.locator('.chat [data-mid="row:104"]')).toBeInViewport()
})

test('100 seeded switches keep the first keystroke, local drafts and same-name provider readings separate', async ({
  hq: { app, page, server },
}) => {
  await isolateTestPointer(app, page)
  const left = new Map([['jasper', 87], ['atlas', 62], ['tulip', 41], ['orbit', 23]])
  const profiles = [...left.keys()]
  const drafts = new Map<string, string>()
  const options = (remaining?: number) => ({
    providers: [{
      slug: 'studio',
      name: 'Studio',
      usage: {
        on_demand: true,
        windows: remaining === undefined ? [] : [{ label: 'Weekly', used_percent: 100 - remaining }],
      },
    }],
  })
  const answer = server.answer.bind(server)
  let release!: () => void
  const oldLogin = new Promise<void>((done) => { release = done })
  let held = false
  server.answer = (profile, method, params) => {
    if (!left.has(profile) || method !== 'model.options') return answer(profile, method, params)
    if (!params.picker_usage) return options()
    if (profile === 'jasper' && !held) {
      held = true
      return oldLogin.then(() => options(8))
    }
    return options(left.get(profile))
  }
  const bot = (profile: string) => page.locator('#bot-list .bot-button[data-profile="' + profile + '"]').first()
  const meter = page.locator('.limit-stack .limit-meter').first()
  const box = page.locator('#composer')
  const barrier = () => page.evaluate(() => window.hq.rpc('jasper', 'session.stats', { session_id: 'jasper-main' }))
  try {
    await bot('jasper').click()
    await expect.poll(() => held).toBe(true)
    await bot('atlas').click()
    server.send('jasper', sid, 'accounts.changed', {})
    await barrier()
    for (const profile of profiles) {
      await bot(profile).click()
      await expect(meter).toHaveAccessibleName(new RegExp('\\b' + left.get(profile) + '% left'))
      const text = profile + ' café 東京 🌿 '
      drafts.set(profile, text)
      await box.fill(text)
    }

    // Avoid focus polling or a wait for resume before insertion. Check the
    // first committed field and meter synchronously, then type into the
    // focused control through Chromium, without Playwright refocusing it.
    let seed = 0x17a8f1
    let previous = profiles.at(-1)!
    if (timing) await page.evaluate(() => {
      document.querySelector('#bot-list')!.addEventListener('click', (event) => {
        const start = event.timeStamp
        requestAnimationFrame(() => performance.measure('switch-frame', { start }))
      }, true)
    })
    for (let i = 0; i < 100; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      const others = profiles.filter((profile) => profile !== previous)
      const profile = others[seed % others.length]
      const snapshot = await bot(profile).evaluate((button: HTMLButtonElement) => {
        button.focus()
        button.click()
        const input = document.querySelector<HTMLTextAreaElement>('#composer')!
        input.setSelectionRange(input.value.length, input.value.length)
        return {
          focused: document.activeElement === input,
          value: input.value,
          active: document.querySelector('#bot-list .bot-button[aria-current="page"]')?.getAttribute('data-profile'),
          meter: document.querySelector('.limit-stack .limit-meter')?.getAttribute('aria-label'),
        }
      })
      expect(snapshot, 'switch ' + i).toEqual({
        focused: true,
        value: drafts.get(profile),
        active: profile,
        meter: expect.stringMatching(new RegExp('\\b' + left.get(profile) + '% left')),
      })
      const token = i + '·'
      await page.keyboard.insertText(token)
      drafts.set(profile, drafts.get(profile)! + token)
      expect(await box.inputValue(), 'draft at switch ' + i).toBe(drafts.get(profile))
      if (i === 20) {
        release()
        await barrier()
      }
      previous = profile
    }
    if (timing) await frameBudget(page, 'switch-frame', 100, 100)
    for (const profile of profiles) {
      const reads = server.calls.filter(
        (c) => c.profile === profile && c.method === 'model.options' && c.params.picker_usage,
      )
      expect(reads, profile).toHaveLength(profile === 'jasper' ? 2 : 1)
    }
    await page.reload()
    for (const profile of profiles) {
      await bot(profile).click()
      await expect(box).toHaveValue(drafts.get(profile)!)
      await expect(meter).toHaveAccessibleName(new RegExp('\\b' + left.get(profile) + '% left'))
    }
    expect(server.calls.some((c) => c.method === 'prompt.submit')).toBe(false)
  } finally {
    release()
  }
})
