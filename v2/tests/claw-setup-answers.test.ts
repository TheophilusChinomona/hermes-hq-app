import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Data } from '../electron/claw/fields'
import { workbench } from './support/claw-tools'

const step = { id: 'one', type: 'text', title: 'Bot token', message: 'Paste the token' }
async function setup(reply: Data) {
  const a = workbench({
    'channels.status': () => ({ channels: {} }),
    'wizard.start': () => ({ sessionId: 's', done: false, status: 'running', step }),
    'wizard.next': () => reply,
    'wizard.cancel': () => ({}),
  })
  return { a, panel: await a.apply(await a.open('channelManager'), 'Add channel') }
}
test('a refused answer shows the reason and can be corrected', async () => {
  const { a, panel } = await setup({
    done: false,
    status: 'running',
    step,
    error: 'The token must start with paper-',
  })
  const after = await a.apply(panel, 'Continue setup', { value: 'fictional' })
  assert.equal(after.notice, 'The token must start with paper-')
  assert.equal(after.title, 'Bot token')
  a.methods['wizard.next'] = () => ({ done: true, status: 'done' })
  assert.match((await a.apply(after, 'Continue setup', { value: 'paper-1' })).notice!, /^Setup complete/)
})
test('a setup that ends as cancelled returns to the previous page', async () => {
  const { a, panel } = await setup({ done: true, status: 'cancelled', error: 'cancelled' })
  const after = await a.apply(panel, 'Continue setup', { value: 'fictional' })
  assert.equal(after.notice, 'Setup cancelled.')
  assert.ok(a.actions(after).some((action) => action.label === 'Add channel'))
})
test('a setup that fails still reports a failure', async () => {
  const { a, panel } = await setup({ done: true, status: 'error', error: 'fictional detail' })
  await assert.rejects(a.apply(panel, 'Continue setup', { value: 'fictional' }), /^Error: OpenClaw setup failed/)
})
