import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CloudManager } from '../electron/cloudManager'
import { CloudPending } from '../electron/cloudPending'
import type { CloudPortal } from '../electron/cloudPortal'
import { cloudReady, type CloudAgent, type CloudCommand } from '../src/shared/cloud'
import { cloudSize, dollars, reviewPrice, screenIncluded, sizeSpecs } from '../src/shared/cloudPrices'

test('sizes show what they include, their price running and stopped, and which has Screen', () => {
  assert.deepEqual([0.6, 16, 2, 32.4, NaN].map(dollars), ['$0.60', '$16', '$2', '$32', '$0'])
  assert.equal(sizeSpecs(cloudSize('Max')!), '8 GB · 4 CPUs · 100 GB disk')
  assert.equal(cloudSize('constructor'), undefined)
  assert.deepEqual([undefined, 4096, 8192].map(screenIncluded), [undefined, false, true])
  assert.deepEqual(reviewPrice('resize', 'standard', 'pro'), [
    'About $0.48 more a day: $1.08 instead of $0.60.',
    '$0.13 a day while stopped.',
  ])
  assert.deepEqual(reviewPrice('resize', 'max', 'pro')[0], 'Saves about $1.42 a day: $1.08 instead of $2.50.')
  assert.equal(
    reviewPrice('create', undefined, 'standard')[1],
    'Around $18 a month if it never stops, $0.13 a day while stopped.',
  )
  assert.deepEqual(reviewPrice('create', undefined, 'small'), [])
})

const signal = () => new AbortController().signal
function portal(answer: (q: { name: string; arguments: Record<string, unknown> }) => unknown) {
  return {
    account: 'first',
    assert: (id: string) => assert.equal(id, 'first'),
    async rpc(_id: string, method: string, q: { name: string; arguments: Record<string, unknown> }) {
      if (method === 'tools/list')
        return {
          tools: [
            {
              name: 'agent',
              inputSchema: {
                properties: {
                  action: { enum: ['create', 'start'] },
                  id: { type: 'string' },
                  name: { type: 'string' },
                  size: { enum: ['standard', 'pro'] },
                },
              },
            },
            { name: 'agents', inputSchema: { properties: { action: { enum: ['list'] } } } },
          ],
        }
      return answer(q)
    },
  } as unknown as CloudPortal
}
const nav = { open: async () => {}, desktop: async () => {}, connect: async () => {}, clear: () => {} }

test('Wake Gateway starts the agent at that address and waits until it runs', async () => {
  const agent = {
    id: 'a1',
    name: 'Otto',
    status: 'stopped',
    dashboardUrl: 'https://otto.agents.nousresearch.com',
  }
  const starts: unknown[] = []
  let polls = 0
  const cloud = new CloudManager(
    portal((q) => {
      if (q.name === 'agent') {
        starts.push(q.arguments)
        agent.status = 'starting'
        return { structuredContent: {} }
      }
      if (agent.status === 'starting' && ++polls > 2) agent.status = 'running'
      return { structuredContent: { agents: [agent] } }
    }),
  )
  await cloud.wake('https://otto.agents.nousresearch.com', signal(), async () => {})
  assert.deepEqual(starts, [{ action: 'start', id: 'a1' }])
  await cloud.wake('https://otto.agents.nousresearch.com', signal(), async () => {})
  await cloud.wake('https://someone-else.agents.nousresearch.com', signal(), async () => {})
  assert.equal(starts.length, 1, 'a running or unlisted agent is not started')
  agent.status = 'failed'
  await assert.rejects(
    cloud.wake('https://otto.agents.nousresearch.com', signal(), async () => {}),
    /didn’t start/,
  )
  // Without Nous Portal the gateway's own address is still tried.
  await new CloudManager(
    portal(() => {
      throw Error('offline')
    }),
  ).wake('https://otto.agents.nousresearch.com', signal(), async () => {})
})

test('a new agent is remembered until it is signed in to, failed, or declined', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'hq-building-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'building.json')
  const saved = new Set<string>()
  const agents: Record<string, unknown>[] = []
  let mode: 'ok' | 'lost' | 'declined' = 'lost'
  const cloud = () =>
    new CloudManager(
      portal((q) => {
        if (q.name !== 'agent') return { structuredContent: { agents } }
        if (mode === 'declined') return { isError: true }
        if (mode === 'lost') throw Error('timeout')
        return { structuredContent: { id: 'a2', name: q.arguments.name } }
      }),
      undefined,
      new CloudPending(path, (address) => saved.has(address)),
    )
  const create = async (manager: CloudManager, name: string) => {
    const act = (q: CloudCommand) => manager.command('mac', q, signal(), nav)
    const { review } = await act({
      kind: 'review',
      account: 'first',
      draft: { action: 'create', values: { name, size: 'pro' } },
    })
    assert.match(review!.price![0], /\$1\.08 a day/)
    return act({ kind: 'confirm', account: 'first', review: review!.id, paid: true })
  }
  // The answer never came. The agent is found by name later, also after HQ was reopened.
  const lost = await create(cloud(), 'Otto')
  assert.equal(lost.building?.name, 'Otto')
  assert.equal(lost.building?.id, undefined)
  agents.push({ id: 'a1', name: 'Otto', status: 'provisioning' })
  const list = () => cloud().command('mac', { kind: 'list' }, signal(), nav)
  assert.deepEqual([(await list()).building?.id, (await list()).building?.size], ['a1', 'pro'])
  agents[0] = {
    id: 'a1',
    name: 'Renamed',
    status: 'running',
    health: 'healthy',
    dashboardUrl: 'https://otto.agents.nousresearch.com',
  }
  const ready = await list()
  assert.ok(ready.building && cloudReady(ready.agents[0] as CloudAgent))
  saved.add('https://otto.agents.nousresearch.com')
  assert.equal((await list()).building, undefined)
  assert.equal(new CloudPending(path).read(), undefined)
  mode = 'declined'
  await assert.rejects(create(cloud(), 'Ivy'), /declined/)
  assert.equal(new CloudPending(path).read(), undefined)
  mode = 'ok'
  assert.equal((await create(cloud(), 'Wren')).building?.id, 'a2', 'known by id before it is listed')
  const later = new CloudPending(path)
  assert.equal(later.resume([], Date.now() + 10 * 60_000), undefined)
  assert.equal(later.read()?.id, 'a2')
  assert.equal(later.resume([], Date.now() + 2 * 3600_000), undefined)
  assert.equal(later.read(), undefined)
})
