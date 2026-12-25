import assert from 'node:assert/strict'
import test from 'node:test'
import { reviewProject } from '../electron/projectReview'
import type { GatewayHttp } from '../electron/gatewayHttp'
import { cacheTimeLeft, promptCache, warmUntil } from '../src/shared/promptCache'
import { pullRequestRows, pullRequestSummary, showsMark } from '../src/shared/pullRequest'
import { sessionFacts } from '../src/shared/sessionFacts'
import type { Message, Thread } from '../src/shared/types'

test('the prompt cache clock counts whole minutes and says when it is cold', () => {
  const now = 1_000_000_000
  const at = (seconds: number) => now / 1000 + seconds
  assert.deepEqual(
    [59, 61, 3600, 3900].map((s) => cacheTimeLeft(at(s), now)),
    ['<1m', '1m', '1h', '1h 5m'],
  )
  assert.equal(
    promptCache(at(250), now, () => '2:32 PM'),
    'Live · 4m · Warm until 2:32 PM',
  )
  assert.equal(
    promptCache(at(0), now, () => ''),
    'Cold · Next message re-processes the prompt',
  )
  assert.equal(
    promptCache(0, now, () => ''),
    'Cold · Next message re-processes the prompt',
  )
  assert.equal(
    promptCache(undefined, now, () => ''),
    undefined,
  )
  // The newest report wins, even when an older one named a later time.
  assert.equal(warmUntil(null, NaN, 0, 9), 0)
  assert.equal(warmUntil(null, undefined), undefined)
})

test('chat info names the model that answered until the first one is back or changed', () => {
  const note = (text: string): Message => ({ id: text, role: 'note', text, time: 1 })
  const fell = note('Model fallback: acme/north via studio failed (rate limit); using acme/south via studio.')
  const facts = (rows: Message[], model = 'north') =>
    Object.fromEntries(
      sessionFacts({
        profile: 'otto',
        sid: 'a',
        model,
        rows,
        prompts: [],
        messageCount: 14,
      } as unknown as Thread),
    )
  const shown = facts([fell])
  assert.match(shown['Answered by'], /^acme\/south · acme\/north is unavailable on the gateway/)
  assert.equal(shown.Messages, '14')
  assert.equal(facts([fell], 'other')['Answered by'], undefined)
  assert.equal(facts([fell, note('Primary model restored: acme/north')])['Answered by'], undefined)
})

test('a chat says where its pull requests stand', () => {
  assert.equal(
    pullRequestSummary({
      lead: { state: 'open', number: 12 },
      items: [
        { state: 'open', number: 12 },
        { state: 'draft', number: 9 },
      ],
    }),
    'Open #12, 1 more not merged',
  )
  assert.equal(
    pullRequestSummary({ lead: { state: 'closed' }, manual: true, items: [{ state: 'open', number: 3 }] }),
    'Closed, 1 not merged',
  )
  assert.equal(pullRequestSummary({ lead: { state: 'none' } }), 'No PR yet')
  assert.equal(pullRequestSummary({ lead: { state: 'constructor' } }), 'PR status unknown')
  assert.deepEqual(
    pullRequestRows({
      lead: { state: 'open' },
      items: [{ state: 'open', number: 1 }, { state: 'open' }],
    }).map((r) => [r.title, r.label]),
    [
      ['Pull request', 'Open #1'],
      ['Branch', 'Open'],
    ],
  )
  assert.equal(
    pullRequestRows({ lead: { state: 'closed' }, manual: true, items: [{ state: 'open', number: 1 }] })[0]
      .label,
    'Closed, marked by you',
  )
  assert.ok(showsMark({ lead: { state: 'merged' } }))
  for (const state of ['none', 'unknown', 'toString']) assert.equal(showsMark({ lead: { state } }), false)
})

test('the header asks for the answer without the review itself', async () => {
  const bodies: unknown[] = []
  const service: GatewayHttp = async (request) => {
    bodies.push(request.body)
    return { sessions: [{ profile: 'otto', id: 'one', state: 'open', number: 7, items: [] }] }
  }
  const brief = await reviewProject(service, { kind: 'status', profile: 'otto', id: 'one', brief: true })
  assert.deepEqual(brief.lead, { state: 'open', number: 7 })
  assert.deepEqual(bodies, [{ sessions: [{ profile: 'otto', id: 'one' }], fresh: true }])
})
