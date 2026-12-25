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
  // Settings reads which engines and speech services this Bot can use. Opening the call must add nothing to that.
  for (const path of ['/api/tools/toolsets/stt/config', '/api/audio/voice-live/status'])
    await expect.poll(() => rest.some((q) => q.path === path)).toBe(true)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'Settings', exact: true })).toBeHidden()
  rest.length = 0
  await page.locator('#composer').fill('Private draft stays with Jasper')
  await click('Composer actions')
  await page.getByRole('menuitem', { name: 'Start voice chat', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Live voice chat' })
  await dialog.getByLabel('Bot for voice requests').selectOption('scout')
  await expect(dialog).toContainText('Provider charges may apply')
  // The startup update check may finish while this dialog opens. It carries
  // no call data, and Settings only reads the voices it shows and which
  // engines the gateway can run. Bot rows look for the shared browser add-on
  // under its new and old names, and About names the version the gateway runs. Even voice
  // discovery must wait until Start is pressed.
  for (const call of rest) {
    expect(call.method).toBe('GET')
    // Bot info asks once whether this gateway can choose a browser profile.
    if (/^\/api\/plugins\/(hermes-hq|dispatch)-browser\/health$/.test(call.path)) continue
    expect(['/api/hermes/update/check', '/api/status', '/api/config', '/api/audio/voice-live/status', '/api/plugins/hermes-hq-push/status', '/api/plugins/hermes-hq-gbrain/status']).toContain(call.path)
    expect(call.body).toEqual({})
    // Settings also reads which transcription and voice call choices were changed, without the defaults.
    if (call.path === '/api/config') expect([...call.query.keys()].filter((key) => key !== 'include_defaults')).toEqual(['profile'])
    else if (call.path === '/api/audio/voice-live/status') expect(call.query.get('profile') ?? call.profile).toBeTruthy()
    else {
      expect(['default', 'jasper']).toContain(call.profile)
      // The add-on checks may name the Bot they are for.
      expect(['', 'profile=' + call.profile]).toContain(call.query.toString())
    }
  }
  await page.screenshot({ path: info.outputPath('review.png') })
  const reviewAfter = dialog.getByRole('switch', {name: 'Review transcript after call'})
  await expect(reviewAfter).toHaveAttribute('aria-checked', 'false')
  await reviewAfter.click()
  await expect(reviewAfter).toHaveAttribute('aria-checked', 'true')
  await click('Start GPT-Live')
  await click('Open call')
  try {
    await expect(dialog).toContainText('Listening', { timeout: 14000 })
    await expect.poll(() => page.evaluate(() => (globalThis as VoicePeer).wire?.readyState)).toBe('open')
    expect(JSON.stringify(rest.find((q) => q.path.endsWith('/session'))?.body.history)).not.toContain('Private draft')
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
  await click('Open call')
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

for (const inChat of [false, true]) test(inChat
  ? 'a live call announces a card that needs the chat and takes no spoken answer'
  : 'a live call asks for an approval once and a spoken yes allows it once', async ({
  hq: { page, app, server },
}, info) => {
  test.setTimeout(60000)
  page.setDefaultTimeout(9000)
  await jasper(page)
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBoxSync = () => 1
  })
  await fakeInput(page)
  services(server, async (q) => {
    if (q.path === '/api/audio/voice-live/status')
      return { ok: true, engines: { 'gpt-live': { available: true } } }
    if (q.path === '/api/audio/voice-live/release') return { ok: true }
    if (q.path !== '/api/audio/voice-live/session') return 404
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
    return { ok: true, release_id: 'voice-approval', transport: { type: 'webrtc', sdp } }
  })
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
  const send = (...events: Record<string, unknown>[]) => page.evaluate((events) => {
    for (const event of events) (globalThis as VoicePeer).wire.send(JSON.stringify(event))
  }, events)
  const heard = (text: string) => page.evaluate((text) => (globalThis as VoicePeer).delivered
    .filter((r) => r.type === 'session.commentary.append' && String(r.content).includes(text)).length, text)
  const calls = (method: string) => server.calls.filter((c) => c.method === method)
  await click('Settings')
  await click('Voice & microphone')
  await page.getByLabel('Voice chat engine').selectOption('gpt-live')
  await page.keyboard.press('Escape')
  await click('Start voice chat')
  const dialog = page.getByRole('dialog', { name: 'Live voice chat' })
  await click('Start GPT-Live')
  await click('Open call')
  try {
    await expect(dialog).toContainText('Listening', { timeout: 14000 })
    await expect.poll(() => page.evaluate(() => (globalThis as VoicePeer).wire?.readyState)).toBe('open')
    await send(
      { type: 'session.input_transcript.delta', delta: inChat ? 'hold the plan' : 'approval demo' },
      { type: 'session.delegation.created', delegation: { id: 'job-1' } },
    )
    // A request for the chat the call started in is sent without a review.
    await expect.poll(() => calls('prompt.submit').length).toBe(1)
    if (inChat) {
      server.send('jasper', 'jasper-main', 'approval.request', {
        prompt_id: 'jobs', approval_kind: 'schedule', description: 'Two new jobs.', choices: ['once', 'always', 'deny'],
        jobs: [{ index: 1, name: 'Morning brief', summary: 'daily' }, { index: 2, name: 'Plants', summary: 'weekly' }],
      })
      await expect.poll(() => heard('I need your approval in the chat.')).toBe(1)
      await expect(dialog).toContainText('Waiting for you in the chat')
      await send({ type: 'session.output_transcript.delta', delta: 'I need your approval in the chat.' })
      await page.waitForTimeout(1000)
      await send({ type: 'session.input_transcript.delta', delta: 'Yes, go ahead.' })
      await page.waitForTimeout(2500)
      expect(calls('approval.respond')).toHaveLength(0)
      expect(await heard('I need your approval in the chat.')).toBe(1)
      await page.screenshot({ path: info.outputPath('approval-in-chat.png') })
      return
    }
    const question = 'Hermes wants to Read the sample notes. Should it go ahead? Say yes or no.'
    await expect.poll(() => heard(question)).toBe(1)
    await expect(dialog.getByRole('group', { name: 'Hermes request' })).toContainText('Read the sample notes?')
    // Words before the question was heard decide nothing.
    await send({ type: 'session.input_transcript.delta', delta: 'Okay.' })
    // The voice never said the question, so it is asked once more.
    await expect.poll(() => heard(question), { timeout: 9000 }).toBe(2)
    expect(calls('approval.respond')).toHaveLength(0)
    await send({ type: 'session.output_transcript.delta', delta: question })
    await expect(dialog).toContainText('Listening for your answer…')
    await page.screenshot({ path: info.outputPath('approval-asked.png') })
    // This call never says that someone began to speak, so words this soon after the voice can be its own.
    await page.waitForTimeout(1500)
    await send(
      { type: 'session.input_transcript.delta', delta: 'Yes, go ahead.' },
      { type: 'session.delegation.created', delegation: { id: 'job-2' } },
    )
    await expect.poll(() => calls('approval.respond').length, { timeout: 9000 }).toBe(1)
    expect(calls('approval.respond')[0].params).toMatchObject({ prompt_id: 'p1', choice: 'once' })
    await expect.poll(() => heard('Allowed once.')).toBe(1)
    await expect.poll(() => heard('Decision received.')).toBe(1)
    await expect(dialog).toContainText('Listening')
    // A second yes for the card that is gone is not a new request.
    await send(
      { type: 'session.input_transcript.delta', delta: 'Yes.' },
      { type: 'session.delegation.created', delegation: { id: 'job-3' } },
    )
    await expect.poll(() => heard('No request was sent.'), { timeout: 9000 }).toBe(1)
    await expect(dialog.getByText('Review spoken request')).toHaveCount(0)
    expect(calls('prompt.submit')).toHaveLength(1)
    expect(calls('approval.respond')).toHaveLength(1)
    expect(await heard(question)).toBe(2)
  } finally {
    await page.evaluate(() => (globalThis as VoicePeer).peer?.close())
    if (await dialog.isVisible()) await page.keyboard.press('Escape')
  }
})
