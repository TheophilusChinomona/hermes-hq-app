import assert from 'node:assert/strict'
import test from 'node:test'
import { Delivery } from '../electron/delivery'
import type { Hermes } from '../electron/gateway'
import { sendDigest, type Recovery } from '../electron/recovery'
import { startSideThread, ThreadSeeds } from '../electron/threadSessions'
import { readTranscriptPage } from '../electron/transcriptPage'
import type { CanonicalSnapshot, StoredTranscriptResult } from '../vendor/hermes/gateway-contract.generated'
import type { GatewayClient } from '../vendor/hermes/node/gateway-client'

const entry = {
  profile: 'atlas',
  sid: 'chat',
  id: 'draft',
  text: 'Review',
  time: 1717500000000,
  after: 7,
  files: [],
}
const page: StoredTranscriptResult = {
  session_id: entry.sid,
  reset: true,
  next_cursor: null,
  rows: [{ role: 'user', row_kind: 'message', row_id: 8, text: entry.text, timestamp: entry.time / 1000 }],
}
const first = { ...page, rows: [], next_cursor: 'older' }

function gateway(...pages: StoredTranscriptResult[]) {
  const requests: [string, Record<string, unknown>][] = []
  const client = {
    request: async (method: string, params: Record<string, unknown>) => {
      requests.push([method, params])
      const response = pages.shift()
      assert(response, 'Unexpected request')
      return response
    },
  } as unknown as GatewayClient
  const hermes = { client: () => client, hasChat: () => true } as unknown as Hermes
  return { requests, client, hermes }
}

test('latest-page reads only invalidate an existing cursor and keep the gateway payload intact', async () => {
  const { requests, client } = gateway(page, page, { ...page, reset: false })
  assert.equal((await readTranscriptPage(client, 'chat', 90)).reset, false)
  assert.equal((await readTranscriptPage(client, 'chat', 90, 'stale')).reset, true)
  assert.equal((await readTranscriptPage(client, 'chat', 90, 'good')).reset, false)
  assert.equal(page.reset, true)
  const query = { session_id: 'chat', order: 'latest', limit: 90 }
  assert.deepEqual(requests, [
    ['session.transcript', query],
    ['session.transcript', { ...query, cursor: 'stale' }],
    ['session.transcript', { ...query, cursor: 'good' }],
  ])
})

test('a matching first page settles an interrupted send, a stale or unavailable page cannot', async () => {
  async function check(...pages: StoredTranscriptResult[]) {
    const { hermes } = gateway(...pages)
    const dismissed: string[] = []
    const journal = {
      evidence: () => [entry],
      list: () => [entry],
      dismiss: (id: string) => dismissed.push(id),
    } as unknown as Recovery
    const delivery = new Delivery(journal, hermes, { rpc: async () => assert.fail('Unexpected group call') })
    const result = await delivery.check(entry.profile, entry.id)
    assert.deepEqual(dismissed, result === 'accepted' ? [entry.id] : [])
    return result
  }
  const deep = Array.from({length: 24}, (_, i) => ({...first, reset: false, next_cursor: String(i + 1)}))
  assert.equal(await check(...deep, {...page, reset: false}), 'accepted')
  assert.equal(await check(page), 'accepted')
  assert.equal(await check(first, { ...page, reset: false }), 'accepted')
  assert.equal(await check(first, page), 'uncertain')
  assert.equal(await check({ ...page, available: false }), 'uncertain')
  assert.equal(await check(...deep, {...first, reset: false, next_cursor: 'more'}), 'uncertain')
  assert.equal(await check({ ...page, rows: [] }), 'unconfirmed')
  await assert.rejects(check({ ...page, session_id: 'other' }), /original chat/)
})

test('reconnect stops at the original row, a repeated cursor or the page limit without clearing an uncertain send', async () => {
  async function review(...pages: StoredTranscriptResult[]) {
    const { hermes, requests } = gateway(...pages)
    const journal = {
      evidence: () => [entry],
      draft: async () => entry,
      dismiss: () => assert.fail('The original send is still unconfirmed'),
    } as unknown as Recovery
    const delivery = new Delivery(journal, hermes, { rpc: async () => assert.fail('Unexpected group call') })
    const result = await delivery.review(entry.profile, entry.sid)
    assert.deepEqual(result.waiting.map(r => r.payload.id), [entry.id])
    return requests.length
  }
  const previous = { ...page.rows[0], row_id: entry.after }
  assert.equal(await review({ ...first, rows: [previous] }), 1)
  assert.equal(await review(first, { ...first, reset: false }), 2)
  assert.equal(await review(...Array.from({ length: 26 }, (_, i) => ({
    ...first, reset: false, next_cursor: String(i + 1),
  }))), 25)
})

test('a stale continuation never seeds a side thread or creates a chat', async () => {
  const { requests, hermes } = gateway(first, page)
  const snapshot = { session_id: entry.sid, info: { profile_name: entry.profile } } as CanonicalSnapshot
  const request = { profile: entry.profile, parent: entry.sid, id: 'side', title: 'Side', row: 8 }
  await assert.rejects(startSideThread(hermes, new ThreadSeeds(), request, snapshot), /changed/)
  assert.deepEqual(
    requests.map(([method]) => method),
    ['session.transcript', 'session.transcript'],
  )
})

test('a stored echo cannot settle an interrupted steer that still needs confirmation', async () => {
  const steered = { ...entry, admission: 'correction' }
  const other = { ...entry, id: 'second', text: 'Another message' }
  const dismissed: string[] = []
  const journal = {
    evidence: () => [steered, other], list: () => [steered, other],
    draft: (_profile: string, id: string) => ({ id }),
    dismiss: (id: string) => dismissed.push(id),
  } as unknown as Recovery
  const client = { request: async (method: string) => {
    if (method === 'prompt.receipt') return {
      admission_id: steered.admission, ref: { session_id: entry.sid, profile_id: entry.profile },
      status: 'terminal', outcome: 'interrupted', steer_evidence: 'needs_confirmation',
    }
    assert.equal(method, 'session.transcript')
    return { ...page, reset: false, rows: [{ ...page.rows[0], display_metadata: { submission_ids: [entry.id, other.id] } }] }
  }}
  const delivery = new Delivery(journal, {client: () => client} as unknown as Hermes, {rpc: async () => assert.fail()})
  const review = await delivery.review(entry.profile, entry.sid)
  assert.deepEqual(review.waiting.map(w => w.payload.id), [entry.id])
  assert.deepEqual(review.accepted, [other.id])
  assert.equal(await delivery.check(entry.profile, entry.id), 'uncertain')
  assert.deepEqual(dismissed, [other.id])
})

test('a same-text copy without an ID cannot authorize an automatic retry or dismiss the send', async () => {
  const current = {...entry, submitted: sendDigest(entry.text)}
  const journal = {
    evidence: () => [current], list: () => [current],
    dismiss: () => assert.fail('Ambiguous message was dismissed'),
  } as unknown as Recovery
  const {hermes} = gateway(page)
  const delivery = new Delivery(journal, hermes, {rpc: async () => assert.fail('Unexpected group call')})
  assert.equal(await delivery.check(entry.profile, entry.id), 'uncertain')
})
