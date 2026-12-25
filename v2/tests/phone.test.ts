import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Phone } from '../electron/phone'
import { samplehost, phoneID, phoneWebhook } from '../electron/samplehost'
import { record } from '../src/shared/identity'
import { phoneProposal, phoneResult, phoneNumber, type PhoneChoices } from '../src/shared/phone'
import { cardsFor } from '../src/shared/chatCards'
import { allowsRead } from '../src/shared/readOnly'
import { PhoneFixture, testPhoneKey, bodyOf } from './support/samplehost'
const profile = 'jasper',
  scope = { profile, sid: 'chat-one' }
const choices: PhoneChoices = {
  number: 'line1',
  assistant: 'asst1',
  connection: 'app1',
  recording: false,
  owner: 'Jordan',
  questionURL: 'https://orders.example.org/private-question',
}
const plan = {
  name: 'Studio',
  purpose: 'Ask about next week’s appointments.',
  voicemail: false,
  recording: false,
  to: '+1 212 555 0142',
}

async function example(ready = true) {
  const service = new PhoneFixture()
  const state = { approvals: 0, writable: true, fail: false, home: 'first', disk: '' }
  const open = () =>
    new Phone(
      {
        check: () => {},
        read: () => (state.disk ? JSON.parse(state.disk) : undefined),
        write: (v) => {
          state.disk = JSON.stringify(v)
        },
      },
      (name) => name + state.home,
      async () => {
        state.approvals++
        if (state.fail) throw Error('Cancelled')
      },
      async () => {},
      () => state.writable,
      (key) => new samplehost(key, service.fetch),
    )
  const phone = open()
  const response = await phone.run({ profile, action: 'connect', key: testPhoneKey })
  assert.ok(!JSON.stringify(response).includes(testPhoneKey))
  if (ready) {
    const review = await phone.run({ profile, action: 'prepare', choices })
    assert.ok(!JSON.stringify(review).includes('private-question'))
    await phone.run({ profile, action: 'apply', token: review.review!.token })
  }
  const review = async () => (await phone.run({ ...scope, action: 'review', plan })).review!.token
  const dial = async (token = undefined as string | undefined) =>
    (await phone.run({ ...scope, action: 'dial', token: token ?? (await review()) })).call!
  return { service, phone, open, state, review, dial }
}
test('Phone proposals require a specific destination and purpose, and never grant dial permission', () => {
  for (const to of ['+12125550142', '%2B12125550142']) {
    const proposal = phoneProposal('hermes://phone-call?to=' + to + '&goal=Ask%20nicely&voicemail=leave')
    assert.equal(proposal?.to, '+12125550142')
    assert.equal(proposal?.voicemail, true)
  }
  assert.equal(phoneNumber('(212) 555-0142', '+12125550100'), '+12125550142')
  for (const href of [
    'https://phone-call?to=+12125550142&goal=Ask',
    'hermes://phone-call?to=911&goal=No',
    'hermes://phone-call?to=%2B12125550142&to=%2B12125550143&goal=No',
    'hermes://phone-call?to=%2B12125550142&goal=',
  ]) {
    assert.equal(phoneProposal(href), undefined)
  }
  for (const raw of [
    'https://127.0.0.1',
    'http://x.example.org',
    'https://user@a.example.org',
    'https://a.example.org/#secret',
  ])
    assert.throws(() => phoneWebhook(raw))
  for (const id of ['..', 'a?secret', '.#', '/v2/calls', 'a%2Fb']) assert.equal(phoneID(id), false)
  for (const action of ['dial', 'apply', 'intervene', 'connect', 'forget', 'acknowledge'])
    assert.equal(allowsRead('phone', { action }), false)
  assert.ok(allowsRead('phone', { action: 'hangup' }))
})
test('Recording and routing repair are reviewed, preserve assistant settings and recheck the selected resources', async () => {
  const { service, phone, state } = await example(false)
  service.line.connection_id = 'legacy'
  service.app.active = false
  const changes = { ...choices, recording: true, repair: true, outbound: 'out1' }
  const review = async () => (await phone.run({ profile, action: 'prepare', choices: changes })).review!
  const first = await review()
  assert.match(first.items.join(' '), /incoming call routing/)
  assert.match(first.items.join(' '), /everywhere/)
  assert.equal(service.changes.length, 0)
  service.assistant.name = 'Renamed'
  await assert.rejects(phone.run({ profile, action: 'apply', token: first.token }), /review/i)
  assert.equal(service.changes.length, 0)
  const second = await review()
  service.balance--
  const result = await phone.run({ profile, action: 'apply', token: second.token })
  assert.equal(result.setup?.recording, true)
  assert.equal(service.assistant.telephony_settings.recording_settings.channels, 'dual')
  assert.deepEqual(
    service.changes.map((c) => [c.path, c.method]),
    [
      ['call_control_applications/app1', 'PATCH'],
      ['ai/assistants/asst1', 'POST'],
      ['phone_numbers/line1', 'PATCH'],
    ],
  )
  assert.ok(service.changes.every((c) => c.command))
  assert.equal(state.approvals, 3)
  assert.ok((await phone.run({ profile, action: 'refresh' })).checks!.every((c) => c.ok))
  assert.equal(service.count, 0)
})
test('Creating a phone setup keeps the country limited and verifies every resource before relinking', async () => {
  const { phone, service } = await example(false)
  service.line.connection_id = 'legacy'
  const request = {
    ...choices,
    assistant: 'new',
    connection: 'new',
    webhook: 'https://voice.example.org/events',
    outbound: 'new',
    country: 'CA',
  }
  const review = (await phone.run({ profile, action: 'prepare', choices: request })).review!
  await phone.run({ profile, action: 'apply', token: review.token })
  assert.deepEqual(bodyOf(service, 'outbound_voice_profiles').whitelisted_destinations, ['CA'])
  assert.equal(bodyOf(service, 'call_control_applications').webhook_event_url, request.webhook)
  assert.deepEqual(bodyOf(service, 'ai/assistants').enabled_features, ['telephony'])
  assert.equal(service.changes.at(-1)?.path, 'phone_numbers/line1')
  await assert.rejects(phone.run({ profile, action: 'apply', token: review.token }), /review/i)
})
test('One-use dial reviews bind the device, owner, chat, assistant and latest recording decision', async () => {
  const { service, phone, state, review, dial } = await example()
  const token = await review()
  await assert.rejects(phone.run({ ...scope, sid: 'chat-two', action: 'dial', token }), /review/i)
  await assert.rejects(dial(token), /review/i)
  const changed = await review()
  service.assistant.telephony_settings.recording_settings.enabled = true
  await assert.rejects(dial(changed), /recording/)
  service.assistant.telephony_settings.recording_settings.enabled = false
  const other = await review()
  state.home = 'second'
  await assert.rejects(dial(other), /review/i)
  state.home = 'first'
  state.fail = true
  await assert.rejects(dial(), /Cancelled/)
  state.fail = false
  assert.equal(service.count, 0)
  const one = await review()
  const results = await Promise.allSettled([dial(one), dial(one)])
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
  assert.equal(service.count, 1)
  assert.equal(bodyOf(service, 'calls').to, '+12125550142')
  assert.match(String(record(bodyOf(service, 'calls').assistant).instructions), /hang up without leaving/)
  await assert.rejects(phone.run({ profile, action: 'disconnect' }), /current call/)
  await assert.rejects(review(), /current call/)
})
test('An encrypted record resumes the correct chat, answers duplicate questions once and keeps the result local', async () => {
  const { open, dial, service, state } = await example()
  const call = await dial(),
    id = call.id
  const phone = open()
  assert.equal(call.state, 'ringing')
  for (const other of [
    { profile: 'scout', sid: scope.sid },
    { profile, sid: 'different' },
  ]) {
    assert.deepEqual((await phone.run({ ...other, action: 'history' })).calls, [])
    await assert.rejects(phone.run({ ...other, action: 'hangup', id }), /original chat/)
  }
  const check = () => phone.run({ ...scope, action: 'check', id })
  const live = await check()
  assert.equal(live.call?.state, 'talking')
  assert.equal(live.call?.transcript[1].text, 'Good afternoon.')
  for (const hidden of [testPhoneKey, 'control-id', 'private-leg', 'private-question', 'http_status'])
    assert.ok(!JSON.stringify(live).includes(hidden))
  const question = live.call?.question?.id
  assert.ok(question)
  const answer = { ...scope, action: 'intervene' as const, id, text: 'Monday', question }
  await phone.run(answer)
  const sent = service.changes.at(-1)!.body.messages as Record<string, string>[]
  assert.deepEqual(
    sent.map((m) => m.role),
    ['tool', 'tool', 'system'],
  )
  await assert.rejects(phone.run(answer), /answered/)
  assert.equal((await check()).call?.question, undefined)
  await phone.run({ ...scope, action: 'intervene', id, text: 'Ask about parking too.' })
  state.writable = false
  const ending = await phone.run({ ...scope, action: 'hangup', id })
  assert.equal(ending.call?.state, 'ending')
  const end = (await check()).call!
  assert.equal(end.duration, 37)
  assert.equal(end.state, 'finished')
  assert.equal(end.summary, 'The shop has a Monday opening.')
  assert.doesNotMatch(phoneResult(end), /parking/)
  assert.match(phoneResult(end, true), /parking/)
  for (const includeTranscript of [false, true]) {
    const cards = cardsFor({
      id: 'row:call-' + includeTranscript,
      role: 'user',
      text: phoneResult(end, includeTranscript),
      time: Date.now(),
    })
    assert.equal(cards.length, 1)
    assert.equal(cards[0].kind, 'call')
    assert.equal(cards[0].title, end.name || end.to)
    assert.equal(cards[0].body, end.summary)
    assert.ok(cards[0].details?.includes(end.purpose))
  }
  assert.equal(service.count, 1)
  state.writable = true
  await phone.run({ profile, action: 'disconnect' })
  assert.ok(!state.disk.includes(testPhoneKey))
  assert.deepEqual((await open().run({ ...scope, action: 'history' })).calls, [
    // Its result was still waiting, and the next account must not send it.
    { ...JSON.parse(JSON.stringify(end)), result: 'off' },
  ])
  await phone.run({ profile, action: 'forget' })
  assert.ok(!state.disk.includes('Good afternoon'))
})
test('An ambiguous provider answer or shutdown while dialing requires acknowledgement and never redials', async () => {
  const { service, open, dial, state } = await example()
  service.unknown = true
  const call = await dial()
  assert.equal(call.state, 'uncertain')
  const interrupted = JSON.parse(state.disk)
  interrupted.records[0].call.state = 'dialing'
  state.disk = JSON.stringify(interrupted)
  const resumed = open()
  const status = await resumed.run({ ...scope, action: 'history' })
  assert.equal(status.calls![0].state, 'uncertain')
  await assert.rejects(resumed.run({ ...scope, action: 'review', plan }), /current call/)
  await resumed.run({ ...scope, action: 'acknowledge', id: call.id })
  assert.equal(service.count, 1)
  service.unknown = false
  service.denied = true
  const declined = await dial()
  assert.equal(declined.state, 'failed')
  assert.match(declined.detail!, /balance/)
  assert.ok(!JSON.stringify(declined).includes(testPhoneKey))
})
test('Busy, declined, voicemail and no answer use the correct leg and ignore a foreign conversation', async () => {
  for (const [cause, expected] of [
    ['user_busy', 'busy'],
    ['call_rejected', 'declined'],
    ['no_answer', 'missed'],
    ['normal_clearing', 'voicemail'],
  ]) {
    const { service, dial, phone } = await example()
    const call = await dial()
    service.linked = 'another-call'
    service.alive = false
    service.events = [
      {
        name: 'call.hangup',
        occurred_at: '2026-11-21 12:36:59',
        payload: { payload: { hangup_cause: cause } },
      },
      {
        name: 'call.answered',
        occurred_at: '2026-11-21 12:36:51',
        payload: { payload: { call_leg_id: 'another-leg' } },
      },
    ]
    if (expected === 'voicemail')
      service.events.push({
        name: 'call.machine.premium.detection.ended',
        occurred_at: '2026-11-21 12:36:51',
        payload: { payload: { result: 'machine' } },
      })
    const result = await phone.run({ ...scope, action: 'check', id: call.id })
    assert.equal(result.call?.state, expected)
    assert.deepEqual(result.call?.transcript, [])
  }
})

test('samplehost receives only the names and excerpt approved in this call review, without retaining the excerpt', async () => {
  for (const approved of [false,true]) {
    const {phone,service,state,dial} = await example()
    const extra = { botName:'Jasper', calleeName:'Unreviewed', chatContext:'Use the green room.',
      shareNames:approved, shareContext:approved }
    const result = await phone.run({...scope,action:'review',plan:{...plan,...extra}})
    assert.equal(result.review!.items.join('\n').includes(extra.chatContext),approved)
    await dial(result.review!.token)
    const instructions = String(record(bodyOf(service,'calls').assistant).instructions)
    for (const value of [plan.name, extra.botName, extra.chatContext])
      assert.equal(instructions.includes(value),approved)
    assert.ok(!instructions.includes(extra.calleeName))
    assert.ok(!state.disk.includes(extra.chatContext))
  }
})

test('realtime model setup warns at both reviews without placing a call', async () => {
  const { phone, service } = await example(false)
  service.assistant.model = 'gpt-realtime'
  const setup = (await phone.run({ profile, action: 'prepare', choices })).review!
  assert.match(setup.items.join(' '), /Realtime models/)
  await phone.run({ profile, action: 'apply', token: setup.token })
  const call = (await phone.run({ ...scope, action: 'review', plan })).review!
  assert.match(call.items.join(' '), /Realtime models/)
  assert.equal(service.count, 0)
})

test('end while dialing waits for the matching call handle and never redials', async () => {
  const { phone, service, dial } = await example()
  const fetch = service.fetch
  let resume!: () => void, started!: () => void
  const sent = new Promise<void>(resolve => { started = resolve })
  const pending = new Promise<void>(resolve => { resume = resolve })
  service.fetch = async (url, init) => {
    if (String(url).endsWith('/calls')) { started(); await pending }
    return fetch(url, init)
  }
  const result = dial()
  await sent
  const row = (await phone.run({ ...scope, action: 'history' })).calls![0]
  assert.equal(row.state, 'dialing')
  for (let i = 0; i < 2; i++) await phone.run({ ...scope, action: 'hangup', id: row.id })
  resume()
  await result
  assert.equal(service.alive, false)
  assert.equal(service.count, 1)
})

test('assistant tuning is reviewed and applied independently from dialing and recording', async () => {
  const { service, phone } = await example()
  const review = await phone.run({ profile, action: 'prepare', choices: { ...choices, optimize: true } })
  assert.match(review.review!.items.join(' '), /Optimize this shared assistant/)
  assert.equal(Reflect.get(service.assistant,'transcription'), undefined)
  await phone.run({ profile, action: 'apply', token: review.review!.token })
  assert.equal(Reflect.get(service.assistant,'transcription').model, 'deepgram/flux')
  assert.deepEqual(service.assistant.telephony_settings.recording_settings, { enabled:false, channels:'dual' })
  assert.equal(service.count, 0)
})

test('each failed setup check says what puts it right, and a passed one asks for nothing', async () => {
  const { service, phone } = await example(true)
  const failed = async () => Object.fromEntries((await phone.run({ profile, action: 'refresh' })).checks!.filter((c) => !c.ok).map((c) => [c.label, c.fix]))
  assert.deepEqual(await failed(), {})
  service.line.connection_id = 'legacy'
  service.app.active = false
  service.assistant.telephony_settings.recording_settings.enabled = !service.assistant.telephony_settings.recording_settings.enabled
  assert.deepEqual(await failed(), {
    'Number linked to the selected voice connection': 'link',
    'Active connection with HTTPS events': 'connection',
    'Recording matches this Mac': 'recording',
  })
  service.assistant.enabled_features = []
  service.outbound.enabled = false
  const broken = await phone.run({ profile, action: 'refresh' })
  assert.equal(broken.checks!.find((c) => c.label === 'Compatible phone assistant')?.fix, 'portal')
  assert.equal(broken.checks!.find((c) => c.label === 'Recording matches this Mac')?.fix, 'assistant')
  assert.equal(broken.checks!.find((c) => c.label === 'Active outbound voice profile')?.fix, 'connection')
  assert.ok(broken.checks!.filter((c) => !c.ok).every((c) => c.hint && c.fix))
  assert.equal(service.changes.filter((c) => c.path !== 'phone_numbers/line1').length, service.changes.length)
})

test('a check that cannot be read is no fault, and settings that work can still be tuned', async () => {
  const { service, phone } = await example(true)
  const checks = async () => (await phone.run({ profile, action: 'refresh' })).checks!
  service.respond = (path) => /^(phone_numbers\/line1|call_control_applications\/app1|ai\/assistants\/asst1)$/.test(path)
    ? Response.json({}, { status: 429 }) : undefined
  const unread = (await checks()).filter((c) => !c.ok)
  assert.equal(unread.length, 6)
  assert.ok(unread.every((c) => c.unknown && !c.fix && c.hint === 'Couldn’t check this right now. Try again.'))
  service.respond = (path) => path === 'ai/assistants/asst1' ? Response.json({}, { status: 404 }) : undefined
  assert.deepEqual((await checks()).filter((c) => !c.ok).map((c) => [c.label, c.fix, c.unknown]),
    [['Compatible phone assistant', 'assistant', undefined], ['Recording matches this Mac', 'assistant', undefined]])
  service.respond = undefined
  service.assistant.telephony_settings.noise_suppression = 'other'
  assert.deepEqual((await checks()).filter((c) => c.fix && c.ok).map((c) => [c.label, c.fix])
    .filter(([label]) => label === 'Assistant call settings'), [['Assistant call settings', 'optimize']])
})

test('A call that asks something tells the app once, and again when the question is settled', async () => {
  const service = new PhoneFixture()
  const told: (string | undefined)[] = []
  let disk = ''
  const phone = new Phone(
    { check: () => {}, read: () => (disk ? JSON.parse(disk) : undefined), write: (v) => { disk = JSON.stringify(v) } },
    (name) => name + 'first', async () => {}, async () => {}, () => true, (key) => new samplehost(key, service.fetch),
    (call) => told.push(call.question?.id && 'asks'),
  )
  await phone.run({ profile, action: 'connect', key: testPhoneKey })
  const setup = await phone.run({ profile, action: 'prepare', choices })
  await phone.run({ profile, action: 'apply', token: setup.review!.token })
  const review = await phone.run({ ...scope, action: 'review', plan })
  const id = (await phone.run({ ...scope, action: 'dial', token: review.review!.token })).call!.id
  const live = await phone.run({ ...scope, action: 'check', id })
  const question = live.call?.question?.id
  assert.ok(question)
  await phone.run({ ...scope, action: 'check', id })
  assert.deepEqual(told, ['asks'])
  await phone.run({ ...scope, action: 'intervene', id, text: 'Monday', question })
  await phone.run({ ...scope, action: 'check', id })
  assert.deepEqual(told, ['asks', undefined])
})
