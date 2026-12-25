import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import test from 'node:test'
import { cardProblems, remoteKanban } from '../electron/remoteKanban'
import type { GatewayHttp } from '../electron/gatewayHttp'
import { blockReason, cardLine, runningFor, wontRun } from '../src/shared/kanbanCare'

const now = 1_800_000_000_000
const ago = (seconds: number) => now / 1000 - seconds

test('a card says why it waits, that it will never start, or how long it has run', () => {
  assert.equal(blockReason('needs_input'), 'Needs your input')
  assert.equal(blockReason('new_kind'), 'Needs you')
  assert.deepEqual(
    ['', 30, 750, 10_900, 90_000, 200_000].map((s) => runningFor(s === '' ? null : ago(Number(s)), now)),
    ['', 'Just started', '12 min', '3 hr', '1 day', '2 days'],
  )
  assert.deepEqual(cardLine({ status: 'blocked', blockKind: 'dependency' }, now), {
    text: 'Waiting on another task',
    alert: true,
  })
  assert.deepEqual(cardLine({ status: 'ready', fallback: '' }, now), {
    text: 'No one assigned, won’t run',
    alert: true,
  })
  assert.deepEqual(cardLine({ status: 'running', startedAt: ago(750) }, now), {
    text: 'Running 12 min',
    alert: false,
  })
  assert.deepEqual(cardLine({ status: 'running' }, now), { text: 'Running', alert: false })
  assert.equal(cardLine({ status: 'todo' }, now), undefined)
  // A default Bot runs it, and a setting that could not be read is no reason for a warning.
  for (const card of [{ fallback: 'otto' }, { fallback: undefined }, { fallback: '', assignee: 'ivy' }])
    assert(!wontRun({ status: 'ready', ...card }))
})

test('gateway warnings keep only known actions and hide credentials', () => {
  const [problem, other] = cardProblems([
    {
      kind: 'x',
      severity: 'error',
      title: 'Worker crashed',
      detail: 'token ghp_' + 'a'.repeat(36),
      count: 3,
      actions: [
        { kind: 'reclaim', label: 'Reclaim' },
        { kind: 'open_url', label: 'Open' },
        { kind: 'cli_hint', label: 'Check', payload: { command: 'hermes doctor' } },
        null,
      ],
    },
    { title: 'Waiting', severity: 'odd', count: 'many' },
    {},
  ])
  assert.deepEqual(
    [problem.severity, problem.count, problem.actions],
    [
      'error',
      3,
      [
        { kind: 'reclaim', label: 'Reclaim' },
        { kind: 'cli_hint', label: 'Check', command: 'hermes doctor' },
      ],
    ],
  )
  assert(!problem.detail.includes('ghp_' + 'a'.repeat(36)))
  assert.deepEqual(other, { severity: 'warning', title: 'Waiting', detail: '', count: 1, actions: [] })
  assert.deepEqual(cardProblems('no'), [])
})

test('a remote board carries block reasons, run times and the default Bot, read once a minute', async () => {
  let settings = 0,
    fail = false
  const card = {
    id: 'c1',
    title: 'Fold',
    status: 'blocked',
    block_kind: 'needs_input',
    started_at: 10,
    current_run_started_at: 20,
    last_failure_error: 'Out of paper',
    diagnostics: [{ title: 'Waiting on you', severity: 'warning' }],
  }
  const http: GatewayHttp = async ({ path }) => {
    if (path.endsWith('/orchestration')) {
      settings++
      if (fail) throw Error('offline')
      return { default_assignee: ' ' }
    }
    if (path.endsWith('/boards'))
      return { current: 'default', boards: [{ slug: 'default', name: 'Default' }] }
    if (path.endsWith('/board')) return { columns: [{ name: 'blocked', tasks: [card] }] }
    if (path.endsWith('/log')) return { content: '' }
    return { task: card }
  }
  const make = () =>
    remoteKanban(
      http,
      (async () => Buffer.alloc(0)) as never,
      (async () => ({})) as never,
      { known: () => true },
      () => 'one',
    )
  const ops = make()
  const board = await ops.agentBoard({ profile: 'default' })
  assert.deepEqual(
    [board.fallback, board.tasks[0].blockKind, board.tasks[0].startedAt],
    ['', 'needs_input', 20],
  )
  const detail = await ops.agentTask({ profile: 'default', board: 'default', id: 'c1' })
  assert.deepEqual(
    [detail.fallback, detail.lastError, detail.problems?.[0].title, detail.startedAt],
    ['', 'Out of paper', 'Waiting on you', 20],
  )
  assert.equal(settings, 1)
  fail = true
  assert.equal('fallback' in (await make().agentBoard({ profile: 'default' })), false)
})

test('the local helper reads the same things from older and newer boards without failing the card', () => {
  const output = execFileSync(
    'python3',
    [
      '-c',
      `
import json, runpy, sqlite3, sys
from types import SimpleNamespace
m = runpy.run_path('electron/agent.py')
m['card_problems'].__globals__['safe_text'] = lambda value: value or ''
def table(columns, *values):
    conn = sqlite3.connect(':memory:'); conn.row_factory = sqlite3.Row
    conn.execute(f'create table tasks({columns})')
    conn.execute(f"insert into tasks values({','.join('?' * len(values))})", values)
    return conn
def care(conn):
    rows = conn.execute('select * from tasks').fetchall()
    return m['card_care'](rows[0], m['run_starts'](conn, rows))
new = table('id,block_kind,started_at,current_run_id', 'a', 'transient', 5, 3)
new.execute('create table task_runs(id,started_at)'); new.execute('insert into task_runs values(3,9)')
missing = table('id,started_at,current_run_id', 'a', 5, 3)
import os, tempfile
from pathlib import Path
# A Bot of its own opens the shared board. The primary profile's setting decides.
def fallback(primary, bot=None):
    with tempfile.TemporaryDirectory() as root:
        home = Path(root); profile = home / 'profiles' / 'ivy'; profile.mkdir(parents=True)
        if primary is not None: (home / 'config.yaml').write_text(primary)
        (profile / 'config.yaml').write_text(json.dumps({'kanban': {'default_assignee': 'wren'}}))
        os.environ['HERMES_HOME'] = str(profile if bot else home)
        return m['default_card_bot']()
def load(text):
    if text == 'broken': raise ValueError()
    return json.loads(text)
sys.modules['yaml'] = SimpleNamespace(safe_load=load)
named = [fallback('{"kanban": {"default_assignee": " otto "}}', bot) for bot in (None, 'ivy')]
unknown = [fallback('{}', 'ivy'), fallback(None), fallback('broken')]
api = SimpleNamespace(_compute_task_diagnostics=lambda conn, task_ids: {task_ids[0]: [
    {'severity': 'critical', 'title': 'Crashed', 'count': 2, 'actions': [{'kind': 'cli_hint', 'label': 'Check', 'payload': {'command': 'hermes doctor'}}, {'kind': 'reclaim', 'payload': 'text'}, 'odd', {'kind': 'other'}]}, 'odd']})
for name in ('plugins', 'plugins.kanban', 'plugins.kanban.dashboard'): sys.modules[name] = SimpleNamespace(plugin_api=api)
found = m['card_problems'](new, 'a')
api._compute_task_diagnostics = None
print(json.dumps([care(new), care(missing), care(table('id', 'a')), named, unknown, found, m['card_problems'](new, 'a')]))
`,
    ],
    { encoding: 'utf8' },
  )
  assert.deepEqual(JSON.parse(output), [
    { blockKind: 'transient', startedAt: 9 },
    { startedAt: 5 },
    {},
    ['otto', 'otto'],
    ['', '', null],
    [
      {
        severity: 'error',
        title: 'Crashed',
        detail: '',
        count: 2,
        actions: [
          { kind: 'cli_hint', label: 'Check', command: 'hermes doctor' },
          { kind: 'reclaim', label: 'reclaim' },
        ],
      },
    ],
    [],
  ])
})
