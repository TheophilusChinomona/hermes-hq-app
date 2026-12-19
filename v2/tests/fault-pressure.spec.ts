import { expect, isolateTestPointer, jasper, test } from './support/fixture'
import { hold } from './support/hold'

const sid = 'jasper-main'

test('idle status before a receipt still recovers a missing public answer and ignores hidden projections', async ({
  hq: { page, server },
}) => {
  await jasper(page)
  const run = 'delayed'
  const send = (type: string, payload: Record<string, unknown>) => server.send('jasper', sid, type, payload, run)
  send('message.start', {})
  send('message.delta', { segment: 1, offset: 0, text: 'Proof ' })
  send('message.delta', { segment: 1, offset: 14, text: 'ready' })
  send('session.info', { running: false })
  server.threads.get(sid)!.push({ row_id: 14, role: 'assistant', text: 'Proof not yet ready' })
  send('message.complete', { status: 'complete', persisted_turn: { final_assistant_row_id: 14 } })
  await expect(page.locator('.chat [data-mid="row:14"] .bubble')).toHaveText('Proof not yet ready')
  const reads = () => server.calls.filter(c => c.method === 'session.transcript' && c.params.session_id === sid).length
  const count = reads()
  send('message.complete', { status: 'complete', persisted_turn: { final_assistant_row_id: 14 } })
  send('message.complete', { display_content: '', persisted_turn: { final_assistant_row_id: 15 } })
  await page.evaluate(() => window.hq.rpc('jasper', 'session.stats', { session_id: 'jasper-main' }))
  expect(reads()).toBe(count)
})

for (const reconnect of [true, false]) {
  const fault = reconnect ? 'lost middle chunk during reconnect' : 'reported replay gap before the last chunk'
  test(
    'a ' + fault + ' cannot change the meaning of a textless completion',
    async ({ hq: { app, page, server } }) => {
      await isolateTestPointer(app, page)
      const box = page.locator('#composer')
      const bot = (id: string) => page.locator('#bot-list .bot-button[data-profile="' + id + '"]').first()
      const preview = (id: string) => bot(id).locator('.bot-text small')
      for (const profile of ['atlas', 'milo']) {
        await bot(profile).click()
        await expect(page.locator('.chat .message .bubble')).toHaveCount(1)
      }
      await jasper(page)
      await box.fill('Keep the sample here')

      // Give all three sessions the same run, segment and cursor. Only Jasper disconnects.
      const run = 'press-check'
      for (const profile of ['atlas', 'milo', 'jasper']) {
        const id = profile + '-main'
        server.active.set(id, run)
        server.send(profile, id, 'message.start', {})
        server.send(profile, id, 'message.delta', {
          segment: 1,
          offset: 0,
          text: profile === 'jasper' ? 'Proof 🌿 ' : profile + ' ',
        })
      }
      await expect(page.locator('.chat .message .bubble').last()).toHaveText('Proof 🌿')
      const answer = server.answer.bind(server)
      const history = hold()
      let held = false
      server.answer = (profile, method, params) => {
        const result = answer(profile, method, params)
        if (params.session_id === sid && method === 'session.transcript' && !held) {
          held = true
          return history.promise.then(() => result)
        }
        return result
      }
      try {
        const start = server.calls.length
        if (reconnect) server.sockets.get('jasper')!.terminate()
        else server.send('jasper', sid, 'session.replay_gap', {})
        await expect
          .poll(
            () =>
              held &&
              server.calls
                .slice(start)
                .some((c) => c.method === 'session.resume' && c.params.session_id === sid),
            { timeout: 15_000 },
          )
          .toBe(true)

        // The attached page predates the receipt. Frame 4 ("yet ") never arrives,
        // frame 5 arrives twice, and frame 3 arrives too late to fill the hole.
        const chunk = (seq: number, offset: number, text: string) => {
          server.seq.set(sid, seq - 1)
          server.send('jasper', sid, 'message.delta', { segment: 1, offset, text })
        }
        if (reconnect) chunk(5, 'Proof 🌿 not yet '.length, 'ready')
        for (const profile of ['milo', 'atlas']) {
          const id = profile + '-main'
          server.send(profile, id, 'message.delta', { segment: 1, offset: profile.length + 1, text: 'ready' })
          server.send(profile, id, 'message.complete', { status: 'complete' })
          server.active.delete(id)
          await expect(preview(profile)).toHaveText(profile + ' ready')
        }
        if (reconnect) {
          chunk(5, 'Proof 🌿 not yet '.length, 'ready')
          chunk(3, 'Proof 🌿 '.length, 'not ')
          server.seq.set(sid, 5)
        }
        server.threads.get(sid)!.push({
          row_id: 14,
          role: 'assistant',
          text: 'Proof 🌿 not yet ready',
          timestamp: Date.now() / 1000,
        })
        server.send('jasper', sid, 'message.complete', {
          status: 'complete',
          persisted_turn: { final_assistant_row_id: 14 },
        })
        server.active.delete(sid)
      } finally {
        server.answer = answer
        history.resolve()
      }
      await expect(page.locator('.chat [data-mid="row:14"] .bubble')).toHaveText('Proof 🌿 not yet ready')
      await expect(page.locator('.chat .message')).toHaveCount(14)
      await expect(page.getByRole('button', { name: 'Stop reply' })).toHaveCount(0)
      await expect(box).toHaveValue('Keep the sample here')
      expect(server.calls.some((c) => c.method === 'prompt.submit')).toBe(false)
    },
  )
}

test('a completion held behind submit cannot bring back an old login’s plan gauge', async ({
  hq: { app, page, server },
}) => {
  await isolateTestPointer(app, page)
  const answer = server.answer.bind(server)
  const receipt = hold()
  let used = 23
  server.answer = (profile, method, params) => {
    if (profile === 'jasper' && method === 'model.options')
      return {
        providers: [
          {
            slug: 'fixture',
            name: 'Studio',
            usage: {
              windows: [{ label: 'Weekly', used_percent: used }],
            },
          },
        ],
      }
    const result = answer(profile, method, params)
    if (profile === 'jasper' && method === 'prompt.submit') return receipt.promise.then(() => result)
    return result
  }
  await jasper(page)
  const box = page.locator('#composer')
  const meters = page.locator('.limit-stack')
  const nous = meters.getByRole('button', { name: /Nous/ })
  const complete = (text: string, used_bp: number) => {
    server.send('jasper', sid, 'message.complete', {
      text,
      status: 'complete',
      usage: { plan_gauge: { id: 'week', label: 'This week', used_bp } },
    })
    server.active.delete(sid)
  }
  try {
    await expect(meters.getByRole('button', { name: /77% left/ })).toBeVisible()
    await box.fill('Please hold the proof')
    await box.press('Enter')
    await expect.poll(() => server.active.has(sid)).toBe(true)
    await box.fill('Draft for the next review')
    complete('Review delivered', 9400)
    used = 19
    server.send('jasper', sid, 'accounts.changed', {})
    await expect(meters.getByRole('button', { name: /81% left/ })).toBeVisible()
    await expect(page.getByText('Review delivered', { exact: true })).toHaveCount(0)
  } finally {
    receipt.resolve()
  }
  await expect(page.locator('.chat .message .bubble').last()).toHaveText('Review delivered')
  await expect(box).toHaveValue('Draft for the next review')
  await expect(nous).toHaveCount(0)

  // A new turn after the switch must still be able to supply its fallback.
  server.active.set(sid, 'next-proof')
  server.send('jasper', sid, 'message.start', {})
  complete('New review delivered', 3200)
  await expect(nous).toHaveAccessibleName(/68% left/)
  expect(server.calls.filter((c) => c.method === 'prompt.submit')).toHaveLength(1)
})
