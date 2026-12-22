import assert from 'node:assert/strict'
import test from 'node:test'
import { OwnerReads, type ReadOwner } from '../electron/ownerReads'

function setup() {
  let resolve!: (value: string) => void
  const promise = new Promise<string>((done) => {
    resolve = done
  })
  const pending = { promise, resolve }
  let calls = 0
  let allowed = true
  let source: ReadOwner<string> | undefined = {
    id: 'studio',
    incarnation: 'first',
    permits: (profile) => allowed && profile === 'main',
    read: () => {
      calls++
      return pending.promise
    },
  }
  const reads = new OwnerReads(() => source)
  return {
    reads,
    pending,
    calls: () => calls,
    revoke: () => {
      allowed = false
    },
    replace: () => {
      source = { ...source!, incarnation: 'second' }
    },
    forget: () => {
      source = undefined
    },
  }
}

test('owner reads reject missing handles, wrong gateway and wrong profile before dispatch', async () => {
  const { reads, calls, forget } = setup()
  await assert.rejects(reads.read('elsewhere', ['main']))
  await assert.rejects(reads.read('studio', ['other']))
  await assert.rejects(reads.read('studio', []))
  forget()
  await assert.rejects(reads.read('studio', ['main']))
  assert.equal(calls(), 0)
})

test('owner reads check incarnation and grants again when a batch settles', async () => {
  for (const change of ['replace', 'revoke', 'forget'] as const) {
    const fixture = setup()
    const result = fixture.reads.read('studio', ['main'])
    assert.equal(fixture.calls(), 1)
    fixture[change]()
    fixture.pending.resolve('old data')
    await assert.rejects(result)
  }
})

test('queued owners lose permission before dispatch, and only four reads run at once', async () => {
  const started: string[] = []
  let release!: () => void
  let allowed = true
  const gate = new Promise<void>((done) => {
    release = done
  })
  const reads = new OwnerReads((id) => ({
    id,
    incarnation: 'live',
    permits: () => true,
    read: async () => {
      started.push(id)
      await gate
      return id
    },
  }))
  const active = ['a', 'b', 'c', 'd'].map((id) => reads.read(id, ['main']))
  const queued = reads.read('e', ['main'], () => allowed)
  assert.deepEqual(started, ['a', 'b', 'c', 'd'])
  allowed = false
  release()
  await Promise.all([...active, assert.rejects(queued)])
  assert.equal(started.length, 4)
})

test('one flight per gateway incarnation, not one per Bot or consumer', async () => {
  const { reads, pending, calls, replace } = setup()
  const first = reads.read('studio', ['main'])
  const second = reads.read('studio', ['main'])
  assert.equal(calls(), 1)
  replace()
  const fresh = reads.read('studio', ['main'])
  assert.equal(calls(), 2)
  pending.resolve('page')
  await Promise.all([assert.rejects(first), assert.rejects(second)])
  const { value, current } = await fresh
  assert.equal(value, 'page')
  assert.ok(current())
  await reads.read('studio', ['main'])
  assert.equal(calls(), 3)
})
