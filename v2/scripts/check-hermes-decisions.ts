/** Real request frames and recovery, only on the disposable gateway started by isolated.ts. */
import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { Files } from '../electron/files'
import { Hermes } from '../electron/gateway'
import { promptReview } from '../src/shared/questions'
import type { DesktopEvent, Question } from '../src/shared/types'

export const decisionTurn = 'Select a cover and a layout for the library brochure.'
export const decisionReply = 'One library brochure is ready.'
export const decisionCall = {
  id: 'local-brochure-choice',
  type: 'function',
  function: {
    name: 'clarify',
    arguments: JSON.stringify({
      questions: [
        { question: 'Which cover?', choices: ['Cobalt', 'Ochre'] },
        { question: 'What style?', choices: ['Classic', 'Modern'] },
      ],
    }),
  },
}

async function until(condition: () => boolean, failure: string) {
  for (let i = 0; i < 150; i++) {
    if (condition()) return
    await delay(100)
  }
  assert.fail(failure)
}

export async function checkHermesDecisions(
  service: Hermes,
  dir: string,
  sid: string,
  received: string[],
  held: () => number,
  release: () => void,
) {
  const profile = 'default'
  const scope = { profile, sid }
  const home = join(dir, '.hermes')
  assert.equal(await readFile(join(dir, '.hq-test'), 'utf8'), '1')
  assert.equal(service.profiles.rows.get(profile)?.path, home)
  const other = join(dir, 'review-client')
  await mkdir(other)
  const events: DesktopEvent[] = []
  const peer = new Hermes(new Files(other), (event) => events.push(event))
  const open = async (client: Hermes) => {
    const state = await client.open(scope)
    assert.equal(state.sid, sid)
    return state
  }
  const question = async (client: Hermes) => {
    const state = await open(client)
    assert.equal(state.prompts.length, 1)
    const q = state.prompts[0]
    assert.equal(q.type, 'clarify')
    assert(q.rpc && q.frame && q.questions?.length === 2)
    return q
  }
  const answer = (q: Question) => ({
    ...scope,
    id: q.id,
    generation: q.generation,
    type: q.type,
    frame: q.frame,
    rpc: q.rpc,
    review: promptReview(q),
    answers: { [q.questions![0].qid]: 'Cobalt', [q.questions![1].qid]: 'Modern' },
    value: 'Modern',
  })
  const dropSocket = async () => {
    // Cut just this test client's loopback WebSocket. Leave the background
    // process, the other client's connection and the running turn intact.
    const socket = (peer.client(profile) as unknown as { ws: WebSocket }).ws
    assert(socket && new URL(socket.url).hostname === '127.0.0.1')
    const mark = events.length
    socket.close()
    await until(
      () => events.slice(mark).some((e) => e.kind === 'connection' && e.state !== 'online'),
      'The client did not observe its dropped socket',
    )
    return async () => {
      await until(
        () => events.slice(mark).some((e) => e.kind === 'connection' && e.state === 'online'),
        'The test client did not reconnect to Hermes',
      )
    }
  }
  try {
    await peer.roster({})
    assert.equal(peer.profiles.rows.get(profile)?.path, home)
    await open(peer)
    await service.send({ ...scope, id: crypto.randomUUID(), text: decisionTurn, files: [] })
    await until(
      () => events.some((e) => e.kind === 'request' && e.sid === sid && e.request.type === 'clarify'),
      'The peer did not receive the live clarification',
    )
    const first = await question(service)
    const original = await question(peer)
    assert.equal(first.id, original.id)
    assert.notEqual(first.frame, original.frame)
    await assert.rejects(peer.answer(answer(first)), /request changed/)
    const reconnect = await dropSocket()
    await assert.rejects(peer.answer(answer(original)), /no longer pending|request changed/)
    const [cover, style] = first.questions!
    const staged = await service.answer({
      ...answer(first),
      lock: { qid: cover.qid, answer: 'Ochre' },
    })
    assert.deepEqual(staged.remaining, [style.qid])
    await reconnect()
    const updated = await question(peer)
    assert.equal(updated.id, original.id)
    assert.notEqual(updated.frame, original.frame)
    assert.equal(updated.locked?.[cover.qid], 'Ochre')
    await assert.rejects(peer.answer(answer(original)), /request changed/)
    // A stale local draft for the first answer must never overwrite the lock.
    await peer.answer(answer(updated))
    await until(() => received.length > 0, 'The gateway did not send the locked answers back to the provider')
    const outcome = JSON.parse(received[0])
    assert.equal(outcome.outcome, 'submitted')
    assert.deepEqual(
      outcome.responses.map((row: { user_response: string }) => row.user_response),
      ['Ochre', 'Modern'],
    )
    await until(
      () =>
        events.some(
          (e) =>
            e.kind === 'chat' &&
            e.sid === sid &&
            e.type === 'message.complete' &&
            e.payload.text === decisionReply,
        ),
      'No final answer after resolving the clarification',
    )
    await assert.rejects(service.answer(answer(first)), /no longer pending|request changed/)
    for (const client of [service, peer]) {
      const state = await open(client)
      assert(!state.running && !state.prompts.length)
      assert.equal(state.rows.filter((r) => r.role === 'assistant' && r.text === decisionReply).length, 1)
    }
    console.log(
      'Verified competing reviews, a dropped connection, saved choices, stale rejection and one confirmed reply.',
    )

    const text = 'HOLD-LOCAL-QUEUE Check the brochure in a second tab.'
    const mark = events.length
    await peer.send({ ...scope, id: crypto.randomUUID(), text, files: [] })
    await until(() => held() === 1, 'The provider did not receive the second turn')
    const restore = await dropSocket()
    release()
    await restore()
    await until(
      () => events.slice(mark).some((e) => e.kind === 'connection' && e.state === 'online'),
      'No ready event after off-screen completion',
    )
    for (const client of [service, peer]) {
      let state = await open(client)
      for (let n = 0; n < 80 && state.running; n++) {
        await delay(150)
        state = await open(client)
      }
      assert(!state.running && !state.prompts.length)
      const index = state.rows.findIndex((r) => r.role === 'user' && r.text === text)
      assert(index >= 0)
      assert.equal(state.rows.filter((r) => r.role === 'user' && r.text === text).length, 1)
      assert.equal(state.rows.slice(index + 1).filter((r) => r.role === 'assistant').length, 1)
      assert.equal(state.rows.filter((r) => r.role === 'assistant' && r.text === decisionReply).length, 1)
    }
    assert.equal(held(), 1)
    assert.equal(received.length, 1)
    console.log(
      'Verified socket loss during an accepted send, one provider call and one final result after reconnect.',
    )
  } finally {
    release()
    peer.close()
  }
}
