import { expect, Fixture, jasper, test } from './support/fixture'
import { base, installStudio } from './support/studio'

test('a signed-in standalone dashboard opens saved messages and streams the reply on its live ID', async ({
  hq: { app, page, server },
}) => {
  const studio = new Fixture()
  try {
    const answer = studio.answer.bind(studio)
    studio.answer = (profile, method, params) => {
      if (method === 'session.resume') {
        return { session_id: profile + '-live', session_key: params.session_id, running: false,
          messages: [], message_count: 1, info: { profile_name: profile, title: 'Bot Chat' } }
      }
      if (method === 'prompt.submit') {
        if (params.session_id !== profile + '-live' || params.input_id || params.submission_id)
          throw Error('Invalid standalone prompt')
        setTimeout(() => {
          studio.send(profile, params.session_id, 'message.start', {})
          studio.send(profile, params.session_id, 'message.complete', { text: 'Friday confirmed.', status: 'completed' })
        }, 30)
        return { status: 'streaming' }
      }
      return answer(profile, method, params)
    }
    await installStudio(app, studio, true)
    await app.evaluate((_, base) => {
      ;(globalThis as typeof globalThis & { studioAttempts: number }).studioAttempts = 1
      const next = globalThis.fetch
      globalThis.fetch = async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input)
        const profile = url.searchParams.get('profile')
        const sid = profile + '-main'
        if (url.origin !== base || url.pathname !== '/api/sessions/' + sid + '/messages') return next(input, init)
        if (new Headers(init?.headers).get('authorization') !== 'Bearer fixture-access') return new Response(null, { status: 401 })
        return Response.json({ session_id: sid, profile,
          messages: [{ id: 1, role: 'assistant', session_id: sid, content: 'Saved agenda for ' + profile }],
          pagination: { returned: 1, order: 'latest', has_more: false } })
      }
    }, base)
    await jasper(page)
    await page.evaluate(address => window.hq.call('gatewayAdd', { address, name: 'Studio' }), base)
    await expect.poll(() => app.windows().length).toBe(2)
    const remote = app.windows().find(window => window !== page)!
    await remote.locator('.bot-button[data-profile="jasper"]').click()
    await expect(remote.locator('.message').last()).toContainText('Saved agenda for jasper')
    await remote.locator('#composer').fill('Confirm Friday')
    await remote.locator('#composer').press('Enter')
    await expect(remote.locator('.message').last()).toContainText('Friday confirmed.')
    expect(studio.calls.filter(c => c.method === 'prompt.submit')).toHaveLength(1)
    expect(studio.calls.some(c => c.method === 'runtime.describe' || c.method === 'session.transcript')).toBe(false)
    expect(server.calls.some(c => c.method === 'prompt.submit')).toBe(false)
  } finally {
    for (const socket of studio.gateway.clients) socket.terminate()
    studio.gateway.close()
  }
})
