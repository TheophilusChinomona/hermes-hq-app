import test from 'node:test'
import assert from 'node:assert/strict'
import {
  approvalRequest,
  commandInput,
  commandOptions,
  commandRefusal,
  commandTrigger,
  queueCommand,
  reasoningCommand,
  resolveCommand,
  type CommandCatalog,
} from '../src/shared/hermesCommands'

const catalog: CommandCatalog = {
  pairs: [
    'model',
    'notes',
    'queue',
    'btw',
    'status',
    'yolo',
    'tools',
    'cron',
    'kanban',
    'curator',
    'reload',
    'plugin',
    'system',
    'insights',
    'draft',
  ].map((name) => ['/' + name, name]),
  canon: {
    '/m': '/model',
    '/qa': '/q',
    '/yolo': '/notes',
    '/old': '/plugin',
    '/loop': '/loop2',
    '/loop2': '/loop',
  },
  skills: { '/notes': { origin: 'user' } },
  plugin_commands: { plugin: 'Plugin notes' },
  plugin_busy_commands: ['plugin'],
  retired: { '/old': 'Use /notes instead.' },
  commands: {
    '/model': { desktop: 'hidden', slash_exec: false },
    '/tools': { desktop: 'terminal', slash_exec: false },
    '/kanban': { slash_exec: true },
    '/cron': { slash_exec: true },
    '/curator': { slash_exec: true },
    '/insights': { slash_exec: false },
    '/system': { desktop: 'terminal' },
    '/draft': { slash_exec: false },
  },
}

test('aliases resolve in the current catalog and cannot override session actions or resurrect retired commands', () => {
  assert.equal(resolveCommand(catalog, '/M').name, 'model')
  assert.equal(resolveCommand(catalog, '/QA').name, 'queue')
  assert.equal(resolveCommand(catalog, '/YOLO').kind, 'local')
  assert.equal(resolveCommand(catalog, '/YOLO').name, 'yolo')
  assert.equal(resolveCommand(catalog, '/side').name, 'btw')
  assert.equal(resolveCommand(catalog, '/plugin').busy, true)
  assert.equal(resolveCommand(catalog, '/notes').kind, 'skill')
  assert.match(resolveCommand(catalog, '/old').refusal!, /instead/)
  for (const word of ['/loop', '/draft', '/system', '/insights', '/unknown', '/constructor', '/__proto__'])
    assert.equal(resolveCommand(catalog, word).kind, 'unavailable', word)
  assert.equal(resolveCommand({ ...catalog, commands: {} }, '/cron').kind, 'unavailable')
  assert.equal(resolveCommand({ ...catalog, retired: { queue: 'Removed' } }, '/q').refusal, 'Removed')
  assert.equal(commandInput('Use /btw')?.word, undefined)
  assert.deepEqual(commandInput(' /YOLO   off '), { word: '/yolo', arg: 'off' })
  assert.equal(commandInput('/path/to/data'), undefined)
})

test('only supported report arguments and dedicated actions are allowed', () => {
  const refused = (name: string, arg: string) => commandRefusal(catalog, resolveCommand(catalog, name), arg)
  for (const [name, arg] of [
    ['tools', 'list'],
    ['cron', 'list'],
    ['kanban', 'show task-8'],
    ['curator', 'status'],
    ['reload', 'mcp'],
    ['status', ''],
  ])
    assert.equal(refused(name, arg), undefined, name)
  for (const [name, arg] of [
    ['cron', 'run test'],
    ['tools', 'disable all'],
    ['kanban', 'move'],
    ['kanban', 'list\nmove'],
    ['curator', 'run'],
    ['reload', 'env'],
    ['status', 'write'],
    ['yolo', 'enable everything'],
  ])
    assert.ok(refused(name, arg), name)
  const restricted = {
    ...catalog,
    commands: { '/kanban': { slash_exec: true, desktop_subcommands: ['help'] } },
  }
  assert.ok(commandRefusal(restricted, resolveCommand(restricted, '/kanban'), 'stats'))
})

test('queue controls and model instructions remain separate', () => {
  for (const text of ['', 'list', 'LIST']) assert.equal(queueCommand(text), 'list')
  for (const text of ['rm 1', 'edit 2 fix text', 'move 2 1', 'clear'])
    assert.equal(queueCommand(text), 'manage')
  for (const text of ['move -1 1', 'rm ten', 'edit 0', '--help', 'delete 2', 'clear all', 'move 1'])
    assert.equal(queueCommand(text), 'invalid', text)
  for (const text of ['list the files', 'outline a plan for Friday'])
    assert.equal(queueCommand(text), 'message')
  assert.deepEqual(reasoningCommand('high'), { value: 'high', scope: 'session', display: false })
  assert.equal(reasoningCommand('high --global')?.scope, 'global')
  assert.equal(reasoningCommand('hide')?.scope, 'global')
  for (const arg of ['hide --session', '--global --session high', 'invented', ''])
    assert.equal(reasoningCommand(arg), undefined)
})

test('caret completions keep UTF-16 offsets, gateway scalar offsets, aliases and suffixes separate', () => {
  const options = (value: string) =>
    commandOptions(catalog, commandTrigger(value, value.length)!, ['/status'])
  assert.equal(options('/')[0].label, '/status')
  assert.equal(options('/mo')[0].value, '/model')
  assert.equal(options('/si')[0].value, '/side')
  assert.equal(options('/ins').length, 0)
  assert.equal(options('Use /mo').length, 0)
  assert.deepEqual(options('🍋 Use /no')[0], {
    start: 7,
    end: 10,
    label: '/notes',
    detail: 'notes',
    value: '/notes',
    rank: 100,
  })
  for (const text of ['https://example.org/no', './no', 'go/to/no', '@file:/no', 'C:/no', 'x/no'])
    assert.equal(commandTrigger(text, text.length), undefined, text)
  const text = '/model 🍋 st'
  const trigger = commandTrigger(text + ' later', text.length)!
  const [pick] = commandOptions(catalog, trigger, [], { replace_from: 9, items: [{ text: 'studio' }] })
  assert.equal(pick.start, 10)
  assert.equal(
    text.slice(0, pick.start) + pick.value + (text + ' later').slice(pick.end),
    '/model 🍋 studio later',
  )
  assert.equal(commandOptions(catalog, trigger, [], { replace_from: 1, items: [{ text: 'oops' }] }).length, 0)
})

test('approval commands never use a plain message, including addressed and queued text', () => {
  for (const value of [
    '/yolo',
    ' /YOLO off',
    '@atlas /yolo on',
    '@luna @atlas /approvals status',
    '/q /yolo',
    '/queue /q /yolo on',
  ])
    assert.equal(approvalRequest(value), true, value)
  for (const value of ['What is /yolo?', 'I wrote /approvals', '/yolotest', '/approvals.md', '/notes /yolo'])
    assert.equal(approvalRequest(value), false, value)
})

test('undo and retry stay local even when generic slash execution is unavailable', () => {
  for (const name of ['undo', 'retry']) {
    const match = resolveCommand({ canon: { ['/' + name]: '/goal' } }, '/' + name)
    assert.equal(match.kind, 'local')
    assert.equal(match.name, name)
    assert.equal(commandRefusal({}, match, ''), undefined)
    for (const arg of ['0', '-1', '1.5', 'text', '01']) assert.ok(commandRefusal({}, match, arg))
    assert.equal(!!commandRefusal({}, match, '2'), name === 'retry')
  }
})
