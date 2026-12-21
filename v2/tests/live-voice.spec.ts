import { test, expect, jasper } from './support/fixture'
import { services } from './support/services'
import { fakeInput } from './support/fake-input'

type VoicePeer = typeof globalThis & {
  peer: RTCPeerConnection
  wire: RTCDataChannel
  delivered: Record<string, unknown>[]
}
for (const open of [false, true]) test('a real loopback WebRTC voice call reviews one Bot handoff, speaks its result, and ' +
  (open ? 'reviews before opening the other Bot' : 'releases on hang-up'), async ({
  hq: { page, app, server, resize },
}, info) => {
  test.setTimeout(50000)
  page.setDefaultTimeout(9000)
  await jasper(page)
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBoxSync = () => 1
  })
  await resize(520, 500)
  await fakeInput(page)
  const rest = services(server, async (q) => {
    if (q.path === '/api/audio/voice-live/status')
      return { ok: true, engines: { 'gpt-live': { available: true } } }
    if (q.path === '/api/audio/voice-live/release') return { ok: true }
    if (q.path !== '/api/audio/voice-live/session' || q.profile !== 'jasper') return 404
    const sdp = await page.evaluate(async (offer) => {
      const state = globalThis as VoicePeer
      const pc = (state.peer = new RTCPeerConnection({ iceServers: [] }))
      state.delivered = []
      pc.ondatachannel = ({ channel }) => {
        state.wire = channel
        channel.onmessage = (event) => state.delivered.push(JSON.parse(event.data))
      }
      await pc.setRemoteDescription({ type: 'offer', sdp: offer })
      await pc.setLocalDescription(await pc.createAnswer())
      if (pc.iceGatheringState !== 'complete')
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 2400)
          pc.onicegatheringstatechange = () => {
            if (pc.iceGatheringState === 'complete') {
              clearTimeout(timer)
              resolve()
            }
          }
        })
      return pc.localDescription?.sdp
    }, String(q.body.sdp))
    return { ok: true, release_id: 'voice-fixture', transport: { type: 'webrtc', sdp } }
  })
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
  await click('Settings')
  await click('Settings navigation')
  await click('Voice & microphone')
  await page.getByLabel('Voice chat engine').selectOption('gpt-live')
  await page.keyboard.press('Escape')
  await page.locator('#composer').fill('Private draft stays with Jasper')
  await click('Composer actions')
  await page.getByRole('menuitem', { name: 'Start voice chat', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Live voice chat' })
  await dialog.getByLabel('Bot for voice requests').selectOption('scout')
  await expect(dialog).toContainText('Provider charges may apply')
  // The startup update check may finish while this dialog opens. It carries
  // no call data. Even voice discovery must wait until Start is pressed.
  for (const call of rest) {
    expect(call).toMatchObject({ method: 'GET', path: '/api/hermes/update/check', profile: 'default' })
    expect(call.body).toEqual({})
    expect(call.query.toString()).toBe('')
  }
  await page.screenshot({ path: info.outputPath('review.png') })
  const reviewAfter = dialog.getByRole('switch', {name: 'Review transcript after call'})
  await expect(reviewAfter).toHaveAttribute('aria-checked', 'true')
  await click('Start GPT-Live')
  try {
    await expect(dialog).toContainText('Listening', { timeout: 14000 })
    await expect.poll(() => page.evaluate(() => (globalThis as VoicePeer).wire?.readyState)).toBe('open')
    expect(rest.find((q) => q.path.endsWith('/session'))?.body.history).toBeUndefined()
    await click('Mute microphone')
    await expect(dialog).toContainText('Microphone muted')
    await click('Unmute microphone')
    await page.evaluate(() => {
      const peer = globalThis as VoicePeer
      for (const event of [
        { type: 'session.input_transcript.delta', delta: 'Review the drawings.' },
        { type: 'session.delegation.created', delegation: { id: 'job-7' } },
        { type: 'session.delegation.created', delegation: { id: 'job-7' } },
      ])
        peer.wire.send(JSON.stringify(event))
    })
    await expect(dialog).toContainText('Review spoken request')
    const sends = () => server.calls.filter((c) => c.method === 'prompt.submit')
    expect(sends()).toHaveLength(0)
    await expect(dialog.getByRole('button', { name: 'Send to Scout' })).toBeInViewport()
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
    await page.screenshot({ path: info.outputPath('handoff.png') })
    await click('Send to Scout')
    await expect.poll(() => sends().length).toBe(1)
    expect(sends()[0]).toMatchObject({
      profile: 'scout',
      params: {
        session_id: 'scout-main',
        voice_turn: true,
        text: 'Review the drawings.',
        surface: 'voice-live',
      },
    })
    expect(JSON.stringify(sends())).not.toContain('Private draft')
    expect(sends()[0].params.voice_context).toContain('Review the drawings.')

    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (globalThis as VoicePeer).delivered.filter(
              (r) => r.type === 'session.commentary.append' && r.delegation_id === 'job-7' && !!r.content,
            ).length,
        ),
      )
      .toBe(1)
    await expect(dialog).toContainText('Listening')
    const spoken = await page.evaluate(() =>
      (globalThis as VoicePeer).delivered.find((r) => r.type === 'session.commentary.append'),
    )
    expect(spoken?.content).toContain('Review the drawings.')
    await click(open ? 'End call and open chat' : 'End call')
    await expect(page.locator('html')).toHaveAttribute('data-live', '0')
    await expect(page.locator('#composer')).toHaveValue('Private draft stays with Jasper')
    await expect.poll(() => rest.filter((q) => q.path.endsWith('release')).length).toBe(1)
    expect(rest.find((q) => q.path === '/api/audio/voice-live/release')?.body).toEqual({ engine: 'gpt-live', release_id: 'voice-fixture' })
    const review = page.getByRole('dialog', {name: 'Review voice transcript'})
    await expect(review).toContainText('message to Jasper')
    await expect(review).toContainText('You: Review the drawings.')
    await expect(review).not.toContainText('Private draft')
    expect(sends()).toHaveLength(1)
    if (open) {
      await expect(review).toContainText('After review, open the receiving chat with Scout.')
      await review.getByRole('button', {name:'Discard'}).press('Enter')
      await expect(review).toHaveCount(0)
      await expect(page.locator('.chat-title')).toContainText('Scout')
      if (process.platform === 'darwin')
        await page.getByRole('tablist', { name: 'Open chats' }).getByRole('tab', { name: 'Jasper', exact: true }).press('Enter')
      else {
        await resize(1280, 800)
        await page.locator('.bot-button[data-profile="jasper"]').click()
      }
      await expect(page.locator('#composer')).toHaveValue('Private draft stays with Jasper')
      expect(sends()).toHaveLength(1)
      return
    }
    await page.screenshot({ path: info.outputPath('voice-record-review-light.png') })
    const send = review.getByRole('button', {name: 'Send transcript'})
    await send.evaluate((button) => {
      ;(button as HTMLButtonElement).click()
      ;(button as HTMLButtonElement).click()
    })
    await expect.poll(() => sends().length).toBe(2)
    expect(sends()[1]).toMatchObject({
      profile: 'jasper', params: { session_id: 'jasper-main', text: expect.stringContaining('[Voice chat transcript · ') },
    })
    expect(sends()[1].params.text).toContain('User: Review the drawings.')
    expect(sends()[1].params.text).not.toContain('Private draft')
    await expect(review).toHaveCount(0)
    const record = page.locator('.user-content .voice-record')
    await expect(record).toHaveCount(1)
    await record.locator('summary').press('Enter')
    await expect(record).toContainText('You: Review the drawings.')
    expect(server.threads.get('jasper-main')?.at(-1)).toMatchObject({ role: 'assistant', text: 'NO_REPLY' })
    await expect(page.getByRole('button', { name: 'Send message', exact: true })).toBeEnabled()
    await expect(page.locator('.chat')).not.toContainText('NO_REPLY')
    await expect(page.locator('#composer')).toHaveValue('Private draft stays with Jasper')
    expect(sends()).toHaveLength(2)
  } finally {
    await page.evaluate(() => (globalThis as VoicePeer).peer?.close())
    if (await dialog.isVisible()) await page.keyboard.press('Escape')
  }
})

test('a real loopback WebRTC frameless_bidi call translates greeting, mute, transcript, delegation and reply without session.*.append', async ({
  hq: { page, app, server, resize },
}) => {
  test.setTimeout(50000)
  page.setDefaultTimeout(9000)
  await jasper(page)
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBoxSync = () => 1
  })
  await resize(520, 500)
  await fakeInput(page)
  const rest = services(server, async (q) => {
    if (q.path === '/api/audio/voice-live/status')
      return { ok: true, engines: { 'gpt-live': { available: true } } }
    if (q.path === '/api/audio/voice-live/release') return { ok: true }
    if (q.path !== '/api/audio/voice-live/session' || q.profile !== 'jasper') return 404
    const sdp = await page.evaluate(async (offer) => {
      const state = globalThis as VoicePeer
      const pc = (state.peer = new RTCPeerConnection({ iceServers: [] }))
      state.delivered = []
      pc.ondatachannel = ({ channel }) => {
        state.wire = channel
        channel.onmessage = (event) => state.delivered.push(JSON.parse(event.data))
      }
      await pc.setRemoteDescription({ type: 'offer', sdp: offer })
      await pc.setLocalDescription(await pc.createAnswer())
      if (pc.iceGatheringState !== 'complete')
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 2400)
          pc.onicegatheringstatechange = () => {
            if (pc.iceGatheringState === 'complete') {
              clearTimeout(timer)
              resolve()
            }
          }
        })
      return pc.localDescription?.sdp
    }, String(q.body.sdp))
    return {
      ok: true,
      protocol: 'frameless_bidi',
      greeting: 'Welcome to the call.',
      release_id: 'voice-frameless',
      transport: { type: 'webrtc', sdp },
    }
  })
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
  await click('Settings')
  await click('Settings navigation')
  await click('Voice & microphone')
  await page.getByLabel('Voice chat engine').selectOption('gpt-live')
  await page.keyboard.press('Escape')
  await click('Start voice chat')
  const dialog = page.getByRole('dialog', { name: 'Live voice chat' })
  await dialog.getByLabel('Bot for voice requests').selectOption('scout')
  await click('Start GPT-Live')
  try {
    await expect(dialog).toContainText('Listening', { timeout: 14000 })
    await expect.poll(() => page.evaluate(() => (globalThis as VoicePeer).wire?.readyState)).toBe('open')
    await expect
      .poll(() =>
        page.evaluate(() =>
          (globalThis as VoicePeer).delivered.some(
            (r) =>
              r.type === 'session.context.append' &&
              r.channel === 'speakable' &&
              Array.isArray(r.content) &&
              (r.content as { type: string; text: string }[])[0]?.text === 'Welcome to the call.',
          ),
        ),
      )
      .toBe(true)
    await click('Mute microphone')
    await expect(dialog).toContainText('Microphone muted')
    await click('Unmute microphone')
    await page.evaluate(() => {
      const peer = globalThis as VoicePeer
      for (const event of [
        { type: 'input_transcript.added', item: { id: 'u1', text: 'Check the blueprints.' }, event_id: 'in-1' },
        { type: 'output_transcript.added', item: { id: 'a1', text: 'Checking.' }, event_id: 'out-1' },
        { type: 'delegation.created', item: { type: 'delegation', target: 'client', id: 'job-9' } },
        { type: 'delegation.created', item: { type: 'delegation', target: 'client', id: 'job-9' } },
      ])
        peer.wire.send(JSON.stringify(event))
    })
    await expect(dialog).toContainText('Review spoken request')
    const sends = () => server.calls.filter((c) => c.method === 'prompt.submit')
    expect(sends()).toHaveLength(0)
    await click('Send to Scout')
    await expect.poll(() => sends().length).toBe(1)
    expect(sends()[0]).toMatchObject({
      profile: 'scout',
      params: {
        session_id: 'scout-main',
        voice_turn: true,
        text: 'Check the blueprints.',
        surface: 'voice-live',
      },
    })
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (globalThis as VoicePeer).delivered.filter(
              (r) =>
                r.type === 'delegation.context.append' &&
                r.delegation_item_id === 'job-9' &&
                r.channel === 'speakable',
            ).length,
        ),
      )
      .toBe(1)
    await expect(dialog).toContainText('Listening')
    await click('End call')
    await expect(page.locator('html')).toHaveAttribute('data-live', '0')
    await expect.poll(() => rest.filter((q) => q.path.endsWith('release')).length).toBe(1)
    expect(rest.at(-1)?.body).toEqual({ engine: 'gpt-live', release_id: 'voice-frameless' })
    const delivered = await page.evaluate(() => (globalThis as VoicePeer).delivered)
    const types = delivered.map((r) => String(r.type))
    for (const forbidden of [
      'session.instructions.append',
      'session.commentary.append',
      'session.thinking.append',
      'session.input_audio.mute',
      'session.input_audio.unmute',
    ])
      expect(types).not.toContain(forbidden)
    expect(types).toContain('input_audio.pause')
    expect(types).toContain('input_audio.resume')
    expect(types).toContain('session.close')
    expect(
      delivered.some(
        (r) =>
          r.type === 'session.context.append' &&
          r.channel === 'commentary' &&
          Array.isArray(r.content) &&
          (r.content as { type: string; text: string }[])[0]?.text === 'Stop speaking now and listen to the user.',
      ),
    ).toBe(true)
    const reply = delivered.find(
      (r) => r.type === 'delegation.context.append' && r.delegation_item_id === 'job-9',
    )
    expect(reply?.channel).toBe('speakable')
    expect(
      Array.isArray(reply?.content) &&
        (reply.content as { type: string; text: string }[])[0]?.type === 'input_text' &&
        (reply.content as { type: string; text: string }[])[0]?.text.includes('Check the blueprints.'),
    ).toBe(true)
  } finally {
    await page.evaluate(() => (globalThis as VoicePeer).peer?.close())
    if (await dialog.isVisible()) await page.keyboard.press('Escape')
  }
})
