import test from 'node:test'
import assert from 'node:assert/strict'
import { faceActivity, toolActivity } from '../src/shared/faceActivity'
import { emptyThread, eventIn } from '../src/shared/messages'

test('activity uses the pending tool name only, requests take precedence and terminal poses expire', () => {
  for (const [name, pose] of Object.entries({
    read_file: 'reading',
    web_search: 'searching',
    browser_click: 'browsing',
    message_agent: 'messaging',
    terminal: 'running',
    image_generate: 'creating',
    write_file: 'writing',
  }))
    assert.equal(toolActivity(name), pose)
  const t = emptyThread('jasper')
  t.loading = false
  t.running = true
  const now = 1000
  assert.equal(faceActivity(t, now), 'thinking')
  t.rows = [{ id: '1', role: 'assistant', text: 'Test', time: now, pending: true }]
  assert.equal(faceActivity(t, now), 'replying')
  t.rows.push({
    id: '2',
    role: 'tool',
    name: 'web_search',
    args: 'private',
    text: 'Private',
    time: now,
    pending: true,
  })
  assert.equal(faceActivity(t, now), 'searching')
  assert.equal(
    faceActivity({ ...t, prompts: [{ id: 'q', type: 'secret', title: 'Protected', generation: 1 }] }, now),
    'asking',
  )
  assert.equal(faceActivity({ ...t, cachedAt: 12 }, now), undefined)
  for (const [status, pose] of [
    ['completed', 'success'],
    ['error', 'failure'],
    ['interrupted', undefined],
  ]) {
    const next = eventIn(
      t,
      {
        kind: 'chat',
        profile: 'jasper',
        sid: 'jasper-main',
        type: 'message.complete',
        payload: { status, text: 'Reply' },
      },
      now,
    )
    assert.equal(faceActivity(next, now), pose)
    assert.equal(faceActivity(next, now + 3000), undefined)
  }
})
