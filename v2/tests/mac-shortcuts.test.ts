import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { MacShortcuts, type ShortcutWindow } from '../electron/macShortcuts'
import {
  shortcutKey,
  shortcutTarget,
  shortcutWrites,
  type ShortcutEvent,
  type ShortcutRequest,
} from '../src/shared/macShortcuts'
import { shortcutTask, taskFromShortcut, taskListChoices, taskTitles, taskToComplete } from '../src/shared/shortcutTasks'
import { allowsRead } from '../src/shared/readOnly'
import type { TaskList } from '../src/shared/tasks'
import legacy from './mac/ShortcutsV1.json' with { type: 'json' }

type Packet = Record<string, unknown>
function setup(multiple = false) {
  const events: ShortcutEvent[] = []
  const answers: Packet[] = []
  const flags = { write: true, revision: 'profile-generation', focus: false }
  let deliver: (item: Packet) => void
  const target: ShortcutWindow = {
    scope: 'current',
    generations: () => ({ jasper: flags.revision }),
    writable: () => flags.write,
    emit: (event) => events.push(event),
    prepare: async () => {
      throw Error('Unexpected archive')
    },
  }
  const studio = { ...target, scope: 'studio', name: () => 'Studio' }
  const broker = new MacShortcuts((foreground, scope) => {
    flags.focus = foreground
    return multiple && scope === studio.scope ? studio : target
  }, multiple ? () => [target, studio] : undefined)
  broker.start(async (packet) => {
    switch (packet.action) {
      case 'shortcutNext':
        return new Promise<Packet>((resolve) => {
          deliver = resolve
        })
      case 'shortcutResult':
        answers.push(packet)
        return { accepted: true }
      case 'shortcutClose':
        deliver({ closed: true })
        return {}
      default:
        throw Error('Unexpected call')
    }
  })
  const post = async (item: Packet) => {
    deliver(item)
    await nextTurn()
  }
  const call = async (command: string, args: Packet = {}, expires = Date.now() + 30000) => {
    const ticket = randomUUID()
    await post({ ticket, command, args, expires })
    return ticket
  }
  const ready = () => broker.fromWindow(target, { action: 'ready' })
  const reply = async (ticket: string, window = target, text = 'Done') =>
    broker.fromWindow(window, { action: 'reply', ticket, result: { text } })
  const bot = () => shortcutKey({ scope: target.scope, generations: target.generations() }, 'bot', 'jasper')
  return { events, answers, broker, flags, call, post, ready, reply, bot, target, studio }
}
test('only the selected, ready window can answer an active shortcut once', async (t) => {
  const s = setup()
  t.after(() => s.broker.close())
  const id = await s.call('open', { bot: s.bot() })
  assert(s.flags.focus)
  assert.equal(s.events.length, 0)
  await s.reply(id)
  s.ready()
  s.ready()
  assert.equal(s.events.length, 1)
  await s.reply(id, { ...s.target })
  await s.reply(randomUUID())
  assert.equal(s.answers.length, 0)
  await s.reply(id)
  await s.reply(id)
  assert.deepEqual(s.answers, [{ ticket: id, action: 'shortcutResult', result: { text: 'Done' } }])
  assert(allowsRead('macShortcut', { action: 'reply' }))
  assert(!allowsRead('macShortcut', { action: 'ask' }))
})

test('Open Bot and Memo cannot run twice when a native ticket is redelivered', async (t) => {
  const s = setup()
  t.after(() => s.broker.close())
  s.ready()
  for (const command of ['open', 'memo']) {
    const packet = { ticket: randomUUID(), command, args: { bot: s.bot() }, expires: Date.now() + 30000 }
    await s.post(packet)
    await s.post(packet)
    await s.reply(packet.ticket)
    await s.post(packet)
    const cancelled = { ...packet, ticket: randomUUID() }
    await s.post(cancelled)
    await s.post({ cancel: cancelled.ticket })
    await s.post(cancelled)
    const fresh = await s.call(command, packet.args)
    await s.reply(fresh)
    assert.deepEqual(
      s.events.flatMap((e) =>
        e.kind === 'macShortcut' && e.request.command === command ? [e.request.ticket] : [],
      ),
      [packet.ticket, cancelled.ticket, fresh],
    )
    assert.equal(s.answers.filter((a) => a.ticket === packet.ticket).length, 1)
    assert(!s.answers.some((a) => a.ticket === cancelled.ticket))
  }
})

test('saved v1 Bots require explicit reselection even if their handles and display names still exist', async (t) => {
  // Logical saved parameters and a separate, fictional v1 sign-in. See
  // LegacyIntents, ShortcutPolicy and VoiceBotCatalog at 96104dafcd.
  assert.equal(legacy.bundleIdentifier, 'com.charlesmcdowell.dispatch')
  const epoch = legacy.defaults['dispatch.shortcut.epoch']
  assert.match(epoch, /^[A-F0-9]{8}(?:-[A-F0-9]{4}){3}-[A-F0-9]{12}$/)
  const digest = legacy.defaults['dispatch.shortcut.account']
  const catalog = legacy.defaults['dispatch.voice.bots']
  assert.deepEqual(
    legacy.savedActions.map((a) => [a.identifier, a.title]),
    [
      ['DispatchOpenBotIntent', 'Open Bot'],
      ['DispatchMemoIntent', 'Send a Memo to Bot'],
    ],
  )
  const s = setup()
  t.after(() => s.broker.close())
  s.target.generations = () => ({ jasper: '', atlas: '', tulip: '' })
  s.ready()
  for (const [i, action] of legacy.savedActions.entries()) {
    const command = i ? 'memo' : 'open'
    const profile = i ? 'tulip' : 'atlas'
    const row = catalog[i]
    assert.equal(row.name, 'Jasper')
    assert.equal(row.key, 'ios-direct::' + profile)
    assert.equal(row.id, Buffer.from(row.account + '\n' + row.key).toString('base64'))
    assert.equal(createHash('sha256').update(row.account.replace('\n', '\0')).digest('hex'), digest)
    const { bot } = action.parameters
    assert.deepEqual(bot, { typeName: 'DispatchBotEntity', id: epoch + ':bot:' + row.key, name: row.name })
    for (const value of [undefined, bot, bot.id, row.id, row.name, row.key, profile]) {
      await s.call(command, { bot: value })
      assert.match(String(s.answers.at(-1)?.error), /selection changed/)
    }
    // A packet refused in the wrong account must stay refused after a switch.
    const id = shortcutKey({ scope: 'studio', generations: s.target.generations() }, 'bot', profile)
    const packet = { command, args: { bot: id }, ticket: randomUUID(), expires: Date.now() + 30000 }
    await s.post(packet)
    assert.match(String(s.answers.at(-1)?.error), /selection changed/)
    s.target.scope = 'studio'
    await s.post(packet)
    s.target.scope = 'current'
  }
  assert(!s.events.some((e) => e.kind === 'macShortcut'))
})

test('a Bot recreated while the gateway starts cannot receive a saved Open Bot or Memo', async (t) => {
  const s = setup()
  t.after(() => s.broker.close())
  const bot = s.bot()
  const open = await s.call('open', { bot })
  const memo = await s.call('memo', { bot })
  s.flags.revision = 'recreated'
  s.ready()
  s.ready()
  assert.deepEqual(
    s.answers.map((a) => a.ticket),
    [open, memo],
  )
  for (const answer of s.answers) assert.match(String(answer.error), /selection changed/)
  assert(!s.events.some((e) => e.kind === 'macShortcut'))
})

test('read-only, expired, unknown and overlapping writes never enter the renderer', async (t) => {
  const s = setup()
  t.after(() => s.broker.close())
  s.ready()
  const args = { bot: s.bot(), message: 'Open the proof' }
  s.flags.write = false
  await s.call('ask', args)
  assert.match(String(s.answers.at(-1)?.error), /writable/)
  s.flags.write = true
  await s.call('deleteBot', args)
  await s.call('ask', args, Date.now() - 500)
  await s.call('ask', args, Date.now() + 300000)
  assert.equal(s.answers.length, 4)
  const first = await s.call('ask', args)
  await s.call('addTask', { title: 'Print' })
  assert.match(String(s.answers.at(-1)?.error), /current shortcut/)
  const read = await s.call('bots')
  assert.equal(s.events.filter((e) => e.kind === 'macShortcut').length, 2)
  await s.reply(read, s.target, '📕'.repeat(66000))
  assert.match(String(s.answers.at(-1)?.error), /too long/)
  await s.reply(first)
  const second = await s.call('ask', args)
  await s.post({ cancel: second })
  await s.reply(second)
  assert(!s.answers.some((a) => a.ticket === second))
  assert.deepEqual(s.events.at(-1), { kind: 'shortcutCancelled', ticket: second })
})

test('changed accounts and Bots invalidate saved choices and in-flight file requests', async (t) => {
  const s = setup()
  t.after(() => s.broker.close())
  s.ready()
  const bot = s.bot()
  const q: ShortcutRequest = {
    command: 'bots',
    scope: s.target.scope,
    generations: s.target.generations(),
    ticket: randomUUID(),
    expires: Date.now() + 50000,
    args: {},
  }
  assert.deepEqual(shortcutTarget(q, 'bot', bot), { profile: 'jasper', id: '' })
  assert.throws(() => shortcutTarget({ ...q, scope: 'another' }, 'bot', bot))
  assert.throws(() => shortcutTarget(q, 'job', bot))
  assert.throws(() => shortcutTarget(q, 'bot', shortcutKey(q, 'bot', '__proto__')))
  let finish!: () => void
  s.target.prepare = async (path, message, valid) => {
    assert(valid())
    assert.equal(path, 'fixture')
    assert.equal(message, 'Test')
    await new Promise<void>((resolve) => {
      finish = resolve
    })
    assert(!valid())
    return []
  }
  const ticket = await s.call('ask', { bot, archive: 'fixture', message: 'Test' })
  s.flags.revision = 'new'
  finish()
  await nextTurn()
  assert.equal(s.answers[0].ticket, ticket)
  assert(s.answers[0].error)
  await s.call('ask', { bot })
  assert.match(String(s.answers.at(-1)?.error), /changed/)
  assert(!s.events.some((e) => e.kind === 'macShortcut'))
  const next = await s.call('ask', { bot: s.bot() })
  s.broker.invalidateProfile(s.target, 'jasper')
  assert.deepEqual(s.events.at(-1), { kind: 'shortcutCancelled', ticket: next })
  const last = await s.call('jobs')
  s.broker.disconnect(s.target)
  assert.deepEqual(s.events.at(-1), { kind: 'shortcutCancelled', ticket: last })
  assert(s.answers.find((a) => a.ticket === last)?.error)
})

const list: TaskList = {
  rev: 4,
  repeats: ['weekly'],
  sections: [{ id: 'press', name: 'Design' }],
  tasks: [
    {
      id: 'one',
      rev: 1,
      title: 'Call studio',
      due: '2028-05-01',
      section: 'press',
      tags: ['paper'],
      status: 'open',
      who: 'me',
    },
    {
      id: 'two',
      rev: 3,
      title: 'Call studio manager',
      due: '2028-05-02T04:10:00Z',
      status: 'open',
      who: 'me',
    },
    {
      id: 'three',
      rev: 1,
      title: 'Deliver',
      due: '2028-05-02',
      status: 'open',
      who: 'together',
      bot: 'jasper',
    },
    { id: 'four', rev: 1, title: 'Closed case', status: 'done' },
  ],
}
test('shortcut task assignment and scheduling use the editor field checks', () => {
  const data = {
    title: '  Send proof  ',
    who: 'bot',
    priority: 1,
    due: '2028-05-01',
    starts: '2028-04-30',
    repeat: 'weekly',
    tags: ['proof'],
  }
  assert.deepEqual(taskFromShortcut(list, { ...data, list: 'design' }, 'jasper'), {
    ...data,
    title: 'Send proof',
    bot: 'jasper',
    section: 'press',
  })
  assert.deepEqual(taskFromShortcut(list, { title: 'Print', who: 'me' }, 'jasper'), {
    title: 'Print',
    who: 'me',
  })
  assert.throws(() => taskFromShortcut(list, { ...data, starts: '2028-04-31' }), /start date/)
  assert.throws(() => taskFromShortcut(list, { ...data, priority: 8 }), /priority/)
  assert.throws(() => taskFromShortcut(list, { ...data, repeat: 'monthly' }), /interval/)
  assert.throws(() => taskFromShortcut(list, { ...data, due: undefined }), /due date/)
  assert.throws(() => taskFromShortcut(list, { ...data, list: 'Unknown' }), /existing task list/)
})

test('Siri files a task in one of your lists by its id and reads it back as a reminder', () => {
  assert.deepEqual(taskListChoices(list), [{ id: 'press', name: 'Design', detail: '' }])
  assert.equal(taskFromShortcut(list, { title: 'Print', who: 'me', list: 'press' }).section, 'press')
  assert.deepEqual(shortcutTask({ id: 't1', rev: 1, title: 'Print', status: 'done', priority: 1, tags: ['a'], due: '2027-07-02', done_at: '2027-07-01T10:00:00Z' }), {
    id: 't1', title: 'Print', notes: '', tags: ['a'], done: true, flagged: true, due: '2027-07-02', finished: '2027-07-01T10:00:00Z',
  })
  for (const command of ['taskLists', 'taskDetails'] as const) assert.equal(shortcutWrites(command), false)
  assert.equal(shortcutWrites('addTask'), true)
})

test('task shortcuts honor local day boundaries, search fields and unambiguous completion', () => {
  const titles = (view: string, query = '') =>
    taskTitles(
      list,
      view,
      query,
      { language: 'en-US', timezone: 'America/Chicago' },
      () => 'Jasper',
      new Date('2028-05-01T16:00:00Z'),
    )
  assert.deepEqual(titles('today'), ['Call studio', 'Call studio manager'])
  assert.deepEqual(titles('today', 'paper'), ['Call studio'])
  assert.deepEqual(titles('upcoming', 'Jasper'), ['Deliver'])
  assert.deepEqual(titles('all', 'Closed case'), [])
  assert.equal(taskToComplete(list, 'call studio').id, 'one')
  assert.equal(taskToComplete(list, 'two').title, 'Call studio manager')
  assert.throws(() => taskToComplete(list, 'Call'), /More than one/)
  assert.throws(() => taskToComplete(list, 'four'), /No matching/)
  assert.throws(
    () =>
      taskToComplete(
        { ...list, tasks: list.tasks.concat({ ...list.tasks[0], id: 'another' }) },
        'Call studio',
      ),
    /More than one/,
  )
})

test('multi-gateway queries combine scoped choices and actions ignore last focus', async t => {
  const s = setup(true)
  t.after(() => s.broker.close())
  s.ready()
  const { studio, broker } = s
  broker.fromWindow(studio, { action: 'ready' })
  const request = await s.call('bots')
  const queries = s.events.flatMap(event => event.kind === 'macShortcut' ? [event.request] : [])
  assert.equal(queries.length, 2)
  for (const [i, target] of [s.target, studio].entries()) {
    const q = queries[i]
    const bot = { id: shortcutKey(q, 'bot', 'jasper'), name: 'Jasper', detail: q.scope }
    await broker.fromWindow(target, { action: 'reply', ticket: q.ticket, result: {
      choices: [bot, { ...bot, id: 'unbound' }], preferred: bot.id,
    } })
  }
  const result = s.answers[0].result as { choices: { id: string }[]; preferred?: string }
  assert.equal(s.answers[0].ticket, request)
  assert.equal(result.preferred, undefined)
  assert.equal(result.choices.length, 2)
  const bot = result.choices[1].id
  const ticket = await s.call('open', { bot })
  const event = s.events.at(-1)!
  assert(event.kind === 'macShortcut' && event.request.scope === 'studio' && s.flags.focus)
  await s.reply(ticket, s.target)
  assert.equal(s.answers.length, 1)
  await s.reply(ticket, studio)
  assert.equal(s.answers.length, 2)
  const size = s.events.length
  await s.call('newChat', { bot, project: shortcutKey(queries[0], 'project', 'jasper', 'paper') })
  await s.call('addTask', { gateway: 'current', bot })
  await s.call('completeTask', { name: 'Print' })
  assert.equal(s.events.length, size)
  await s.call('gateways')
  assert.deepEqual((s.answers.at(-1)?.result as { choices: { id: string }[] }).choices.map(c => c.id),
    ['current', 'studio'])
  // Siri's own request goes to the window used last, or to another one that has Tasks.
  const preferred = async () => {
    await s.call('gateways')
    return (s.answers.at(-1)?.result as { preferred?: string }).preferred
  }
  assert.equal(await preferred(), undefined)
  studio.tasks = () => true
  assert.equal(await preferred(), 'studio')
  s.target.tasks = () => true
  assert.equal(await preferred(), 'current')
  await s.call('getTasks', { gateway: 'studio' })
  const last = s.events.at(-1)!
  assert(last.kind === 'macShortcut' && last.request.scope === 'studio')
})
