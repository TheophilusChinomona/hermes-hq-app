import assert from 'node:assert/strict'
import test from 'node:test'
import { LinkedChats, type LinkedClient } from '../electron/linkedChat'
import { previewBytes } from '../electron/linkedReading'
import { OpenedFiles } from '../electron/openedFiles'
import { toMessages } from '../src/shared/messages'
import { allowsRead } from '../src/shared/readOnly'
import { outputPageSize } from '../src/shared/toolOutput'
import type { Bot, Chat, DesktopEvent, FilePreview, Message, Outgoing } from '../src/shared/types'
import type { GatewaySection } from '../src/shared/gateways'
import type { LinkedRequest, LinkedSource, LinkedView } from '../src/shared/linkedBots'

const directory: GatewaySection[] = [
  { id: '', name: 'Home', state: 'online', bots: [] },
  {
    id: 'shop',
    name: 'Print shop',
    state: 'online',
    bots: [{ profile: 'juno', name: 'Juno', unread: 0, working: false }],
  } as unknown as GatewaySection,
]
const tool = (name: string, args: unknown, id: string, text = '{"ok":true}') =>
  toMessages([{ role: 'tool', name, timestamp: Date.now() / 1000, args, tool_call_id: id, text }] as never)[0]
const order = {
  items: [{ title: 'Reed notebook', price: 42, qty: 1 }],
  store: 'Rain Paper',
  currency: 'USD',
  total: 42,
  approve_url: 'https://app.link.com/activity/approve/fictional',
}
const note = {
  id: 'path:/Users/me/notes.md',
  path: '/Users/me/notes.md',
  name: 'notes.md',
  mime: 'text/markdown',
  bytes: 12,
}

async function setup(rows: Message[], change: Partial<LinkedClient> & { chat?: Partial<Chat> } = {}) {
  let saved: LinkedSource[] | undefined
  const { chat: patch, ...client } = change
  const chat = {
    sid: 'owned',
    running: false,
    generation: 1,
    prompts: [],
    queued: [],
    rows,
    ...patch,
  } as Chat
  const sent: Outgoing[] = [],
    viewed: string[] = [],
    opened: string[] = []
  const events: LinkedView[] = []
  const state = { chat, readOnly: false, notify: (_: DesktopEvent) => {}, submit: async (_: Outgoing) => {} }
  const links = new LinkedChats(
    '',
    {
      read: () => saved,
      save: (next) => {
        saved = next
      },
    },
    async () => directory,
    (_id, emit) => {
      state.notify = emit
      return {
        hermes: true,
        roster: async () => [{ id: 'juno', name: 'Juno' } as Bot],
        mainSession: async () => 'owned',
        sessions: async () => ({ scope: 'stored', sessions: [] }),
        open: async () => state.chat,
        save: async () => {},
        view: async (_profile, _sid, file, check) => {
          check()
          viewed.push(file.name)
          return { type: 'text', name: file.name, size: 5, data: 'words', sourceId: 'grant' } as FilePreview
        },
        openApproval: async (url) => {
          opened.push(url)
        },
        send: async (input, _assigned, upload) => {
          upload.commit()
          sent.push(input)
          await state.submit(input)
          return { sid: 'owned', run: 'run-' + sent.length, status: 'started' }
        },
        close: () => {},
        ...client,
      } as LinkedClient
    },
    () => state.readOnly,
    (_, view) => events.push(view),
  )
  await links.list({ refresh: true })
  await links.list({ change: { id: 'shop', profile: 'juno', enabled: true } })
  const open = (reading?: { thoughts?: boolean }) =>
    links.request({
      action: 'open',
      token: 'tab',
      id: 'shop',
      profile: 'juno',
      reading,
    }) as Promise<LinkedView>
  const act = (view: LinkedView, request: object) =>
    links.request({
      token: 'tab',
      scope: view.scope,
      owner: view.owner,
      ...request,
    } as LinkedRequest) as Promise<LinkedView>
  return { links, state, sent, viewed, opened, events, open, act }
}

const answer: Message = {
  id: 'row:3',
  role: 'assistant',
  text: 'The proofs are ready.',
  time: 30,
  thought: 'Compare both inks.',
  thoughtSeconds: 4,
  files: [note],
}

test('only a reading view carries thinking, times, steps and whole cards, and nothing arrives unasked', async () => {
  const rows = [
    tool('terminal', { command: 'ls proofs' }, 'step', 'a'.repeat(5000)),
    answer,
    tool('ask_to_act', { question: 'Which ink?', choices: ['Blue', 'Gold'] }, 'ask'),
  ]
  const { links, open } = await setup(rows)
  const plain = await open()
  assert.doesNotMatch(JSON.stringify(plain), /Compare both inks|ls proofs|aaaa|"id":"[0-9a-f]{20}"|"status"/)
  const quiet = await open({})
  assert.doesNotMatch(JSON.stringify(quiet), /Compare both inks/)
  const view = await open({ thoughts: true })
  const [steps, words, cards] = view.rows
  assert.equal(steps.steps?.length, 1)
  assert.equal(steps.steps![0].name, 'terminal')
  assert.equal(steps.steps![0].result?.length, 400)
  assert.equal(steps.steps![0].outputToken, steps.steps![0].id)
  assert.deepEqual([words.thought, words.thoughtSeconds, words.time], ['Compare both inks.', 4, 30])
  assert.equal(words.files?.[0].bytes, 12)
  assert.equal(view.rows.length, 3)
  assert.equal(cards.cards?.[0].status, '')
  assert.deepEqual(cards.cards?.[0].card?.choices, ['Blue', 'Gold'])
  // Places on the source stay in the main process.
  assert.doesNotMatch(JSON.stringify(view), /\/Users\/me|row:3|call:ask/)
  assert.deepEqual(
    (await open({ thoughts: true })).rows.map((row) => row.id),
    view.rows.map((row) => row.id),
  )
  links.close()
})

test('a file or a long result opens by its ticket from this chat only', async () => {
  const long = 'x'.repeat(outputPageSize + 7)
  const { links, open, act, viewed } = await setup([tool('terminal', {}, 'step', long), answer])
  const view = await open({})
  const step = view.rows[0].id!,
    file = view.rows[1].files![0].id
  const read = await act(view, { action: 'viewFile', file })
  assert.equal(read.read?.file?.data, 'words')
  assert.deepEqual(viewed, ['notes.md'])
  await assert.rejects(
    act(view, { action: 'viewFile', file: '/Users/me/notes.md' }),
    /Open the attachment again/,
  )
  await assert.rejects(act({ ...view, scope: 'other' }, { action: 'viewFile', file }), /changed/)
  const page = await act(view, { action: 'output', step })
  assert.equal(page.read?.output?.text.length, outputPageSize)
  const rest = await act(view, { action: 'output', step, offset: page.read!.output!.next })
  assert.equal(rest.read?.output?.text, 'x'.repeat(7))
  assert.equal((await act(view, { action: 'output', step, full: true })).read?.output?.text, long)
  await assert.rejects(act(view, { action: 'output', step: 'step' }), /Open this step again/)
  await assert.rejects(act(view, { action: 'output', step, offset: -1 }), /Open this step again/)
  links.close()
})

test('earlier messages join the open chat, and an export holds all of it', async () => {
  const older = { rows: [{ id: 'row:1', role: 'user', text: 'Show the proofs', time: 1 } as Message] }
  const { links, open, act } = await setup([answer], { chat: { next: 'more' }, history: async () => older })
  const view = await open({})
  assert.equal(view.earlier, true)
  const text = await act(view, { action: 'transcript', format: 'md' })
  assert.match(text.read!.transcript!, /# Juno[\s\S]*Show the proofs[\s\S]*The proofs are ready/)
  assert.equal(text.rows.length, 1)
  const share = await act(view, { action: 'transcript', format: 'md', plain: true })
  assert.doesNotMatch(share.read!.transcript!, /#/)
  await assert.rejects(act(view, { action: 'transcript', format: 'exe' }), /changed/)
  const all = await act(view, { action: 'earlier' })
  assert.deepEqual(
    all.rows.map((row) => row.text),
    ['Show the proofs', 'The proofs are ready.'],
  )
  assert.equal(all.earlier, undefined)
  links.close()
})

test('a card answer sends its own words, never the draft files, and a stale card is refused', async () => {
  const ask = tool('ask_to_act', { question: 'Which ink?', choices: ['Blue', 'Gold'] }, 'ask')
  const { links, open, act, sent, state } = await setup([ask])
  const view = await open({})
  const card = view.rows[0].cards![0].id!
  await assert.rejects(
    act(view, { action: 'card', card: 'forged', choice: '1', entry: '' }),
    /review the card/,
  )
  await assert.rejects(act(view, { action: 'card', card, choice: 'pay', entry: '' }), /no longer available/)
  state.chat = {
    ...state.chat,
    rows: [tool('ask_to_act', { question: 'Which paper?', choices: ['Blue', 'Gold'] }, 'ask')],
  }
  await assert.rejects(act(view, { action: 'card', card, choice: '1', entry: '' }), /changed/)
  assert.equal(sent.length, 0)
  state.chat = { ...state.chat, rows: [ask] }
  const again = await open({})
  const next = await act(again, { action: 'card', card, choice: '1', entry: '' })
  assert.equal(sent.length, 1)
  assert.match(sent[0].text, /^\[Hermes HQ ask .*: 1\]\n/)
  assert.deepEqual(sent[0].files, [])
  assert.match(sent[0].id, /^card-/)
  assert.ok(next.rows[0].cards![0].status)
  assert.doesNotMatch(next.rows.at(-1)!.text, /Hermes HQ/)
  await assert.rejects(act(next, { action: 'card', card, choice: '2', entry: '' }))
  assert.equal(sent.length, 1)
  links.close()
})

test('after an unconfirmed answer only the same answer can be tried again', async () => {
  const { links, open, act, sent, state } = await setup([tool('order_card', order, 'quote')])
  let view = await open({})
  const card = view.rows[0].cards![0].id!
  state.submit = async () => {
    throw Error('Connection lost')
  }
  await assert.rejects(act(view, { action: 'card', card, choice: 'pay', entry: '' }), /Connection lost/)
  view = await open({})
  await assert.rejects(
    act(view, { action: 'card', card, choice: 'cancel', entry: '' }),
    /unconfirmed delivery/,
  )
  state.submit = async () => {}
  await act(view, { action: 'card', card, choice: 'pay', entry: '' })
  assert.equal(sent.length, 2)
  assert.equal(sent[0].id, sent[1].id)
  links.close()
})

test('an answer the gateway refused, or that never left, frees the card for another one', async () => {
  let block = true
  const { links, open, act, sent, state } = await setup([tool('order_card', order, 'quote')], {
    send: async (input, _assigned, upload) => {
      if (block) throw Error('Connection lost')
      upload.commit()
      sent.push(input)
      await state.submit(input)
      return { sid: 'owned', run: 'run', status: 'started' }
    },
  })
  let view = await open({})
  const card = view.rows[0].cards![0].id!
  await assert.rejects(act(view, { action: 'card', card, choice: 'pay', entry: '' }), /Connection lost/)
  block = false
  state.submit = async () => {
    throw Error('The Bot refused this message.')
  }
  view = await open({})
  await assert.rejects(act(view, { action: 'card', card, choice: 'pay', entry: '' }), /refused/)
  state.submit = async () => {}
  view = await open({})
  await act(view, { action: 'card', card, choice: 'cancel', entry: '' })
  assert.equal(sent.length, 2)
  assert.notEqual(sent[0].text, sent[1].text)
  links.close()
})

test('an approval page opens only for the order that was accepted here', async () => {
  const quote = tool('order_card', order, 'quote')
  const { links, open, act, sent, opened, state } = await setup([quote])
  const view = await open({})
  const card = view.rows[0].cards![0].id!
  await assert.rejects(act(view, { action: 'checkout', card }), /latest order/)
  await act(view, { action: 'card', card, choice: 'pay', entry: '' })
  const paid = toMessages([{ role: 'user', text: sent[0].text }] as never)[0]
  state.chat = { ...state.chat, rows: [quote, paid] }
  const after = await open({})
  await act(after, { action: 'checkout', card })
  assert.deepEqual(opened, [order.approve_url])
  state.readOnly = true
  await assert.rejects(act(after, { action: 'checkout', card }))
  assert.equal(opened.length, 1)
  links.close()
})

test('a read-only gateway may look and export, but never answer', () => {
  const base = { token: 'tab' }
  for (const request of [
    { action: 'viewFile', file: 'a' },
    { action: 'output', step: 'a' },
    { action: 'earlier' },
    { action: 'transcript', format: 'md' },
  ])
    assert.equal(allowsRead('linkedChat', { ...base, ...request } as LinkedRequest), true)
  for (const request of [
    { action: 'card', card: 'a', choice: '1', entry: '' },
    { action: 'checkout', card: 'a' },
  ])
    assert.equal(allowsRead('linkedChat', { ...base, ...request } as LinkedRequest), false)
})

test('linked bytes become the right kind of preview, and its grant reads through the chat each time', async () => {
  assert.deepEqual(await previewBytes('notes.md', Buffer.from('# Hi')), {
    type: 'text',
    name: 'notes.md',
    size: 4,
    data: '# Hi',
  })
  assert.equal((await previewBytes('proof.pdf', Buffer.from('%PDF-1.7'))).type, 'pdf')
  assert.match(
    (await previewBytes('proof.png', Buffer.from([137, 80, 78, 71]))).data!,
    /^data:image\/png;base64,/,
  )
  assert.equal((await previewBytes('sums.xlsx', Buffer.from('PK'))).type, 'workbook')
  assert.equal((await previewBytes('data.txt', Buffer.from([0, 1, 2]))).type, 'other')
  assert.equal((await previewBytes('deck.key', Buffer.from('PK'))).type, 'other')
  let open = true
  const files = new OpenedFiles()
  const preview = files.linked(await previewBytes('notes.md', Buffer.from('[a](b.md)')), async () => {
    if (!open) throw Error('This link changed.')
    return Buffer.from('fresh')
  })
  assert.equal((await files.bytes(preview.sourceId!)).toString(), 'fresh')
  open = false
  await assert.rejects(files.bytes(preview.sourceId!), /link changed/)
  files.close(preview.sourceId!)
  await assert.rejects(files.bytes(preview.sourceId!), /Reopen/)
})

test('a linked chat changes its own settings, reactions and title, and names nothing but the choice', async () => {
  const calls: [string, unknown][] = []
  const controls = { mode: 'manual' as const, fullAccess: false, canFast: true, fast: false }
  const { links, state, open, act } = await setup([answer], {
    chat: { model: 'studio', provider: 'north', reasoning: 'low', revision: 4 },
    models: async () => ({
      model: 'studio',
      provider: 'north',
      secret: 'sk-private',
      providers: [{ slug: 'north', name: 'North', models: ['studio', 'review'], api_key: 'sk-private' }],
    }),
    controls: async () => controls,
    model: async (input) => {
      calls.push(['model', input])
      return 'model' in input && !input.confirm
        ? { warning: 'This model costs more.', token: 'a'.repeat(64) }
        : { deferred: true }
    },
    effort: async (input) => {
      calls.push(['effort', input])
      return { generation: 1, revision: 4, lines: [], status: 'ok' }
    },
    react: async (profile, params) => {
      calls.push(['react', { profile, ...params }])
      return { reactions: [{ author: 'user', emoji: params.emoji }], row_id: 3 }
    },
    rename: async () => 'never',
  })
  let view = await open({})
  assert.deepEqual(view.model, {
    id: 'studio',
    provider: 'north',
    effort: 'low',
    fast: undefined,
    fullAccess: undefined,
  })
  assert.equal(view.canRename, undefined)
  const { read } = await act(view, { action: 'models' })
  assert.deepEqual(read?.models?.controls, controls)
  assert.doesNotMatch(JSON.stringify(read), /sk-private/)

  view = await act(view, { action: 'setting', change: { kind: 'effort', effort: 'high' } })
  assert.equal(view.model?.effort, 'high')
  const pick = { kind: 'model', model: 'review', provider: 'north', profile: 'other', sid: 'elsewhere' }
  const asked = await act(view, { action: 'setting', change: pick })
  assert.deepEqual(asked.read?.warning, { text: 'This model costs more.', token: 'a'.repeat(64) })
  assert.equal(asked.model?.id, 'studio')
  state.notify({
    kind: 'chat',
    profile: 'juno',
    sid: 'owned',
    type: 'message.start',
    payload: {},
  } as unknown as DesktopEvent)
  view = await act(view, { action: 'setting', change: { ...pick, confirm: asked.read!.warning!.token } })
  assert.equal(view.read?.deferred, true)
  assert.equal(view.model?.id, 'review')
  assert.deepEqual(calls.filter(([kind]) => kind === 'model').at(-1)![1], {
    profile: 'juno',
    sid: 'owned',
    generation: 1,
    revision: 4,
    waiting: true,
    action: 'model',
    model: 'review',
    provider: 'north',
    effort: undefined,
    confirm: 'a'.repeat(64),
  })

  const row = view.rows.find((r) => r.canReact)!.id
  view = await act(view, { action: 'react', row, emoji: '👍' })
  assert.deepEqual(view.rows.find((r) => r.id === row)?.reactions, [
    { emoji: '👍', authors: ['you'], mine: true },
  ])
  assert.deepEqual(calls.at(-1), [
    'react',
    { profile: 'juno', session_id: 'owned', emoji: '👍', author: 'user', row_id: 3 },
  ])
  await assert.rejects(act(view, { action: 'react', row, emoji: '🧨' }))
  await assert.rejects(act(view, { action: 'react', row: 'row:3', emoji: '👍' }), /Refresh this chat/)
  await assert.rejects(act(view, { action: 'rename', title: 'Main' }), /Open the chat/)
  state.readOnly = true
  for (const request of [
    { action: 'setting', change: { kind: 'effort', effort: 'low' } },
    { action: 'react', row, emoji: null },
    { action: 'command', text: '/notes' },
    { action: 'attach', files: ['a'] },
  ])
    await assert.rejects(act(view, request), /read-only/)
  assert.equal(allowsRead('linkedChat', { action: 'models' }), true)
  for (const action of ['setting', 'react', 'rename', 'command', 'attach'])
    assert.equal(allowsRead('linkedChat', { action }), false)
  links.close()
})

test('linked commands run in their own chat, ask before a change, and leave this window its own part', async () => {
  const catalog = {
    pairs: [
      ['/context', 'Show context'],
      ['/notes', 'Notes skill'],
      ['/goal', 'Goal'],
      ['/model', 'Model'],
    ],
    skills: { '/notes': {} },
    commands: { '/goal': { slash_exec: true } },
  }
  const ran: { name: string; reviewed?: boolean; revision?: number }[] = []
  const { links, state, sent, open, act } = await setup([answer], {
    chat: { revision: 4 },
    commandList: async () => ({ hermes: catalog as never }),
    command: async (input) => {
      ran.push({ name: input.name, reviewed: input.reviewed, revision: input.revision })
      if (input.name === 'goal' && !input.reviewed) throw Error('Review this command first.')
      return { kind: 'output', text: 'Done' }
    },
    adopt: async (ids) => ids.map((id) => ({ id, name: id + '.png', mime: 'image/png', bytes: 4 })),
  })
  let view = await open({})
  assert.equal(view.canCommand, true)
  const reply = async (text: string, reviewed?: boolean) =>
    (view = await act(view, { action: 'command', text, reviewed })).read?.reply
  assert.deepEqual(await reply('/context'), { kind: 'output', text: 'Done' })
  assert.deepEqual(await reply('/model high'), { kind: 'local', name: 'model', arg: 'high' })
  state.chat = { ...state.chat, revision: 9 }
  assert.deepEqual(await reply('/goal resume'), { kind: 'review' })
  assert.deepEqual(await reply('/goal resume', true), { kind: 'output', text: 'Done' })
  assert.deepEqual(
    ran.map((call) => call.revision),
    [4, 9, 9],
  )
  await assert.rejects(reply('/unknown'), /isn’t available/)
  await assert.rejects(reply('plain words'), /Choose a command/)
  assert.deepEqual(await reply('/notes oak'), { kind: 'message', command: '/notes oak', token: '' })
  view = await act(view, { action: 'send', text: '/notes oak', command: true })
  assert.deepEqual([sent[0].command, sent[0].commandToken, sent[0].text], [true, undefined, '/notes oak'])
  links.close()

  const files = await setup([answer], {
    adopt: async (ids) => ids.map((id) => ({ id, name: id + '.png', mime: 'image/png', bytes: 4 })),
  })
  view = await files.open({})
  view = await files.act(view, { action: 'attach', files: ['one', 'two'] })
  assert.deepEqual(
    view.attachments?.map((file) => file.name),
    ['one.png', 'two.png'],
  )
  await assert.rejects(files.act(view, { action: 'attach', files: [{ path: '/etc/hosts' }] }))
  await assert.rejects(
    files.act(view, { action: 'attach', files: Array.from({ length: 100 }, (_, i) => 'f' + i) }),
  )
  files.links.close()
})

test('a setting in a new linked chat starts it once, and one the gateway refuses leaves the chat usable', async () => {
  const started: unknown[] = []
  let lost = true
  let refuse = true
  const { links, sent, events, open, act } = await setup([], {
    owner: { account: 'fictional', generation: 'one' },
    open: async ({ sid }) =>
      ({
        sid: sid ?? 'owned',
        running: false,
        generation: 1,
        prompts: [],
        queued: [],
        rows: [],
      }) as unknown as Chat,
    models: async () => ({}),
    start: async (input) => {
      started.push(input)
      if (lost) {
        lost = false
        throw Error('connection lost')
      }
      return { sid: 'made', revision: 1, generation: 1 }
    },
    model: async () => ({}),
    effort: async () => {
      if (refuse) {
        refuse = false
        throw Error('Choose a supported effort.')
      }
      return { generation: 1, revision: 1, lines: [], status: 'ok' }
    },
  })
  let view = await open({})
  view = await act(view, { action: 'select', fresh: true })
  const change = { action: 'setting', change: { kind: 'effort', effort: 'high' } }
  await assert.rejects(act(view, change), /connection lost/)
  await assert.rejects(act(view, change), /supported effort/)
  assert.equal(started.length, 2)
  assert.deepEqual(started[0], started[1])
  assert.equal((started[0] as { fresh: boolean }).fresh, true)
  // The window learns the chat's own ID even though the setting failed, so it can try again and send.
  view = events.at(-1)!
  assert.equal(view.owner?.session, 'made')
  view = await act(view, change)
  assert.equal(started.length, 2)
  assert.equal(view.session?.id, 'made')
  assert.equal(view.model?.effort, 'high')
  await act(view, { action: 'send', text: 'First words' }).catch(() => {})
  assert.equal(sent[0]?.sid, 'made')
  assert.equal(sent[0]?.fresh, undefined)
  links.close()
})

test('a model that has to wait for the next message keeps later choices and survives a command', async () => {
  const { links, sent, open, act } = await setup([answer], {
    chat: { model: 'studio', provider: 'north', running: true, revision: 4 },
    models: async () => ({}),
    model: async () => ({ deferred: true, carry: true }),
    effort: async () => ({ generation: 1, revision: 4, lines: [], status: 'ok' }),
    queue: async () => ({}),
    commandList: async () => ({ hermes: { pairs: [['/context', 'Show context']] } as never }),
    command: async () => ({ kind: 'output', text: 'Done' }),
  })
  let view = await open({})
  view = await act(view, {
    action: 'setting',
    change: { kind: 'model', model: 'review', provider: 'north', effort: 'high' },
  })
  view = await act(view, { action: 'setting', change: { kind: 'effort', effort: 'low' } })
  view = await act(view, { action: 'command', text: '/context' })
  assert.equal(view.model?.id, 'review')
  await act(view, { action: 'send', text: 'Next', queued: true }).catch(() => {})
  assert.deepEqual(sent[0].model, { model: 'review', provider: 'north', reasoning: 'low' })
  links.close()
})

const user = (id: number, text: string): Message => ({ id: 'row:' + id, role: 'user', text, time: id })
test('undo, retry and compress are reviewed, run once in the linked chat, and never lose the words', async () => {
  const catalog = { pairs: [['/compress', 'Compress']] }
  const calls: unknown[] = []
  let broken = false
  const rows = [
    user(1, 'First request'),
    { ...answer, id: 'row:2' },
    user(3, 'Second request'),
    { ...answer, id: 'row:4' },
  ]
  const { links, state, open, act } = await setup(rows, {
    chat: { revision: 4 },
    commandList: async () => ({ hermes: catalog as never }),
    command: async () => ({ kind: 'output', text: 'Unused' }),
    rewind: async (input) => {
      calls.push([input.sid, input.row, input.replay, input.revision, input.generation])
      state.chat = {
        ...state.chat,
        revision: 5,
        generation: 2,
        rows: state.chat.rows.filter((r) => Number(r.id.slice(4)) < input.row),
      }
      return { revision: broken ? 9 : 5, generation: 2 }
    },
    compress: async (input) => {
      calls.push(input.preview ? ['plan', input.focus] : ['run', input.focus, input.revision])
      return {
        revision: 4,
        generation: 1,
        status: 'ok',
        lines: ['Keep the last two'],
        ...(input.preview ? {} : { notice: 'Compressed.' }),
      }
    },
  })
  let view = await open({})
  const reply = async (text: string, reviewed?: boolean) =>
    (view = await act(view, { action: 'command', text, reviewed })).read?.reply
  const plan = await reply('/compress inks')
  assert.deepEqual(plan, { kind: 'review', plan: { name: 'compress', text: 'Keep the last two' } })
  assert.deepEqual(await reply('/compress inks', true), { kind: 'output', text: 'Compressed.' })
  // Nothing runs without its own review, and a review covers one run.
  await assert.rejects(reply('/compress inks', true), /review it before/)
  await assert.rejects(reply('/undo', true), /review it before/)
  assert.deepEqual(await reply('/undo 2'), { kind: 'review', plan: { name: 'undo', text: 'First request' } })
  await assert.rejects(reply('/undo', true), /review it before/)
  await assert.rejects(reply('/undo 0'), /positive number/)
  await assert.rejects(reply('/undo 3'), /no saved request/)
  await assert.rejects(reply('/retry now'), /without arguments/)
  await reply('/undo')
  state.chat = { ...state.chat, revision: 8 }
  await assert.rejects(reply('/undo', true), /review it before/)
  await reply('/undo')
  const undone = await reply('/undo', true)
  assert.equal(undone?.kind === 'prefill' && undone.draft, 'Second request')
  assert.equal(view.rows.length, 2)
  await reply('/retry')
  assert.deepEqual(await reply('/retry', true), { kind: 'resend', draft: 'First request' })
  assert.deepEqual(calls, [
    ['plan', 'inks'],
    ['run', 'inks', 4],
    ['owned', 3, { count: 1, text: 'Second request' }, 8, 1],
    ['owned', 1, { count: 1, text: 'First request' }, 5, 2],
  ])

  // A chat that moved on after the cut hands the words back instead of sending them.
  broken = true
  state.chat = { ...state.chat, revision: 5, generation: 2, rows: [user(1, 'Again')] }
  await reply('/retry')
  const kept = await reply('/retry', true)
  assert.equal(kept?.kind === 'prefill' && kept.draft, 'Again')
  state.chat = { ...state.chat, running: true, rows: [user(1, 'Again')] }
  await assert.rejects(reply('/undo'), /Wait for the current work/)
  state.chat = { ...state.chat, running: false }
  state.readOnly = true
  await assert.rejects(reply('/undo'), /read-only/)
  links.close()
})

test('undo counts turns over a whole long chat, not over the loaded part', async () => {
  const { links, open, act } = await setup([user(5, 'Newest')], {
    chat: { revision: 4, next: 'older' },
    commandList: async () => ({ hermes: {} }),
    command: async () => ({ kind: 'output', text: 'Unused' }),
    history: async () => ({ rows: [user(1, 'Oldest'), { ...answer, id: 'row:2' }] }),
    rewind: async () => ({ revision: 5, generation: 2 }),
  })
  const view = await open({})
  const { read } = await act(view, { action: 'command', text: '/undo 2' })
  assert.deepEqual(read?.reply, { kind: 'review', plan: { name: 'undo', text: 'Oldest' } })
  links.close()
})

test('files of every linked draft travel while it is written, and stop with the file', async () => {
  const ahead: string[][] = []
  const { links, state, events, open, act } = await setup([answer], {
    adopt: async (ids) => ids.map((id) => ({ id, name: id + '.pdf', mime: 'application/pdf', bytes: 4 })),
    ahead: (profile, files) => {
      assert.equal(profile, 'juno')
      ahead.push(files.map((file) => file.id))
    },
  })
  let view = await open({})
  view = await act(view, { action: 'attach', files: ['one', 'two'] })
  assert.deepEqual(ahead, [['one', 'two']])
  state.notify({ kind: 'draftUpload', file: 'one', state: 'uploading', percent: 40 })
  await new Promise((done) => setTimeout(done, 90))
  assert.deepEqual(
    events.at(-1)?.attachments?.map((file) => [file.upload, file.percent]),
    [
      ['uploading', 40],
      [undefined, undefined],
    ],
  )
  state.notify({ kind: 'draftUpload', file: 'one', state: 'uploaded' })
  view = await act(view, { action: 'remove', file: 'one' })
  assert.equal(view.attachments?.[0].upload, undefined)
  await act(view, { action: 'send', text: 'Here it is' })
  assert.deepEqual(ahead, [['one', 'two'], ['two'], []])
  links.close()
})

test('files of a linked draft stop at a gateway that became read-only', async () => {
  const ahead: string[][] = []
  const locks: boolean[] = []
  const { links, state, open, act } = await setup([answer], {
    adopt: async (ids) => ids.map((id) => ({ id, name: id + '.pdf', mime: 'application/pdf', bytes: 4 })),
    ahead: (_profile, files) => void ahead.push(files.map((file) => file.id)),
    aheadLocked: (locked) => void locks.push(locked),
  })
  const view = await act(await open({}), { action: 'attach', files: ['one', 'two'] })
  assert.deepEqual(ahead, [['one', 'two']])
  state.readOnly = true
  links.accessChanged('shop')
  await act(view, { action: 'remove', file: 'one' }).catch(() => {})
  assert.deepEqual([ahead.length, locks], [1, [true]])
  state.readOnly = false
  links.accessChanged('shop')
  await act(view, { action: 'remove', file: 'two' }).catch(() => {})
  assert.deepEqual(locks, [true, false])
  assert.ok(!ahead.at(-1)!.includes('two'))
  links.close()
})

test('a connection that ends during or right after a rewind still brings the words back', async () => {
  for (const when of ['during', 'after', 'refresh'] as const) {
    let refresh = true
    const { links, state, open, act } = await setup([user(1, 'Compare the proofs')], {
      chat: { revision: 4 },
      commandList: async () => ({ hermes: {} }),
      command: async () => ({ kind: 'output', text: 'Unused' }),
      open: async () => {
        if (!refresh) throw Error('No answer')
        return state.chat
      },
      rewind: async () => {
        if (when !== 'refresh') state.notify({ kind: 'connection', profile: 'juno', state: 'offline' })
        if (when === 'during') throw Error('Connection closed')
        refresh = false
        return { revision: 5, generation: 2 }
      },
    })
    const view = await open({})
    await act(view, { action: 'command', text: '/retry' })
    const done = await act(view, { action: 'command', text: '/retry', reviewed: true })
    const kept = done.read?.reply
    assert.equal(kept?.kind === 'prefill' && kept.draft, 'Compare the proofs', when)
    if (when !== 'during') assert.equal(done.rows.length, when === 'refresh' ? 0 : 1)
    links.close()
  }
})
