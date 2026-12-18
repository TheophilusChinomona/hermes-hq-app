import assert from 'node:assert/strict'
import { mkdtemp, readFile, realpath, mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { agentOperations, localProfile } from '../electron/agent'
import { localSource } from '../electron/connection'
import { Profiles } from '../electron/profiles'
import { topicsFromHelp } from '../electron/terminal'
import { activeTerminalSetting, categoryOf, matchField, parseSetting, type AgentField, type SettingValue } from '../src/shared/agent'

test('setting searches understand labels, paths and punctuation, and keep values out of matches', () => {
  const field: AgentField = {
    key: 'model_context_length',
    description: 'Number of tokens',
    kind: 'number',
    value: 8192,
    custom: true,
    whole: true,
  }
  for (const query of ['model.context_length', 'window', 'tokens number', 'context-window'])
    assert(matchField(field, query))
  assert.equal(matchField(field, '8192'), false)
  assert.equal(categoryOf('agent.reasoning_effort'), 'models')
  assert.equal(categoryOf('agent.max_turns'), 'behavior')
  assert.equal(categoryOf('auxiliary.voice_chat.provider'), 'auxiliary')
  assert.equal(categoryOf('desktop.repo_scan_enabled'), 'workspace')
  assert.equal(categoryOf('experimental_new_item'), 'other')
  assert.equal(parseSetting(field, '12').value, 12)
  assert.ok(parseSetting(field, '2.2').error)
  assert.ok(parseSetting(field, 'Infinity').error)
  assert.ok(parseSetting(field, '').error)
  assert.equal(parseSetting({ ...field, original: null }, '').value, null)
  assert.equal(parseSetting({ ...field, whole: false }, '0.375').value, 0.375)
  const list: AgentField = { ...field, kind: 'list' }
  assert.ok(parseSetting(list, '[{"secret":"no"}]').error)
  assert.ok(parseSetting(list, '[1e400]').error)
  assert.deepEqual(parseSetting(list, '[1,"phone",false]').value, [1, 'phone', false])
})

test('CLI reference reads wrapped descriptions, excludes flags and handles aliases', () => {
  const info = topicsFromHelp(
    'usage: hermes\n\x1b[32mpositional arguments:\x1b[0m\n  {tasks,profile}\n    tasks (jobs)   Manage running\n                   jobs\n    profile       Local Bots\n\noptions:\n    --token  Argument\n    ignored     not a topic',
  )
  assert.deepEqual(info.topics, [
    { name: 'tasks', summary: 'Manage running jobs' },
    { name: 'profile', summary: 'Local Bots' },
  ])
  assert.ok(!info.text.includes('\x1b'))
})

const local = { skip: !localSource() && 'Requires the local Hermes source installation' }
async function disposable(
  run: (ctx: {
    ops: ReturnType<typeof agentOperations>
    profiles: Profiles
    home: string
    other: string
  }) => Promise<void>,
) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'hq-agent-unit-')))
  const home = join(root, '.hermes')
  const other = join(home, 'profiles', 'other')
  const old = process.env.HERMES_HOME,
    oldBoard = process.env.HERMES_KANBAN_HOME
  try {
    await mkdir(other, { recursive: true })
    await writeFile(
      join(home, 'config.yaml'),
      'agent:\n  max_turns: 8\nmemory:\n  nudge_interval: 6\nauxiliary:\n  vision:\n    api_key: dummy-hidden-vision-unit\nterminal:\n  cwd: ${HQ_FIXTURE_WORKDIR}\n',
    )
    await writeFile(join(other, 'config.yaml'), 'agent:\n  max_turns: 7\n')
    process.env.HERMES_HOME = home
    process.env.HERMES_KANBAN_HOME = home
    const profiles = new Profiles(() => {
      throw new Error('No gateway in the unit suite')
    })
    for (const [name, path] of [
      ['default', home],
      ['other', other],
    ])
      profiles.rows.set(name, { name, path })
    await run({ ops: agentOperations(profiles), profiles, home, other })
  } finally {
    if (old === undefined) delete process.env.HERMES_HOME
    else process.env.HERMES_HOME = old
    if (oldBoard === undefined) delete process.env.HERMES_KANBAN_HOME
    else process.env.HERMES_KANBAN_HOME = oldBoard
    await rm(root, { force: true, recursive: true, maxRetries: 5 })
  }
}

test('local profile operations require the canonical home and refuse symlinked profiles', local, () =>
  disposable(async ({ profiles, home, other }) => {
    assert.equal(localProfile(profiles, 'default').home, home)
    assert.equal(localProfile(profiles, 'other').home, other)
    profiles.rows.set('other', { path: home, name: 'other' })
    assert.throws(() => localProfile(profiles, 'other'), /matching profile/)
    const path = join(home, 'profiles', 'linked')
    await symlink(other, path)
    profiles.rows.set('linked', { name: 'linked', path })
    assert.throws(() => localProfile(profiles, 'linked'), /matching profile/)
    assert.throws(() => localProfile(profiles, '../other'), /matching profile/)
  }),
)

test(
  'settings reject protected, malformed, unknown and stale writes, preserve references and serialize racing saves',
  local,
  () =>
    disposable(async ({ ops, home, other }) => {
      const profile = 'default'
      const snapshot = await ops.agentConfig({ profile })
      const config = join(home, 'config.yaml')
      const before = await readFile(config, 'utf8')
      const find = (key: string) => snapshot.fields.find((f) => f.key === key)!
      assert.equal(find('auxiliary.vision.api_key').disabled, 'protected')
      assert.equal(find('terminal.cwd').disabled, 'reference')
      assert.ok(!JSON.stringify(snapshot).includes('dummy-hidden'))
      assert.ok(!JSON.stringify(snapshot).includes('HQ_FIXTURE_WORKDIR'))
      const { revision } = snapshot
      assert.equal((await ops.agentConfig({ profile })).revision, revision)
      const invalid: Record<string, SettingValue>[] = [
        { 'agent.max_turns': true },
        { 'sessions.auto_archive_days': 0 },
        { 'sessions.auto_archive_days': 1.5 },
        { 'auxiliary.vision.api_key': 'local' },
        { 'terminal.cwd': 'override' },
        { 'compression.threshold': 3 },
        { 'unrecognized.field': 4 },
        { 'local_runtime.detect_ports': [0, 5000] },
      ]
      for (const changes of invalid)
        await assert.rejects(
          ops.agentUpdate({ profile, revision, changes }),
          /Invalid value|dedicated Hermes|ratio|unavailable/,
        )
      assert.equal(await readFile(config, 'utf8'), before)
      const results = await Promise.allSettled(
        [18, 19].map((n) => ops.agentUpdate({ profile, revision, changes: { 'agent.max_turns': n } })),
      )
      assert.deepEqual(
        results.map((r) => r.status),
        ['fulfilled', 'rejected'],
      )
      assert.ok(results[1].status === 'rejected' && /Another client/.test(results[1].reason.message))
      const saved = await readFile(config, 'utf8')
      assert.match(saved, /max_turns: 18\b/)
      assert.ok(saved.includes('${HQ_FIXTURE_WORKDIR}') && saved.includes('dummy-hidden-vision-unit'))
      assert.match(await readFile(join(other, 'config.yaml'), 'utf8'), /max_turns: 7\b/)
    }),
)

test(
  'Hermes console confirmations expire on mismatch, bind to profile and command, and cannot be replayed',
  local,
  () =>
    disposable(async ({ ops, home, other }) => {
      const profile = 'default',
        line = 'config set memory.nudge_interval 14'
      await assert.rejects(ops.agentRun({ profile, line, confirmed: true }), /Review this command/)
      assert.equal((await ops.agentRun({ profile, line })).status, 'confirm_required')
      await assert.rejects(ops.agentRun({ profile: 'other', line, confirmed: true }), /Review this command/)
      await assert.rejects(
        ops.agentRun({ profile, line: line + '0', confirmed: true }),
        /Review this command/,
      )
      await assert.rejects(ops.agentRun({ profile, line, confirmed: true }), /Review this command/)
      assert.equal((await ops.agentRun({ profile, line })).status, 'confirm_required')
      assert.equal((await ops.agentRun({ profile, line, confirmed: true })).status, 'ok')
      await assert.rejects(ops.agentRun({ profile, line, confirmed: true }), /Review this command/)
      assert.ok((await readFile(join(home, 'config.yaml'), 'utf8')).includes('nudge_interval: 14'))
      assert.ok(!(await readFile(join(other, 'config.yaml'), 'utf8')).includes('nudge_interval'))
      await assert.rejects(
        ops.agentRun({ profile, line: 'config set delegation.api_key plain-test-secret' }),
        /credentials/,
      )
      await assert.rejects(ops.agentRun({ profile, line: '--profile other version' }), /Select the Bot/)
      await assert.rejects(ops.agentRun({ profile, line: 'version\nversion' }), /single/)
    }),
)

test('terminal image choices follow the configured backend without hiding common controls', () => {
  const keys = ['docker','singularity','modal','daytona','vercel']
  for (const backend of [undefined,'local','ssh',...keys,'vercel_sandbox','managed_modal']) {
    const supported = backend==='vercel_sandbox'?'vercel':backend==='managed_modal'?'modal':backend
    const images = keys.filter(name => activeTerminalSetting('terminal.'+name+'_image',backend))
    assert.deepEqual(images,supported && keys.includes(supported) ? [supported] : [])
    assert.ok(activeTerminalSetting('terminal.cwd',backend))
    assert.ok(activeTerminalSetting('agent.image_input_mode',backend))
  }
})
