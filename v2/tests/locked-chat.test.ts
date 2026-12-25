import test from 'node:test'
import assert from 'node:assert/strict'
import { JsonRpcGatewayError } from '../vendor/hermes/json-rpc-channel'
import { errorText } from '../src/shared/identity'
import { lockedDetail, lockedError, Refusals } from '../src/shared/lockedChat'

const sentence = 'Hermes is running a turn in this chat and the gateway refused it.'
const gateway = (message: string, code: number, reason?: string) =>
  new JsonRpcGatewayError(message, { code, data: { reason } })
// What the window receives after the error crosses IPC.
const arrived = (error: Error) =>
  errorText(Error("Error invoking remote method 'hq:call': Error: " + error.message))

test('A chat saved under another Bot folder is locked, and its words survive the trip to the window', () => {
  const locked = lockedError(gateway('This chat belongs to another profile.', 4001, 'profile_mismatch'))!
  assert.equal(lockedDetail(arrived(locked)), 'This chat belongs to another profile.')
  assert.equal(lockedDetail(arrived(lockedError(gateway('profile_mismatch', 4001))!)), 'profile_mismatch')
})
test('Other refusals do not lock a chat', () => {
  assert.equal(lockedError(gateway('Unknown session', 4001, 'not_found')), undefined)
  assert.equal(lockedError(gateway('profile_mismatch', 4000)), undefined)
  assert.equal(lockedError(gateway(sentence, 4090, 'SESSION_NOT_OWNED')), undefined)
  assert.equal(
    lockedError(gateway('Hermes is running a turn in this chat.', 4090, 'SESSION_OWNER_BUSY')),
    undefined,
  )
  assert.equal(lockedError(Error('The connection closed.')), undefined)
  assert.equal(lockedDetail('The connection closed.'), undefined)
})
test('A refused hand-off locks the chat only when it keeps happening for two minutes', () => {
  const refusals = new Refusals()
  const message = arrived(lockedError(gateway(sentence, 4090, 'SESSION_OWNER_BUSY'))!)
  assert.equal(refusals.note('otto::a', message, 0), undefined)
  assert.equal(refusals.note('otto::b', message, 119_000), undefined)
  assert.equal(refusals.note('otto::a', message, 119_999), undefined)
  assert.equal(refusals.note('otto::a', message, 120_000), message)
  // A delivery or another failure in between starts the clock again.
  refusals.clear('otto::a')
  assert.equal(refusals.note('otto::a', message, 200_000), undefined)
  assert.equal(refusals.note('otto::a', 'The connection closed.', 210_000), undefined)
  assert.equal(refusals.note('otto::a', message, 400_000), undefined)
})
test('A profile mismatch locks at once', () => {
  assert.equal(
    new Refusals().note('otto::a', arrived(lockedError(gateway('profile_mismatch', 4001))!), 0),
    'profile_mismatch',
  )
})
