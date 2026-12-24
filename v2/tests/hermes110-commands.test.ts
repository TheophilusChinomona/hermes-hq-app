import assert from 'node:assert/strict'
import test from 'node:test'
import { commandFiles, filesRefusal, invalidParams, oldFilesGateway } from '../electron/commandFiles'
import { CommandHistory } from '../electron/commandHistory'
import { HermesCommands } from '../electron/hermesCommands'
import type { CanonicalSnapshot } from '../vendor/hermes/gateway-contract.generated'
import type { GatewayClient } from '../vendor/hermes/node/gateway-client'
import { fileRoute, goalStep, loopStep, needsReview, runsWhileBusy } from '../src/shared/commandPlan'
import { commandRefusal, resolveCommand } from '../src/shared/hermesCommands'
import type { Attachment } from '../src/shared/types'

const names = ['goal', 'loop', 'review', 'refine', 'btw', 'bg', 'status', 'notes']
const catalog = {
  pairs: names.map((n): [string, string] => ['/' + n, n]),
  skills: { '/notes': { origin: 'user' } },
  commands: Object.fromEntries(['goal', 'loop', 'review', 'refine', 'status'].map((n) => ['/' + n, { slash_exec: true }])),
}
const picture: Attachment = { id: 'p1', name: 'chart.png', path: '/Users/me/chart.png', mime: 'image/png', bytes: 4 }
const staged = { images: [{ path: '/srv/chart.png', mime: 'image/png' }], refs: ['@file:/srv/brief.txt'], memo: '', context: '' }

function setup(answer: (method: string, params: Record<string, unknown>) => unknown, running = false) {
  const calls: { method: string; params: Record<string, unknown> }[] = []
  const client = {
    request: async (method: string, params: Record<string, unknown>) => {
      if (method === 'commands.catalog') return catalog
      calls.push({ method, params })
      return answer(method, params)
    },
  } as unknown as GatewayClient
  const history = new CommandHistory()
  let staging = 0
  const service = new HermesCommands({
    client: () => client,
    current: () => true,
    snapshot: async () =>
      ({ session_id: 'main', execution_generation: 1, revision: 1, running, info: {} }) as unknown as CanonicalSnapshot,
    history: () => history,
    stage: async () => { staging++; return staged as never },
  })
  const run = (command: string, files?: Attachment[]) =>
    service.run({ profile: 'otto', sid: 'main', name: command.slice(1).split(' ')[0], command, revision: 1, generation: 1, reviewed: true, files })
  return { run, calls, staged: () => staging }
}

test('goal and loop words follow the order Hermes reads them', () => {
  for (const [arg, step] of [
    ['', 'status'], ['show', 'status'], ['continue 40', 'resume'], ['pause', 'pause'], ['done', 'clear'],
    ['clear the desk', 'set'], ['add Check the index', 'edit'], ['gate add true', 'gate'], ['Write the guide', 'set'],
  ]) assert.equal(goalStep(arg), step, arg)
  assert.equal(loopStep('stop'), 'control')
  assert.equal(loopStep('10m Check the build'), 'set')
  const match = resolveCommand(catalog, '/goal')
  assert.equal(runsWhileBusy(match, 'pause'), true)
  assert.equal(runsWhileBusy(match, 'Write the guide'), false)
  assert.equal(needsReview('loop', 'status'), false)
  assert.equal(needsReview('refine', ''), true)
})

test('goal text may span lines, but a verification command stays in the interactive client', () => {
  const refusal = (word: string, arg: string) => commandRefusal(catalog, resolveCommand(catalog, word), arg)
  assert.equal(refusal('/goal', 'Write the guide\nThen check it'), undefined)
  assert.equal(refusal('/goal', 'clear'), undefined)
  assert.match(refusal('/goal', 'gate add true')!, /interactive/)
  assert.match(refusal('/goal', 'pause\nnow')!, /single line/)
  // v1.0.8 does not list these as runnable.
  for (const word of ['/loop', '/review', '/refine'])
    assert.equal(resolveCommand({ ...catalog, commands: {} }, word).kind, 'unavailable', word)
})

test('setting a goal prepares its first message and clearing one answers beside a running reply', async () => {
  const set = setup(() => ({ type: 'send', message: 'Goal: write the guide', display: '/goal Write the guide' }))
  const reply = await set.run('/goal Write the guide', [picture])
  assert.equal(reply.kind, 'message')
  // The files travel with that message, not with the command.
  assert.equal(set.staged(), 0)
  assert.deepEqual(set.calls[0].params, { session_id: 'main', command: '/goal Write the guide' })

  const clear = setup(() => ({ type: 'exec', output: 'Goal cleared.' }), true)
  assert.deepEqual(await clear.run('/goal clear'), { kind: 'output', text: 'Goal cleared.' })
  await assert.rejects(clear.run('/goal Another goal'))
})

test('side questions and reviewers take files, and other commands refuse them before running', async () => {
  const side = setup(() => ({ status: 'started', task_id: 'btw_1' }))
  assert.equal((await side.run('/btw What changed?', [picture])).kind, 'output')
  assert.equal(side.calls[0].method, 'prompt.btw')
  assert.deepEqual(side.calls[0].params.attachments, [{ path: '/srv/chart.png', mime: 'image/png' }])
  assert.match(String(side.calls[0].params.text), /^@file:\/srv\/brief\.txt\n\nWhat changed\?$/)

  for (const used of [true, false]) {
    const review = setup(() => ({ type: 'exec', output: 'Looks right.', attachments_used: used }))
    const reply = await review.run('/review the chart', [picture])
    assert.equal(reply.kind === 'output' && reply.filesUsed, used)
    assert.deepEqual(review.calls[0].params.attachments, [{ path: '/srv/chart.png', mime: 'image/png' }])
  }
  const status = setup(() => ({}))
  await assert.rejects(status.run('/status', [picture]), /\/status does not take attachments/)
  assert.equal(status.calls.length, 0)
  assert.equal(fileRoute(resolveCommand(catalog, '/notes'), ''), 'message')
})

test('an older gateway keeps the files and nothing is sent again without them', async () => {
  const old = setup(() => { throw Object.assign(Error('invalid params'), { code: 4000, data: { field: 'attachments' } }) })
  await assert.rejects(old.run('/btw What changed?', [picture]), new RegExp(oldFilesGateway.slice(0, 40)))
  assert.equal(old.calls.length, 1)
  assert.equal(invalidParams(Error('The gateway is offline')), false)
  assert.match(
    filesRefusal({ code: 4001, data: { reason: 'invalid_params', field: 'attachments', detail: '/goal does not take attachments' } }, 'goal')!,
    /still in the draft/,
  )
  assert.deepEqual(commandFiles('Hello', { images: [], refs: [], memo: '', context: '' } as never), { text: 'Hello' })
})
