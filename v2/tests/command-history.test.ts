import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CommandHistory } from '../electron/commandHistory'
import { HermesCommands } from '../electron/hermesCommands'
import type { CanonicalSnapshot } from '../vendor/hermes/gateway-contract.generated'
import type { GatewayClient } from '../vendor/hermes/node/gateway-client'
import { allowsRead } from '../src/shared/readOnly'

test('results follow a verified stored session and task receipt across a rotated ID, not the active profile', () => {
  const history = new CommandHistory()
  history.attach('a', 'old', 'saved')
  const id = history.start('a', 'old', '/bg report', 'bg')
  history.accept(id, 'bg_1')
  history.complete('b', 'bg', 'bg_1', 'Other profile')
  history.complete('a', 'btw', 'bg_1', 'Different operation')
  assert.equal(history.list('a', 'old')[0].state, 'waiting')
  history.disconnect('a')
  assert.equal(history.list('a', 'old')[0].state, 'lost')
  history.attach('a', 'new', 'saved')
  history.complete('a', 'bg', 'bg_1', 'The report')
  history.complete('a', 'bg', 'bg_1', 'Repeated result')
  assert.equal(history.list('a', 'new')[0].text, 'The report')
  assert.equal(history.list('a', 'unrelated').length, 0)
  assert.equal(history.list('b', 'old').length, 0)
  history.forget('a', 'new')
  assert.equal(history.list('a', 'old').length, 0)
})

test('early, duplicate, refused and unconfirmed results stay encrypted and survive reopening', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'hq-side-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  let identity = 'test-home'
  const cipher = {
    isEncryptionAvailable: () => true,
    encryptString: (s: string) => Buffer.from(s).reverse(),
    decryptString: (b: Buffer) => Buffer.from(b).reverse().toString(),
  }
  const make = () =>
    new CommandHistory(
      () => identity,
      () => {},
      { root, cipher },
    )
  const history = make()
  const id = history.start('a', 'main', '/side secret question', 'btw')
  assert.throws(() => history.start('a', 'main', '/side secret question', 'btw'), /already/)
  history.complete('a', 'btw', 'btw_early', 'Early answer')
  history.complete('a', 'btw', 'btw_early', 'Duplicate')
  history.accept(id, 'btw_early')
  const later = history.start('a', 'main', '/bg slow', 'bg')
  history.accept(later, 'bg_late')
  const failure = history.start('a', 'main', '/status', 'report')
  history.finish(failure, 'Unavailable', 'failed')
  const file = readFileSync(join(root, 'command-history.bin'))
  assert.equal(file.includes('secret question'), false)
  assert.equal(file.includes('Early answer'), false)
  const next = make()
  assert.deepEqual(
    next.list('a', 'main').map((r) => r.state),
    ['failed', 'lost', 'done'],
  )
  next.complete('a', 'bg', 'bg_late', 'error: disabled')
  assert.equal(next.list('a', 'main')[1].state, 'failed')
  assert.equal(next.list('a', 'main')[2].text, 'Early answer')
  identity = 'different account'
  assert.deepEqual(next.list('a', 'main'), [])
  next.forget('a')
  identity = 'test-home'
  assert.deepEqual(make().list('a', 'main'), [])
})

function commands() {
  let response: unknown
  let enabled = true
  const calls: string[] = []
  const history = new CommandHistory()
  const client = {
    request: async (method: string) => {
      calls.push(method)
      if (method === 'commands.catalog')
        return {
          pairs: ['goal', 'plugin', 'yolo', 'notes', 'status', 'cron', 'bg', 'btw', 'queue', 'reasoning'].map((k) => [
            '/' + k,
            k,
          ]),
          plugin_commands: { plugin: 'Plugin' },
          skills: { '/notes': {} },
          commands: { '/cron': { slash_exec: true }, '/goal': { slash_exec: true } },
          retired: enabled ? {} : { '/plugin': 'Retired' },
        }
      return response
    },
  } as unknown as GatewayClient
  const service = new HermesCommands({
    client: () => client,
    current: (profile, sid) => profile === 'a' && sid === 'main',
    snapshot: async () =>
      ({ session_id: 'main', execution_generation: 1, revision: 1, info: {} }) as CanonicalSnapshot,
    history: () => history,
  })
  const q = {
    profile: 'a',
    sid: 'main',
    name: 'plugin',
    command: '/plugin review',
    revision: 1,
    generation: 1,
    reviewed: true,
  }
  return {
    service,
    q,
    calls,
    history,
    answer: (v: unknown) => (response = v),
    retire: () => (enabled = false),
  }
}

test('goal continuation requires current review and cannot run unrelated goal operations', async () => {
  const { service, q, answer, calls } = commands()
  const request = { ...q, name: 'goal', command: '/goal Continue building' }
  await assert.rejects(service.run({ ...request, reviewed: false }), /Review/)
  await assert.rejects(service.run({ ...request, revision: 0 }))
  for (const command of ['/goal gate add echo', '/goal clear', '/goal continue\nclear'])
    await assert.rejects(service.run({ ...request, command }))
  assert.equal(calls.includes('slash.exec'), false)
  answer({ type: 'exec', output: 'No goal to resume.' })
  assert.deepEqual(await service.run(request), { kind: 'output', text: 'No goal to resume.' })
  assert.equal(calls.filter((v) => v === 'slash.exec').length, 1)
})

test('plugin expansion is model-only, requires a specific review, expires on revocation and cannot be replayed as a new input', async () => {
  const { service, q, answer, calls, history, retire } = commands()
  answer({ type: 'send', message: 'Hidden model instructions', notice: 'Review first.' })
  const reply = await service.run(q)
  assert.equal(reply.kind, 'message')
  assert.doesNotMatch(JSON.stringify([reply, history.list('a', 'main')]), /Hidden model/)
  assert.equal((await service.expand('a', 'main', q.command, 'once', reply.token)).body, 'Hidden model instructions')
  await assert.rejects(service.expand('a', 'main', q.command, 'twice', reply.token), /expired/)
  await assert.rejects(service.expand('a', 'main', '/plugin other', 'once', reply.token), /expired/)
  await assert.rejects(service.expand('a', 'main', q.command, 'once'), /available/)
  assert.equal(calls.filter((v) => v === 'command.dispatch').length, 1)
  retire()
  await assert.rejects(service.expand('a', 'main', q.command, 'once', reply.token), /Retired/)
})

test('reports, drafts, aliases and failures do not become prompts or bypass the reviewed command', async () => {
  const { service, q, answer, calls } = commands()
  answer({ type: 'prefill', message: 'Unsent draft' })
  assert.deepEqual(await service.run(q), { kind: 'prefill', draft: 'Unsent draft', notice: '' })
  answer({ type: 'alias', target: 'yolo' })
  await assert.rejects(service.run(q), /yolo/)
  answer({ type: 'alias', target: 'plugin' })
  await assert.rejects(service.run(q), /circular/)
  answer({ type: 'alias', target: 'notes' })
  assert.deepEqual(await service.run(q), { kind: 'alias', command: '/notes review' })
  answer({ type: 'plugin', status: 'error', output: 'No access' })
  await assert.rejects(service.run(q), /No access/)
  await assert.rejects(service.run({ ...q, name: 'cron', command: '/cron remove 1' }), /list/)
  await assert.rejects(service.run({ ...q, name: 'yolo', command: '/yolo' }), /available/)
  await assert.rejects(service.run({ ...q, revision: 4 }), /changed/)
  assert.ok(!calls.some((m) => ['prompt.submit', 'config.set', 'slash.exec'].includes(m)))
  assert.equal(allowsRead('chatCommand', q), false)
  assert.equal(allowsRead('modelChange', { ...q, action: 'access' }), false)
  assert.equal(allowsRead('commandHistory', q), true)
})

test('busy work keeps a visible receipt across pruning and accepts a late result once', () => {
  const history = new CommandHistory()
  const id = history.start('a', 'main', '/bg long task', 'bg')
  history.accept(id, 'receipt')
  for (let i = 0; i < 220; i++) history.finish(history.start('a', 'main', '/status', 'report'), 'done ' + i)
  assert.equal(history.list('a', 'main').at(-1)?.id, id)
  assert.throws(() => history.start('a', 'main', '/bg long task', 'bg'), /already running/)
  history.complete('a', 'bg', 'receipt', 'Late answer')
  history.complete('a', 'bg', 'receipt', 'Duplicate')
  assert.equal(history.list('a', 'main').filter((row) => row.id === id).length, 1)
  assert.equal(history.list('a', 'main')[0].text, 'Late answer')
  assert.ok(history.start('a', 'main', '/bg long task', 'bg'))
})
