import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { nativeShortcuts } from './support/mac-shortcuts'
import { Files } from '../electron/files'
import { MacShares } from '../electron/macShare'
import { MacShortcuts, type ShortcutWindow } from '../electron/macShortcuts'
import {
  choiceCommands,
  shortcutKey,
  type ShortcutRequest,
  type ShortcutResult,
} from '../src/shared/macShortcuts'

test(
  'All ten Swift intents reach the Mac broker with explicit, scoped choices and private attachments',
  { skip: process.platform !== 'darwin' },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'hq-mac-intents-'))
    t.after(() => rm(root, { recursive: true, force: true }))
    const account = { scope: 'studio', generations: { press: 'rev-1', design: 'rev-2' } }
    const bot = shortcutKey(account, 'bot', 'press')
    const preferred = shortcutKey(account, 'bot', 'design')
    const project = shortcutKey(account, 'project', 'press', 'paper')
    const job = shortcutKey(account, 'job', 'press', JSON.stringify(['proof', 'rev-3']))
    const linen = {
      id: 't1',
      title: 'Order linen',
      notes: '',
      tags: [],
      due: '2027-07-02T09:00:00-05:00',
      done: false,
      flagged: true,
    }
    const answers: Partial<Record<ShortcutRequest['command'], ShortcutResult>> = {
      bots: {
        preferred,
        choices: [
          { id: preferred, name: 'Jasper', detail: 'Studio · @design' },
          { id: bot, name: 'Jasper', detail: 'Studio · @press' },
        ],
      },
      projects: { choices: [{ id: project, name: 'Paper', detail: 'Studio · @press' }] },
      jobs: { choices: [{ id: job, name: 'Proof', detail: 'Studio · @press' }] },
      ask: { text: 'Fixture result' },
      addTask: { text: 'Check paper', tasks: [linen] },
      taskLists: { choices: [{ id: 'design', name: 'Design', detail: '' }] },
      taskDetails: { tasks: [linen] },
      getTasks: { values: ['Check paper'] },
      completeTask: { text: 'Check paper' },
      runJob: { text: 'Fixture report' },
    }
    // Only this local window receives requests. No renderer, microphone,
    // system shortcut registration, gateway or scheduler participates.
    const seen: ShortcutRequest[] = []
    const shares = new MacShares(root, () => assert.fail('Shortcut archive entered the Share queue'))
    const files = new Files(root)
    const target: ShortcutWindow = {
      scope: account.scope,
      generations: () => account.generations,
      writable: () => true,
      tasks: () => true,
      prepare: (path, message, writable) => shares.forShortcut(path, message, { root, files, writable }),
      emit(event) {
        if (event.kind !== 'macShortcut') return
        const { request } = event
        if (!choiceCommands.some((name) => name === request.command)) seen.push(request)
        void broker.fromWindow(target, {
          action: 'reply',
          ticket: request.ticket,
          result: answers[request.command] ?? {},
        })
      },
    }
    const broker = new MacShortcuts(
      () => target,
      () => [target],
    )
    const native = await nativeShortcuts(root)
    t.after(() => {
      broker.close()
      shares.close()
      native.stop()
    })
    broker.fromWindow(target, { action: 'ready' })
    broker.start(async (packet) => {
      if (packet.action === 'shortcutNext') return (await native.next()) ?? { closed: true }
      if (packet.action === 'shortcutResult') native.reply(packet)
      return {}
    })
    await native.done()
    const paperTask = { title: 'Check paper', who: 'together', bot, priority: 1, tags: ['stock'] }
    const timed = { ...paperTask, repeat: 'daily', timezone: 'America/Chicago' }
    assert.deepEqual(
      seen.map(({ command, args }) => [command, args]),
      [
        ['open', { bot }],
        ['memo', { bot }],
        ['open', { bot: preferred }],
        ['memo', { bot: preferred }],
        ['newChat', { bot, project, message: 'Review the layout', send: false }],
        ['talk', { bot }],
        ['favorites', {}],
        ['ask', { bot, message: 'Paper size', wait: true }],
        ['addTask', paperTask],
        ['addTask', { ...timed, due: '2027-03-13T09:15:00-06:00' }],
        ['addTask', { ...timed, due: '2027-11-07T01:30:00-06:00' }],
        ['addTask', { ...paperTask, repeat: 'daily', due: '2027-11-07' }],
        ['getTasks', { view: 'all', query: 'paper' }],
        ['completeTask', { name: 'Check paper' }],
        ['runJob', { job, wait: true }],
        ['taskLists', { gateway: account.scope }],
        [
          'addTask',
          {
            title: 'Order linen',
            who: 'me',
            list: 'design',
            repeat: 'weekdays',
            due: '2027-07-02T09:00:00-05:00',
            timezone: 'America/Chicago',
            message: 'Order linen',
            gateway: account.scope,
          },
        ],
        ['taskDetails', { ids: ['t1'], gateway: account.scope }],
      ],
    )
    const [paper] = seen.find((q) => q.command === 'ask')!.files!
    assert.equal(paper.name, 'Paper.txt')
    assert.equal(await readFile(paper.path!, 'utf8'), 'A4')
    assert.deepEqual(
      seen.at(-2)!.files!.map((file) => file.name),
      ['Paper.txt'],
    )
    assert.equal(
      (await readdir(root)).some((name) => name.startsWith('HQBot-Share-')),
      false,
    )
  },
)
