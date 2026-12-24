import assert from 'node:assert/strict'
import test from 'node:test'
import { GatewayVersions, readGatewayVersion } from '../electron/gatewayVersions'
import { allowsRead } from '../src/shared/readOnly'

const reply = (status: object | number, check: object | number) => async (path: string) => {
  const body = path === '/api/status' ? status : check
  return typeof body === 'number' ? Response.json({ detail: 'private' }, { status: body }) : Response.json(body)
}

test('a machine shows its version, a newer one, or only the version when it cannot check', async () => {
  assert.deepEqual(await readGatewayVersion('a', reply({ version: '1.1.0' }, { update_available: false })), {
    id: 'a', version: '1.1.0', available: false, canApply: false,
  })
  assert.deepEqual(
    await readGatewayVersion('a', reply({ version: 'v1.0.8' }, { update_available: true, can_apply: true, source_version: '1.1.0' })),
    { id: 'a', version: '1.0.8', available: true, canApply: true, target: '1.1.0' },
  )
  assert.equal((await readGatewayVersion('a', reply(404, { current_version: '1.0.7', behind: 3 }))).available, true)
  assert.deepEqual(await readGatewayVersion('a', reply({ version: '1.0.2' }, 404)), { id: 'a', version: '1.0.2' })
  assert.deepEqual(await readGatewayVersion('a', reply(404, 404)), { id: 'a' })
  const failed = await readGatewayVersion('a', reply(500, 500))
  assert.ok(failed.problem)
  assert.doesNotMatch(JSON.stringify(failed), /private/)
  const hung = await readGatewayVersion('a', (_path, init) => new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(Error('aborted')))
    setTimeout(() => {}, 200)
  }), 20)
  assert.ok(hung.problem)
})

test('one failure keeps the other rows, each machine is read once, and Refresh or a new sign-in reads again', async () => {
  const reads: string[] = []
  let grant = 'one'
  const source = (id: string, failing = false) => ({
    id,
    grant: id === 'a' ? grant : 'fixed',
    fetch: () => {
      if (failing) throw Error('Sign in again.')
      return async (path: string) => {
        if (path === '/api/status') reads.push(id)
        return Response.json({ version: '1.1.0' })
      }
    },
  })
  let sources = () => [source('a'), source('b', true), source('c')]
  const versions = new GatewayVersions(() => sources())
  const rows = await versions.list()
  assert.deepEqual(rows.map((row) => [row.id, !!row.problem]), [['a', false], ['b', true], ['c', false]])
  await versions.list()
  assert.deepEqual(reads, ['a', 'c'])
  grant = 'two'
  await versions.list()
  assert.deepEqual(reads, ['a', 'c', 'a'])
  await versions.list(true)
  assert.equal(reads.length, 5)
  sources = () => [source('c')]
  assert.deepEqual((await versions.list()).map((row) => row.id), ['c'])
})

test('a result from an account that changed during the read is dropped', async () => {
  let grant = 'before'
  const versions = new GatewayVersions(() => [{
    id: 'a',
    grant,
    fetch: () => async () => {
      grant = 'after'
      return Response.json({ version: '1.1.0' })
    },
  }])
  assert.deepEqual(await versions.list(), [])
})

test('reading versions is allowed on a read-only gateway', () => {
  assert.equal(allowsRead('gatewayVersions', {}), true)
})
