import assert from 'node:assert/strict'
import test from 'node:test'
import { ConnectionCards } from '../electron/connectionCards'
import { connectionWords, launchFacts } from '../src/shared/connectionWords'
import catalog from '../src/shared/chinese.json'
import type * as W from '../vendor/hermes/gateway-contract.generated'

const target = (more: Partial<W.ConnectionOperationTarget>): W.ConnectionOperationTarget =>
  ({ name: 'notes', kind: 'mcp', action: 'install', state: 'pending', ...more })

test('the button and the finished line say what approving does', () => {
  const said = (more: Partial<W.ConnectionOperationTarget>) => {
    const { button, done } = connectionWords(target(more))
    return [button, done]
  }
  assert.deepEqual(said({}), ['Add server', '%@ connected'])
  assert.deepEqual(said({ update: true }), ['Update', '%@ updated'])
  assert.deepEqual(said({ action: 'enable' }), ['Turn on', '%@ is on'])
  assert.deepEqual(said({ action: 'disable' }), ['Turn off', '%@ is off'])
  assert.deepEqual(said({ action: 'remove' }), ['Remove', '%@ removed'])
  assert.deepEqual(said({ action: 'reconnect' }), ['Reconnect', '%@ connected'])
  assert.deepEqual(said({ action: 'authorize' }), ['Connect', '%@ connected'])
  assert.deepEqual(said({ kind: 'connector', action: 'connect' }), ['Connect', '%@ connected'])
  assert.deepEqual(said({ kind: 'plugin' }), ['Install', '%@ is ready'])
})
test('every action has Chinese text', () => {
  for (const kind of ['connector', 'mcp', 'plugin', 'skill'] as const)
    for (const action of ['authorize', 'connect', 'disable', 'enable', 'install', 'reconnect', 'remove'] as const)
      for (const update of [false, true])
        for (const text of Object.values(connectionWords(target({ kind, action, update })))) assert.ok(text in catalog, text)
})
test('a server shows its whole command, folder, previous command and variable names', () => {
  const command = 'node server.js ' + '--flag '.repeat(400)
  assert.deepEqual(
    launchFacts({ kind: 'stdio', target: command, previous_target: 'node old.js', cwd: '/Users/me/notes', env: ['NOTES_KEY', 'HOME'] }),
    [
      ['Runs a command on the Hermes computer', command], ['Was', 'node old.js'], ['Folder', '/Users/me/notes'],
      ['Environment variables', 'NOTES_KEY, HOME'],
    ],
  )
  assert.deepEqual(launchFacts({ kind: 'remote', target: 'https://notes.example.com/mcp' }), [['Contacts a web address', 'https://notes.example.com/mcp']])
  // An older gateway may leave the kind out.
  assert.deepEqual(launchFacts({ target: 'npx notes' } as W.ConnectionTargetLaunch), [['', 'npx notes']])
  assert.deepEqual(launchFacts(null), [])
})
test('a server that was turned off or removed is not announced as connected', () => {
  const cards = new ConnectionCards()
  const payload = (seq: number, state: 'pending' | 'connected', more = {}) => ({
    op_id: 'op', seq, deadline_at: Date.now() / 1000 + 600, targets: [
      target({ name: 'gone', action: 'remove', state }), target({ name: 'off', action: 'disable', state }), target({ name: 'on', state }),
    ], ...more,
  })
  cards.open('ivy', 'studio', payload(1, 'pending'))
  assert.deepEqual(cards.update('ivy', 'studio', payload(2, 'connected', { settled: true })), { settled: ['on'] })
})
