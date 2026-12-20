import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { Phone, assertPhoneIdle } from '../electron/phone'
import { phoneTranscript, type StoredCall } from '../electron/phoneCall'
import type { PhoneAccount } from '../electron/phoneSetup'
import { callSeconds, ringSeconds, samplehost } from '../electron/samplehost'
import { record } from '../src/shared/identity'
import {
  phoneProposal,
  phoneResult,
  type PhoneChoices,
  type PhoneInput,
  type PhonePlan,
} from '../src/shared/phone'
import { bodyOf, PhoneFixture, testPhoneKey } from './support/samplehost'

const profile = 'jasper'
const scope = { profile, sid: 'studio-01' }
const choices: PhoneChoices = {
  number: 'line1',
  assistant: 'asst1',
  connection: 'app1',
  recording: false,
  owner: 'Jordan',
  questionURL: 'https://orders.example.org/private-question',
}
const plan: PhonePlan = {
  name: 'Studio',
  to: '(212) 555-0142',
  purpose: 'Ask about Thursday.',
  voicemail: false,
  recording: false,
}
const error = (status: number, code = '') =>
  Response.json({ errors: [{ code, detail: testPhoneKey }] }, { status })
const ok = (data: unknown) => Response.json({ data })
const event = (name: string, payload = {}, ms = 0) => ({
  name,
  occurred_at: new Date(Date.now() - ms).toISOString(),
  payload: { event_type: name, payload },
})
const question = (id: string, text: string, choices = ['Yes', 'No']) => ({
  role: 'assistant',
  tool_calls: [
    { id, function: { name: 'ask_owner', arguments: JSON.stringify({ question: text, choices }) } },
  ],
})
function deferred() {
  let done!: () => void
  const promise = new Promise<void>((resolve) => {
    done = resolve
  })
  return { promise, done }
}

// Reopen the same serialized device record without carrying over timers, tokens or live objects.
function fixture() {
  const service = new PhoneFixture()
  const state = {
    writable: true,
    root: 'first',
    approvals: 0,
    approve: async () => {},
    failWrite: false,
    disk: { records: [] } as { records: StoredCall[]; account?: PhoneAccount },
  }
  const open = () =>
    new Phone(
      {
        check: () => {},
        read: () => structuredClone(state.disk),
        write: (data) => {
          if (state.failWrite) throw Error('Locked storage')
          state.disk = JSON.parse(JSON.stringify(data))
        },
      },
      (name) => name + state.root,
      async () => {
        state.approvals++
        await state.approve()
      },
      async () => {},
      () => state.writable,
      (key) => new samplehost(key, service.fetch),
    )
  const phone = open()
  const connect = () => phone.run({ profile, action: 'connect', key: testPhoneKey })
  const prepare = async (selected = choices) =>
    (await phone.run({ profile, action: 'prepare', choices: selected })).review!
  const apply = (token: string) => phone.run({ profile, action: 'apply', token })
  const setup = async (selected = choices) => {
    await connect()
    return apply((await prepare(selected)).token)
  }
  const review = async (details = plan) =>
    (await phone.run({ ...scope, action: 'review', plan: details })).review!
  const dial = async (token?: string) =>
    (await phone.run({ ...scope, action: 'dial', token: token ?? (await review()).token })).call!
  const check = async (id: string, device = phone) =>
    (await device.run({ ...scope, action: 'check', id })).call!
  const hangups = () => service.changes.filter((c) => c.path.endsWith('/hangup'))
  const messages = () => service.changes.filter((c) => c.path.endsWith('/ai_assistant_add_messages'))
  return {
    phone,
    service,
    state,
    open,
    connect,
    setup,
    prepare,
    apply,
    review,
    dial,
    check,
    hangups,
    messages,
  }
}

test('An interrupted account inventory never offers a partially verified key or writes to the provider', async () => {
  for (const missing of [
    'phone_numbers',
    'ai/assistants',
    'outbound_voice_profiles',
    'call_control_applications',
  ]) {
    const f = fixture()
    f.service.respond = (path) => (path === missing ? error(403) : undefined)
    await assert.rejects(f.connect(), /permissions/)
    assert.equal(f.state.disk.account, undefined)
    assert.deepEqual(f.service.changes, [])
  }
  const f = fixture()
  f.service.respond = (path, _method, url) => {
    if (path === 'phone_numbers') {
      const page = url.searchParams.get('page[number]')
      return Response.json({
        data: [
          {
            ...f.service.line,
            id: 'n' + page,
            status: page === '1' ? 'pending' : 'active',
            country_iso_alpha2: 'ca',
            phone_number: '+1 (416) 555-0101',
          },
        ],
        meta: { total_pages: 2 },
      })
    }
  }
  assert.deepEqual((await f.connect()).directory?.numbers, [
    { id: 'n2', country: 'CA', name: '+14165550101', connection: 'app1' },
  ])
})

test('An empty intermediate inventory page or a disabled outbound profile cannot certify a setup', async () => {
  const incomplete = fixture()
  incomplete.service.respond = (path) =>
    path === 'phone_numbers' ? Response.json({ data: [], meta: { total_pages: 2 } }) : undefined
  await assert.rejects(incomplete.connect(), /list|refresh/i)
  assert.equal(incomplete.state.disk.account, undefined)
  for (const enabled of [false, undefined, 'false']) {
    const f = fixture()
    await f.connect()
    f.service.respond = (path) =>
      path === 'outbound_voice_profiles/out1' ? ok({ ...f.service.outbound, enabled }) : undefined
    await assert.rejects(f.prepare(), /outbound/i)
    assert.deepEqual(f.service.changes, [])
  }
})

test('Repair reads the chosen outbound profile before any shared connection changes', async () => {
  const f = fixture()
  f.service.app.active = false
  await f.connect()
  const selected = { ...choices, repair: true, outbound: 'out1' }
  const review = await f.prepare(selected)
  f.service.respond = (path) =>
    path === 'outbound_voice_profiles/out1'
      ? ok({ ...f.service.outbound, whitelisted_destinations: ['GB'] })
      : undefined
  await assert.rejects(f.apply(review.token), /review|refresh|changed/i)
  assert.deepEqual(f.service.changes, [])
  assert.equal(f.state.disk.account?.setup, undefined)
})

test('A checked account cannot silently replace the reviewed assistant, voice settings or webhook', async () => {
  const f = fixture()
  await f.setup()
  const first = await f.review()
  f.service.assistant.model = 'another-model'
  await assert.rejects(f.dial(first.token), /review/i)
  const second = await f.review()
  f.service.app.webhook_event_url = 'https://voice.example.org/other-token'
  await assert.rejects(f.dial(second.token), /review/i)
  f.service.assistant.name = 'Renamed'
  const status = await f.phone.run({ profile, action: 'refresh' })
  assert.ok(status.checks?.some((check) => !check.ok))
  assert.equal(f.service.count, 0)
})

test('Proposal aliases, formatting and edits cannot hide or contradict the reviewed recipient', () => {
  const href = 'hermes://phone-call?to=%2B12125550142&goal=Ask'
  for (const extra of [
    '&TO=+12125550143',
    '&%54o=12125550142',
    '&goal=Again',
    '&name=A&NAME=B',
    '&voicemail=leave&Voicemail=hangup',
    '&self=1&calling_owner=0',
    '&name=Studio%E2%80%AE321',
    '&greeting=One&greeting=Two',
    '&name=Test%0DName',
    '#',
    '&name=studio%ZZ',
  ]) {
    assert.equal(phoneProposal(href + extra), undefined, extra)
  }
  for (const to of ['12125550142', '%2012125550142', '+12125550142', '%2B12125550142']) {
    const approved = phoneProposal(
      'hermeshq://phone-call?TO=' + to + '&Goal=Check%20in&self=1&greeting=Good%20day',
    )
    assert.equal(approved?.to, '+12125550142')
    assert.equal(approved?.purpose, 'Check in')
  }
  for (const to of ['+4420794609', '%2B4420794609'])
    assert.equal(
      phoneProposal('hermes://phone-call?to=' + to + '&goal=Ask', '+12125550100')?.to,
      '+4420794609',
    )
  assert.equal(phoneProposal('hermes://phone-call?to=%202125550142&goal=Ask'), undefined)
})

test('The dial uses the normalized reviewed number, full opening line, owner, voicemail and time limits', async () => {
  const f = fixture()
  f.service.line.phone_number = '+1 (212) 555-0100'
  await f.setup({ ...choices, recording: true })
  const proposal = phoneProposal(
    'hermes://phone-call?to=+12125550142&goal=Ask%20about%20Thursday&name=Studio&voicemail=leave&greeting=Is%20the%20studio%20open%3F',
  )!
  const review = await f.review({ ...proposal, recording: true })
  const call = await f.dial(review.token)
  const body = bodyOf(f.service, 'calls')
  const assistant = record(body.assistant)
  assert.equal(body.to, '+12125550142')
  assert.equal(body.from, '+12125550100')
  assert.equal(body.command_id, call.id)
  assert.equal(body.timeout_secs, 45)
  assert.equal(body.time_limit_secs, 1800)
  assert.equal(assistant.id, choices.assistant)
  assert.match(String(assistant.greeting), /AI assistant.*Jordan.*being recorded.*Is the studio open\?/)
  assert.ok(review.items.some((item) => item.includes(String(assistant.greeting))))
  assert.match(String(assistant.instructions), /Ask about Thursday/)
  assert.match(String(assistant.instructions), /leave a brief message/)
  assert.match(review.items.join(' '), /US, CA/)
  assert.ok(!JSON.stringify(review).includes('private-question'))
})

test('Invalid, missing-chat, canceled and expired reviews cannot reach the dial or a new device prompt', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const f = fixture()
  await f.setup()
  const approvals = f.state.approvals
  let reads = 0
  f.service.respond = () => {
    reads++
    return undefined
  }
  for (const patch of [
    { to: f.service.line.phone_number },
    { purpose: ' ' },
    { purpose: 'x'.repeat(2001) },
    { name: 'Studio\u202e321' },
    { purpose: 'api_key=synthetic' },
    { greeting: 'x'.repeat(361) },
  ]) {
    await assert.rejects(f.review({ ...plan, ...patch }))
  }
  await assert.rejects(f.phone.run({ profile, action: 'review', plan } as PhoneInput), /saved chat/i)
  assert.equal(reads, 0)
  const first = await f.review()
  await f.phone.run({ profile, action: 'cancel', token: first.token })
  await assert.rejects(f.dial(first.token), /review/)
  const second = await f.review()
  t.mock.timers.tick(120001)
  await assert.rejects(f.dial(second.token), /review/)
  assert.equal(f.state.approvals, approvals)
  assert.equal(f.service.count, 0)
})

test('Cancel during device approval invalidates that review without a late dial', async () => {
  const f = fixture()
  await f.setup()
  const review = await f.review()
  const approving = deferred(),
    gate = deferred()
  f.state.approve = async () => {
    approving.done()
    await gate.promise
  }
  const dial = f.dial(review.token)
  await approving.promise
  await f.phone.run({ profile, action: 'cancel', token: review.token })
  gate.done()
  await assert.rejects(dial, /review/i)
  assert.equal(f.service.count, 0)
})

test('Opaque call handles stay in one URL segment, survive restart and allow supervision and hangup', async () => {
  const f = fixture()
  f.service.control = 'v3:sim+call/1=='
  await f.setup()
  const paths: string[] = []
  f.service.respond = (_path, _method, url) => {
    paths.push(url.pathname)
    return undefined
  }
  const call = await f.dial()
  assert.equal(call.state, 'ringing')
  const resumed = f.open()
  const live = await f.check(call.id, resumed)
  assert.equal(live.state, 'talking')
  assert.equal(live.transcript.length, 2)
  await resumed.run({ ...scope, id: call.id, action: 'hangup' })
  assert.equal((await f.check(call.id, resumed)).state, 'finished')
  assert.ok(paths.includes('/v2/calls/v3%3Asim%2Bcall%2F1%3D%3D/actions/hangup'))
  assert.equal(f.service.count, 1)
  assert.ok(!JSON.stringify(live).includes(f.service.control))
})

test('A missing early status does not release the dial lock and a linked conversation can precede speech', async () => {
  const f = fixture()
  f.service.events = []
  f.service.messages = []
  f.service.respond = (path) => (path === 'ai/conversations' ? ok([]) : undefined)
  f.service.alive = false
  f.service.duration = 0
  await f.setup()
  const { id } = await f.dial()
  const early = await f.check(id)
  assert.equal(early.state, 'ringing')
  assert.ok(early.unconfirmed)
  await assert.rejects(f.review(), /current call/)
  f.service.respond = undefined
  f.service.alive = true
  assert.equal((await f.check(id)).state, 'talking')
  f.service.alive = false
  f.service.duration = 17
  const ended = await f.check(id)
  assert.equal(ended.state, 'finished')
  assert.equal(ended.duration, 17)
})

test('A foreign call event or mismatched status must never finish or supervise the reviewed leg', async () => {
  const f = fixture()
  await f.setup()
  const { id } = await f.dial()
  f.service.events = [
    { ...event('call.hangup'), call_leg_id: 'elsewhere' },
    { ...event('call.hangup'), call_control_id: 'elsewhere' },
    event('call.conversation.start_failed', { call_leg_id: 'elsewhere' }),
  ]
  assert.equal((await f.check(id)).state, 'talking')
  f.service.respond = (path) =>
    path === 'calls/' + f.service.control ? ok({ is_alive: false, call_leg_id: 'elsewhere' }) : undefined
  await assert.rejects(f.check(id), /different call/)
  assert.equal(f.state.disk.records[0].call.state, 'talking')
  assert.equal(f.hangups().length, 0)
})

test('Voicemail and failed outcomes use recipient evidence and the right leg even with a late event log', async () => {
  for (const [events, words, outcome] of [
    [[event('call.hangup', { hangup_cause: 'USER_BUSY' })], [], 'busy'],
    [[event('call.hangup', { hangup_cause: 'invalid_number_format' })], [], 'failed'],
    [[event('call.hangup', { hangup_cause: 'no_answer' })], [], 'missed'],
    [
      [event('call.answered'), event('call.machine.premium.greeting.ended', { result: 'beep_detected' })],
      [],
      'voicemail',
    ],
    [
      [event('call.answered'), event('call.machine.detection.ended', { result: 'machine_end_beep' })],
      [],
      'voicemail',
    ],
    [[event('call.answered')], ['The mailbox is full.'], 'voicemail'],
    [[event('call.answered')], ['Welcome to the voice messaging system.'], 'voicemail'],
    [[event('call.answered')], ['The person you are trying to reach is not available.'], 'voicemail'],
    [[event('call.answered')], ['I can’t take your call.'], 'voicemail'],
    [[event('call.answered')], ['That time is not available.'], 'finished'],
    [[event('call.answered')], ['Hello.', 'Sure.', 'You can leave a message with me.'], 'finished'],
  ] as const) {
    const f = fixture()
    await f.setup()
    const { id } = await f.dial()
    f.service.duration = 0
    f.service.events = [...events]
    f.service.alive = false
    f.service.messages = [
      { role: 'assistant', text: 'Hello.' },
      ...words.map((text) => ({ role: 'user', text })),
    ]
    assert.equal((await f.check(id)).state, outcome)
  }
})

test('Late evidence of a real conversation corrects an opening voicemail phrase without ignoring a beep', async () => {
  const f = fixture()
  await f.setup()
  const { id } = await f.dial()
  f.service.alive = false
  f.service.messages = [{ role: 'user', text: 'Please leave a message with me.' }]
  assert.equal((await f.check(id)).state, 'voicemail')
  f.service.messages.push(
    { role: 'user', text: 'Who should I ask for?' },
    { role: 'user', text: 'Yes, Thursday.' },
  )
  f.service.events.push(event('call.machine.detection.ended', { result: 'human_residence' }))
  const device = f.open()
  assert.equal((await f.check(id, device)).state, 'finished')
  f.service.events.push(event('call.machine.premium.greeting.ended', { result: 'beep_detected' }))
  assert.equal((await f.check(id, device)).state, 'voicemail')
})

test('A failed assistant ends the orphaned leg with one stable stop command, even across a failed response', async () => {
  const f = fixture()
  await f.setup()
  const { id } = await f.dial()
  f.service.messages = []
  f.service.events = [
    event('call.answered'),
    event('call.conversation.start_failed', { error: testPhoneKey }),
  ]
  f.service.respond = (path) => (path.endsWith('/hangup') ? error(503) : undefined)
  const first = await f.check(id)
  assert.equal(first.state, 'ending')
  assert.equal(f.hangups().length, 1)
  assert.equal(first.question, undefined)
  f.service.respond = undefined
  const device = f.open()
  await f.check(id, device)
  const result = await f.check(id, device)
  assert.equal(f.hangups().length, 2)
  assert.equal(new Set(f.hangups().map((c) => c.command)).size, 1)
  assert.equal(result.state, 'failed')
  assert.match(result.detail!, /assistant/i)
  assert.ok(!JSON.stringify(result).includes(testPhoneKey))
})

test('An interrupted assistant gets a short drain period before the still-live phone leg is stopped', async () => {
  const f = fixture()
  await f.setup()
  const { id } = await f.dial()
  f.service.events = [event('call.conversation.ended', {}, 2000)]
  await f.check(id)
  assert.equal(f.hangups().length, 0)
  f.service.events = [event('call.conversation.ended', {}, 16000)]
  await f.check(id)
  assert.equal(f.hangups().length, 1)
  assert.equal((await f.check(id)).state, 'finished')
  assert.equal(f.hangups().length, 1)
})

test('The approved call has an app-side limit even when the chat closes and the provider ignores its limit', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() })
  const f = fixture()
  await f.setup()
  const { id } = await f.dial()
  t.mock.timers.tick((ringSeconds + callSeconds) * 1000 - 1)
  await setImmediate()
  assert.equal(f.hangups().length, 0)
  t.mock.timers.tick(1)
  await setImmediate()
  assert.equal(f.hangups().length, 1)
  const end = await f.check(id)
  assert.match(end.detail!, /30-minute/)
  assert.equal(f.hangups().length, 1)
  assert.equal(f.service.count, 1)
})

test('A late poll and simultaneous End clicks cannot resurrect a question or send duplicate stops', async () => {
  const f = fixture()
  await f.setup()
  const { id } = await f.dial()
  await f.check(id)
  const delayed = deferred(),
    reading = deferred(),
    stopping = deferred(),
    ending = deferred()
  f.service.respond = async (path) => {
    if (path.endsWith('/messages')) {
      reading.done()
      await delayed.promise
    }
    if (path.endsWith('/hangup')) {
      stopping.done()
      await ending.promise
    }
  }
  const poll = f.check(id)
  await reading.promise
  const stop = () => f.phone.run({ ...scope, action: 'hangup', id })
  const first = stop()
  await stopping.promise
  const next = stop()
  delayed.done()
  const old = await poll
  assert.equal(old.state, 'ending')
  assert.equal(old.question, undefined)
  ending.done()
  await Promise.all([first, next])
  assert.equal(f.hangups().length, 1)
  const result = await f.check(id)
  assert.equal(result.state, 'finished')
  assert.equal(result.question, undefined)
})

test('An already-ended response settles a stop even when subsequent status requests cannot be read', async () => {
  const f = fixture()
  await f.setup()
  const { id } = await f.dial()
  await f.check(id)
  f.service.respond = (path) => (path.endsWith('/hangup') ? error(422, '90018') : error(503))
  await f.phone.run({ ...scope, action: 'hangup', id })
  const result = await f.check(id)
  assert.equal(result.state, 'finished')
  assert.equal(result.question, undefined)
  assert.equal(f.hangups().length, 1)
})

test('An accepted stop survives rapid repeat clicks and a restart while the provider is still draining', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const f = fixture()
  await f.setup()
  const { id } = await f.dial()
  await f.check(id)
  f.service.respond = (path) => (path.endsWith('/hangup') ? ok({ result: 'ok' }) : undefined)
  const end = { ...scope, id, action: 'hangup' as const }
  await f.phone.run(end)
  const device = f.open()
  await device.run(end)
  assert.equal(f.hangups().length, 1)
  t.mock.timers.tick(16000)
  const stalled = await f.check(id, device)
  assert.match(stalled.detail!, /try End call again/i)
  f.service.respond = undefined
  await device.run(end)
  assert.equal(f.hangups().length, 2)
  assert.equal(new Set(f.hangups().map((c) => c.command)).size, 1)
  assert.equal((await f.check(id, device)).state, 'finished')
})

test('An interrupted local stop intent stays manually retryable after a cold restart', async () => {
  const f = fixture()
  await f.setup()
  const { id } = await f.dial()
  await f.check(id)
  const stored = f.state.disk.records[0]
  stored.hangup = 'interrupted-local-stop'
  stored.stopReason = 'owner'
  stored.call.state = 'ending'
  const device = f.open()
  const call = await f.check(id, device)
  assert.match(call.detail!, /try End call again/i)
  assert.equal(call.question, undefined)
  assert.equal(f.hangups().length, 0)
  await device.run({ ...scope, id, action: 'hangup' })
  assert.equal(f.hangups()[0].command, 'interrupted-local-stop')
  assert.equal((await f.check(id, device)).state, 'finished')
})

test('A partial newest-first transcript retains speaker order, omits markup and stages the newest question once', async () => {
  const f = fixture()
  await f.setup()
  await f.dial()
  const lines = [
    { ...question('new', 'Tuesday?', ['Yes', 'Yes', 'No']), sent_at: '2026-12-01T02:02:03Z' },
    { role: 'user', text: 'All <break time="1s"/> set.', sent_at: '2026-12-01T02:02:02Z' },
    { role: 'assistant', text: '<emotion>Thanks.</emotion>' },
    { role: 'user', text: 'One <pause /> moment.', sent_at: '2026-12-01T02:02:00Z' },
    { ...question('old', 'Monday?'), sent_at: '2026-12-01T02:01:58Z' },
  ]
  const transcript = phoneTranscript(lines, f.state.disk.records[0])
  assert.deepEqual(
    transcript.lines.map((l) => l.text),
    ['One moment.', 'Thanks.', 'All set.'],
  )
  assert.equal(transcript.pending?.question, 'Tuesday?')
  assert.deepEqual(transcript.pending?.choices, ['Yes', 'No'])
})

test('A failed transcript refresh or changed choices cannot send an answer to an old question', async () => {
  const f = fixture()
  await f.setup()
  const { id } = await f.dial()
  const live = await f.check(id)
  const answer = { ...scope, action: 'intervene' as const, id, question: live.question!.id, text: 'Monday' }
  f.service.respond = (path) => (path.endsWith('/messages') ? error(503) : undefined)
  await assert.rejects(f.phone.run(answer), /question|transcript/i)
  f.service.respond = undefined
  f.service.messages = [question('first', 'Which day works?', ['Friday', 'Tuesday'])]
  await assert.rejects(f.phone.run(answer), /question/i)
  assert.equal(f.messages().length, 0)
})

test('Retrying the same guidance or answer reuses its command, while an edit gets a new command', async () => {
  const f = fixture()
  await f.setup()
  const { id } = await f.dial()
  const live = await f.check(id)
  f.service.respond = (path) => (path.endsWith('/ai_assistant_add_messages') ? error(503) : undefined)
  for (const ask of [true, false]) {
    for (const [index, text] of ['Morning', 'Morning', 'Afternoon'].entries()) {
      const device = index === 1 ? f.open() : f.phone
      await assert.rejects(
        device.run({
          ...scope,
          id,
          action: 'intervene',
          text,
          question: ask ? live.question!.id : undefined,
        }),
      )
    }
  }
  const commands = f.messages().map((m) => m.command)
  assert.equal(commands.length, 6)
  assert.equal(commands[0], commands[1])
  assert.equal(commands[3], commands[4])
  assert.equal(new Set(commands).size, 4)
  assert.ok(f.messages().every((m) => m.command === m.body.command_id))
  assert.ok(!JSON.stringify(f.state.disk).includes('Afternoon'))
})

test('A concurrent poll cannot lose a confirmed answer or show it again after a restart', async () => {
  const f = fixture()
  await f.setup()
  const { id } = await f.dial()
  const live = await f.check(id)
  const started = deferred(),
    release = deferred()
  f.service.respond = async (path) => {
    if (path.endsWith('/ai_assistant_add_messages')) {
      started.done()
      await release.promise
    }
  }
  const reply = { ...scope, action: 'intervene' as const, id, question: live.question!.id, text: 'Thursday' }
  const pending = f.phone.run(reply)
  await started.promise
  await setImmediate()
  await f.check(id)
  release.done()
  await pending
  const resumed = f.open()
  const restored = await f.check(id, resumed)
  assert.equal(restored.question, undefined)
  assert.equal(restored.transcript.filter((line) => line.speaker === 'You').length, 1)
  assert.equal(restored.transcript.find((line) => line.speaker === 'You')?.question, 'Which day works?')
  assert.doesNotMatch(phoneResult(restored), /Which day works|Thursday$/)
  assert.match(phoneResult(restored, true), /Assistant asked — Which day works\?\nYou — Thursday/)
  await assert.rejects(resumed.run(reply), /question|answer/i)
  assert.equal(f.messages().length, 1)
})

test('A result with a long transcript labels the omission, starts with a whole turn and keeps the end', async () => {
  const f = fixture()
  await f.setup()
  const call = await f.dial()
  call.state = 'finished'
  call.transcript = [
    { speaker: 'Assistant', text: 'x'.repeat(4000) },
    { speaker: 'Recipient', text: 'y'.repeat(3940) },
    { speaker: 'You', text: 'Thank you.' },
  ]
  const result = phoneResult(call, true)
  assert.match(result, /omitted|cut/i)
  assert.ok(!result.includes('xxx'))
  assert.match(result, /Recipient — y+/)
  assert.match(result, /You — Thank you\.$/)
  assert.ok(!phoneResult(call).includes('Thank you.'))
})

test('Storage failure before the durable dial intent never issues a call or reuses a review', async () => {
  const f = fixture()
  await f.setup()
  const { token } = await f.review()
  f.state.failWrite = true
  await assert.rejects(f.dial(token), /Locked storage/)
  f.state.failWrite = false
  await assert.rejects(f.dial(token), /review/i)
  assert.equal(f.service.count, 0)
  assert.deepEqual(f.state.disk.records, [])
})

test('A known leg remains stoppable when saving its dial receipt or hangup intent fails', async () => {
  const f = fixture()
  await f.setup()
  f.service.respond = (path) => {
    if (path === 'calls') f.state.failWrite = true
    return undefined
  }
  const { id } = await f.dial()
  assert.equal(f.state.disk.records[0].call.state, 'dialing')
  assert.equal((await f.phone.run({ ...scope, action: 'history' })).calls![0].state, 'ringing')
  f.state.writable = false
  const stop = await f.phone.run({ ...scope, id, action: 'hangup' })
  assert.match(stop.notice!, /save|storage/i)
  assert.equal(f.hangups().length, 1)
  f.state.failWrite = false
  assert.equal((await f.check(id)).state, 'finished')
  const restored = await f.open().run({ ...scope, action: 'history' })
  assert.equal(restored.calls![0].state, 'finished')
  assert.equal(f.service.count, 1)
})

test('Ambiguous, malformed and duplicate provider receipts remain pending until explicitly reconciled', async () => {
  for (const response of [
    error(408),
    error(409),
    error(503),
    ok({}),
    ok({ call_control_id: '../unsafe' }),
    Response.json({ errors: [{ detail: testPhoneKey }] }),
  ]) {
    const f = fixture()
    await f.setup()
    f.service.respond = (path) => (path === 'calls' ? response : undefined)
    const { id, state } = await f.dial()
    assert.equal(state, 'uncertain')
    const device = f.open()
    await assert.rejects(device.run({ ...scope, action: 'review', plan }), /current call/i)
    await assert.rejects(device.run({ ...scope, id, action: 'remove' }), /active call/i)
    await assert.rejects(device.run({ ...scope, id, action: 'hangup' }), /confirmed active call/i)
    await assert.rejects(device.run({ ...scope, id, action: 'reported' }), /unavailable/i)
    assert.equal(f.service.count, 1)
    assert.equal(f.service.changes.length, 1)
  }
})

test('Changing owner, gateway permissions or the selected number during setup cannot relink a line', async () => {
  for (const change of ['owner', 'write', 'number']) {
    const f = fixture()
    f.service.line.connection_id = 'original'
    await f.connect()
    const { token } = await f.prepare()
    let reads = 0
    f.service.respond = (path) => {
      if (path === 'phone_numbers/line1' && ++reads === 2) {
        if (change === 'owner') f.state.root = 'second'
        if (change === 'write') f.state.writable = false
        if (change === 'number') f.service.line.phone_number = '+12125550104'
      }
      return undefined
    }
    await assert.rejects(f.apply(token), /review|read-only/i)
    assert.equal(f.state.disk.account?.setup, undefined)
    assert.equal(f.service.changes.length, 0)
    assert.equal(f.service.line.connection_id, 'original')
  }
})

test('An unreadable or incompatible replacement leaves the previous key, setup and scoped history usable', async () => {
  const f = fixture()
  await f.setup()
  f.service.denied = true
  await f.dial()
  const previous = structuredClone(f.state.disk)
  const replace = () => f.phone.run({ profile, action: 'replace', key: 'generated-second-phone-key' })
  await assert.rejects(replace(), /permissions/i)
  assert.deepEqual(f.state.disk, previous)
  f.service.keys.add('generated-second-phone-key')
  f.service.assistant.name = 'Wrong account'
  await assert.rejects(replace(), /changed/i)
  assert.deepEqual(f.state.disk, previous)
  f.service.assistant.name = 'Studio Assistant'
  const stale = await f.review()
  const result = await replace()
  assert.ok(!JSON.stringify(result).includes('generated-second-phone-key'))
  assert.equal(result.setup?.from, previous.account?.setup?.from)
  assert.equal(f.state.disk.account?.key, 'generated-second-phone-key')
  assert.deepEqual(f.state.disk.records, previous.records)
  await assert.rejects(f.dial(stale.token), /review/i)
  assert.equal(f.service.count, 1)
})

test('The same local account cannot return a call to a replacement Bot or its new generation', async () => {
  const f = fixture()
  await f.setup()
  const { id } = await f.dial()
  f.state.root = 'changed'
  const history = await f.phone.run({ ...scope, action: 'history' })
  assert.deepEqual(history.calls, [])
  assert.equal(history.current, undefined)
  assert.equal(history.active, true)
  await assert.rejects(f.phone.run({ ...scope, action: 'hangup', id }), /original chat/)
  await assert.rejects(f.check(id), /original chat/)
  assert.equal(f.service.changes.length, 1)
})

test('A temporary status outage pauses guidance but keeps the end control and later recovers the same call', async () => {
  const f = fixture()
  await f.setup()
  const { id } = await f.dial()
  await f.check(id)
  for (const status of [() => error(503), () => ok({}), () => ok({ is_alive: 'false' })]) {
    f.service.respond = (path) => (path === 'calls/' + f.service.control ? status() : undefined)
    const current = await f.check(id)
    assert.ok(current.unconfirmed)
    assert.equal(current.state, 'talking')
    await assert.rejects(f.phone.run({ ...scope, id, action: 'intervene', text: 'Ask again' }), /connect/i)
  }
  assert.equal(f.messages().length, 0)
  f.service.respond = undefined
  assert.equal((await f.check(id)).unconfirmed, false)
  await f.phone.run({ ...scope, id, action: 'hangup' })
  f.service.respond = (path) => (path === 'calls/' + f.service.control ? error(404) : undefined)
  assert.equal((await f.check(id)).state, 'finished')
  assert.equal(f.hangups().length, 1)
  assert.equal(f.service.count, 1)
})

test('A failed provider acknowledgment never becomes an owner transcript line', async () => {
  const f = fixture()
  await f.setup()
  const { id } = await f.dial()
  f.service.respond = (path) =>
    path.endsWith('/ai_assistant_add_messages') ? ok({ result: 'failed' }) : undefined
  await assert.rejects(f.phone.run({ ...scope, id, action: 'intervene', text: 'Ask again.' }), /confirm/i)
  const call = await f.check(id)
  assert.equal(call.transcript.filter((line) => line.speaker === 'You').length, 0)
  assert.ok(call.question)
})

test('A later poll can add the last words and summary without losing a local receipt or re-opening the call', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const f = fixture()
  await f.setup()
  const { id } = await f.dial()
  await f.check(id)
  f.service.respond = (path) => (path.endsWith('/conversations-insights') ? error(503) : undefined)
  f.service.alive = false
  const end = await f.check(id)
  assert.equal(end.state, 'finished')
  assert.equal(end.late, true)
  assert.equal(end.summary, undefined)
  await f.phone.run({ ...scope, action: 'reported', id })
  t.mock.timers.tick(5000)
  f.service.respond = undefined
  f.service.messages.unshift({ role: 'user', text: 'The last word.', sent_at: '2026-11-21T12:37:12Z' })
  const device = f.open()
  const done = await f.check(id, device)
  assert.equal(done.reported, true)
  assert.equal(done.transcript.at(-1)?.text, 'The last word.')
  assert.equal(done.summary, 'The shop has a Monday opening.')
  f.service.alive = true
  t.mock.timers.tick(60000)
  const stable = await f.check(id, device)
  assert.equal(stable.state, 'finished')
  assert.equal(stable.late, false)
  assert.equal((await device.run({ ...scope, action: 'history' })).calls?.length, 1)
  assert.equal(f.service.count, 1)
})

test('Paged history keeps the latest 300 turns and newest 50 calls and deletes only the approved local record', async () => {
  const f = fixture()
  await f.setup()
  const { id } = await f.dial()
  const generated = Array.from({ length: 325 }, (_, i) => ({
    role: 'user',
    text: 'Line ' + i,
    sent_at: new Date(Date.now() + i * 1000).toISOString(),
  })).reverse()
  const pages: number[] = []
  f.service.respond = (path, _method, url) => {
    if (!path.endsWith('/messages')) return
    const page = Number(url.searchParams.get('page[number]'))
    pages.push(page)
    return Response.json({ data: generated.slice((page - 1) * 100, page * 100), meta: { total_pages: 4 } })
  }
  f.service.alive = false
  const ended = await f.check(id)
  assert.deepEqual(pages, [1, 2, 3, 4])
  assert.equal(ended.transcript.length, 300)
  assert.equal(ended.transcript[0].text, 'Line 25')
  assert.equal(ended.transcript.at(-1)?.text, 'Line 324')
  assert.ok(ended.truncated)
  const seed = f.state.disk.records[0]
  f.state.disk.records = [
    seed,
    ...Array.from({ length: 49 }, (_, i) => ({
      ...seed,
      call: { ...seed.call, id: 'earlier-' + i, transcript: [] },
    })),
  ]
  f.service.denied = true
  const recent = await f.dial()
  const device = f.open()
  const history = async () => (await device.run({ ...scope, action: 'history' })).calls!
  assert.equal((await history()).length, 50)
  assert.equal((await history()).at(-1)?.id, 'earlier-47')
  await assert.rejects(device.run({ ...scope, sid: 'elsewhere', id, action: 'remove' }), /original chat/)
  f.state.approve = async () => {
    throw Error('Declined')
  }
  await assert.rejects(device.run({ ...scope, id, action: 'remove' }), /Declined/)
  assert.equal((await history()).length, 50)
  f.state.approve = async () => {}
  await device.run({ ...scope, id, action: 'remove' })
  const kept = await history()
  assert.equal(kept.length, 49)
  assert.equal(kept[0].id, recent.id)
  assert.ok(!JSON.stringify(kept).includes('Line 324'))
  assert.deepEqual(
    f.service.changes.map((c) => c.path),
    ['calls', 'calls'],
  )
})

test('An incomplete or shifting inventory must be refreshed before connecting', async () => {
  for (const drift of ['page', 'total', 'duplicate']) {
    const f = fixture()
    f.service.respond = (path, _method, url) => {
      if (path !== 'phone_numbers') return
      const page = Number(url.searchParams.get('page[number]'))
      return Response.json({
        data: [{ ...f.service.line, id: drift === 'duplicate' ? 'line1' : 'line' + page }],
        meta: {
          total_pages: drift === 'total' && page === 2 ? 1 : 2,
          page_number: drift === 'page' ? 1 : page,
        },
      })
    }
    await assert.rejects(f.connect(), /list|refresh/i)
    assert.equal(f.state.disk.account, undefined)
    assert.equal(f.service.changes.length, 0)
  }
})

test('Readiness identifies local calling restrictions and preserves an out-of-country profile', async () => {
  const f = fixture()
  f.service.outbound.whitelisted_destinations = ['ca']
  await f.setup()
  const info = await f.phone.run({ profile, action: 'refresh' })
  assert.ok(info.checks?.some((check) => !check.ok && check.label.includes('US')))
  assert.ok(info.checks?.some((check) => check.ok && check.label.includes('CA')))
  assert.match((await f.review()).items.join('\n'), /Allowed destinations · CA/)
  assert.equal(f.service.changes.length, 0)
})

test('A changed application after repair or a different assistant after creation prevents relinking', async () => {
  for (const changed of ['app', 'assistant']) {
    const f = fixture()
    f.service.line.connection_id = 'legacy'
    await f.connect()
    const review = await f.prepare({ ...choices, repair: true, outbound: 'out1', assistant: 'new' })
    f.service.respond = (path, method) => {
      if (changed === 'app' && path === 'call_control_applications/app1' && method === 'PATCH')
        f.service.app.application_name = 'Another application'
      if (changed === 'assistant' && path === 'ai/assistants' && method === 'POST') {
        f.service.assistant.name = 'Another assistant'
        return ok(f.service.assistant)
      }
    }
    await assert.rejects(f.apply(review.token), /check|review/i)
    assert.equal(f.service.line.connection_id, 'legacy')
    assert.equal(f.state.disk.account?.setup, undefined)
    assert.ok(f.service.changes.every((c) => !c.path.startsWith('phone_numbers/')))
  }
})

test('A partial refresh cannot downgrade a definitive failure to a successful call', async () => {
  for (const [cause, state] of [
    ['user_busy', 'busy'],
    ['call_rejected', 'declined'],
    ['no_answer', 'missed'],
    ['unallocated_number', 'failed'],
  ]) {
    const f = fixture()
    await f.setup()
    const { id } = await f.dial()
    f.service.alive = false
    f.service.events = [event('call.hangup', { hangup_cause: cause })]
    f.service.messages = []
    f.service.duration = 0
    const end = await f.check(id)
    assert.equal(end.state, state)
    f.service.duration = 37
    f.service.respond = (path) => (path === 'call_events' ? error(503) : undefined)
    const after = await f.check(id, f.open())
    assert.equal(after.state, state)
    assert.equal(after.ended, end.ended)
    assert.equal(after.detail, end.detail)
    assert.equal(after.duration, 0)
  }
})

test('A stop that was accepted but left the leg alive is rechecked and bounded by the local limit', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() })
  const f = fixture()
  await f.setup()
  const { id } = await f.dial()
  await f.check(id)
  f.service.respond = (path) => (path.endsWith('/hangup') ? ok({ result: 'ok' }) : undefined)
  await f.phone.run({ ...scope, id, action: 'hangup' })
  t.mock.timers.tick(5000)
  await setImmediate()
  assert.equal((await f.check(id)).state, 'ending')
  assert.equal(f.hangups().length, 1)
  f.service.respond = undefined
  t.mock.timers.tick((ringSeconds + callSeconds) * 1000)
  await setImmediate()
  assert.equal(f.hangups().length, 2)
  assert.equal(f.hangups()[0].command, f.hangups()[1].command)
  assert.equal((await f.check(id)).state, 'finished')
  assert.equal(f.service.count, 1)
})

test('Exact answer readback after a lost receipt settles one answer without posting it again', async () => {
  const f = fixture()
  await f.setup()
  const { id } = await f.dial()
  const live = await f.check(id)
  const ask = {
    ...scope,
    id,
    action: 'intervene' as const,
    question: live.question!.id,
    text: 'Thursday afternoon',
  }
  f.service.respond = (path) => (path.endsWith('/ai_assistant_add_messages') ? error(503) : undefined)
  await assert.rejects(f.phone.run(ask), /confirm/i)
  assert.ok(!JSON.stringify(f.state.disk).includes(ask.text))
  const device = f.open()
  f.service.respond = undefined
  const echo = (answer: string, tool: string) => ({
    role: 'tool',
    text: JSON.stringify({ answer, tool_call_id: tool }),
  })
  f.service.messages.unshift(echo('Something else', 'first'), echo(ask.text, 'another-tool'), {
    role: 'tool',
    text: '{"http_status":200}',
  })
  const without = await f.check(id, device)
  assert.ok(without.question)
  assert.equal(without.transcript.filter((line) => line.speaker === 'You').length, 0)
  f.service.messages.unshift(echo(ask.text, 'first'), echo(ask.text, 'second'))
  const accepted = await f.check(id, device)
  assert.equal(accepted.question, undefined)
  assert.deepEqual(
    accepted.transcript.filter((line) => line.speaker === 'You').map((line) => line.text),
    [ask.text],
  )
  await assert.rejects(device.run(ask), /question|answered/i)
  f.service.alive = false
  const restored = await f.check(id, f.open())
  assert.equal(restored.transcript.filter((line) => line.speaker === 'You').length, 1)
  assert.equal(restored.transcript.find((line) => line.speaker === 'You')?.question, 'Which day works?')
  assert.equal(f.messages().length, 1)
})

test('An echoed message cannot impersonate the owner or satisfy an unrelated command', async () => {
  const f = fixture()
  await f.setup()
  const { id } = await f.dial()
  f.service.messages = []
  f.service.respond = (path) => (path.endsWith('/ai_assistant_add_messages') ? error(503) : undefined)
  await assert.rejects(
    f.phone.run({ ...scope, id, action: 'intervene', text: 'Ask about access.' }),
    /confirm/i,
  )
  const { body, command } = f.messages()[0]
  const sent = (body.messages as Record<string, unknown>[])[0]
  f.service.respond = undefined
  f.service.messages = [
    { ...sent, command_id: 'unrelated' },
    { ...sent, command_id: command, content: String(sent.content) + ' More.' },
  ]
  assert.deepEqual((await f.check(id)).transcript, [])
  f.service.messages.unshift({ ...sent, command_id: command })
  const done = await f.check(id, f.open())
  assert.deepEqual(
    done.transcript.map((l) => [l.speaker, l.text]),
    [['You', 'Ask about access.']],
  )
  assert.equal(f.messages().length, 1)
})

test('A retry that discovers an exact receipt in its preflight does not repeat a message or answer', async () => {
  for (const ask of [false, true]) {
    const f = fixture()
    await f.setup()
    const { id } = await f.dial()
    const live = await f.check(id)
    const message = {
      ...scope,
      id,
      action: 'intervene' as const,
      text: 'Thursday afternoon.',
      question: ask ? live.question!.id : undefined,
    }
    f.service.respond = (path) => (path.endsWith('/ai_assistant_add_messages') ? error(503) : undefined)
    await assert.rejects(f.phone.run(message), /confirm/i)
    const sent = f.messages()[0]
    f.service.messages.unshift(
      ...(sent.body.messages as Record<string, unknown>[]).map((m) => ({ ...m, command_id: sent.command })),
    )
    f.service.respond = undefined
    const resumed = f.open()
    const result = await resumed.run(message)
    assert.equal(result.call!.transcript.filter((l) => l.speaker === 'You').length, 1)
    assert.equal(f.messages().length, 1)
    if (!ask) {
      await resumed.run({ ...message, text: 'Friday afternoon.' })
      assert.equal(f.messages().length, 2)
    }
  }
})

test('A conflicting provider receipt is held for manual reconciliation', async () => {
  for (const changed of [{ from: '+12125550101' }, { to: '+12125550143' }, { command_id: 'another-call' }]) {
    const f = fixture()
    await f.setup()
    f.service.respond = (path) =>
      path === 'calls' ? ok({ call_control_id: f.service.control, ...changed }) : undefined
    const call = await f.dial()
    assert.equal(call.state, 'uncertain')
    await assert.rejects(f.review(), /current call/)
    assert.equal(f.hangups().length, 0)
    assert.equal(f.service.count, 1)
  }
})

test('A delayed status read never replaces the confirmed duration with time since a provider timestamp', async () => {
  const f = fixture()
  await f.setup()
  const { id } = await f.dial()
  f.service.alive = false
  const initial = await f.check(id)
  assert.equal(initial.duration, 37)
  f.service.respond = (path) => (path === 'calls/' + f.service.control ? error(503) : undefined)
  const late = await f.check(id, f.open())
  assert.equal(late.duration, initial.duration)
  assert.equal(late.ended, initial.ended)
  assert.equal(late.state, initial.state)
})

test('A timed stop with a lost response reads the leg before another command, even with no chat open', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() })
  const f = fixture()
  await f.setup()
  await f.dial()
  f.service.respond = (path) => {
    if (path.endsWith('/hangup')) {
      f.service.alive = false
      return error(503)
    }
  }
  t.mock.timers.tick((ringSeconds + callSeconds) * 1000)
  await setImmediate()
  assert.equal(f.hangups().length, 1)
  t.mock.timers.tick(5000)
  await setImmediate()
  assert.equal(f.state.disk.records[0].call.state, 'finished')
  assert.equal(f.hangups().length, 1)
  assert.equal(f.service.count, 1)
})

test('Background reconciliation captures late speech and summary once, then stops polling', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() })
  const f = fixture()
  await f.setup()
  const { id } = await f.dial()
  await f.check(id)
  f.service.alive = false
  let reads = 0
  f.service.respond = (path) => {
    if (path.endsWith('/messages')) reads++
    if (path.endsWith('/conversations-insights') && reads === 1) return error(503)
  }
  t.mock.timers.tick(10000)
  await setImmediate()
  const row = () => f.state.disk.records[0].call
  assert.equal(row().state, 'finished')
  assert.equal(row().summary, undefined)
  f.service.messages.unshift({ role: 'user', text: 'The last line.', sent_at: '2026-11-21T12:37:19Z' })
  t.mock.timers.tick(10000)
  await setImmediate()
  assert.equal(row().transcript.at(-1)?.text, 'The last line.')
  assert.ok(row().summary)
  assert.equal(row().late, false)
  t.mock.timers.tick(60000)
  await setImmediate()
  assert.equal(reads, 2)
  assert.equal(f.state.disk.records.length, 1)
})

test('closing a gateway cancels its watcher, then the next roster resumes one call without dialing again', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() })
  const f = fixture()
  await f.setup()
  assert.equal(f.phone.leavingCall(), false)
  const { id } = await f.dial()
  assert.equal(f.phone.leavingCall(), true)
  assert.throws(() => f.phone.assertIdle(profile), /End the phone call/)
  const file = { read: () => structuredClone(f.state.disk) }
  assert.throws(() => assertPhoneIdle(file), /End the phone call/)
  assert.doesNotThrow(() => f.phone.assertIdle('atlas'))
  f.phone.close()
  f.phone.resume()
  await assert.rejects(f.check(id))
  t.mock.timers.tick((ringSeconds + callSeconds) * 1000)
  await setImmediate()
  assert.equal(f.hangups().length, 0)
  const reopened = f.open()
  reopened.resume()
  reopened.resume()
  t.mock.timers.tick(1)
  await setImmediate()
  assert.equal(f.hangups().length, 1)
  assert.equal(f.service.count, 1)
  assert.equal((await f.check(id, reopened)).state, 'finished')
  assert.equal(reopened.leavingCall(), false)
  assert.doesNotThrow(() => assertPhoneIdle(file))
})

test('closing during device approval revokes the reviewed dial without contacting a recipient', async () => {
  const f = fixture()
  await f.setup()
  const ticket = await f.review()
  const waiting = deferred(),
    allow = deferred()
  f.state.approve = async () => {
    waiting.done()
    await allow.promise
  }
  const sending = f.dial(ticket.token)
  await waiting.promise
  assert.throws(() => f.phone.assertIdle(profile), /current phone request/)
  f.phone.close()
  allow.done()
  await assert.rejects(sending)
  assert.equal(f.service.count, 0)
  assert.equal(f.state.disk.records.length, 0)
  await assert.rejects(f.open().run({ ...scope, action: 'dial', token: ticket.token }))
})
