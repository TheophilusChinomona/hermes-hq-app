import test from 'node:test'
import assert from 'node:assert/strict'
import { connectAddress } from '../electron/connectLink'

test('connect QR accepts exactly one HTTPS gateway with optional port', () => {
  assert.equal(connectAddress('hermes://connect?url=https%3A%2F%2FStudio.Example%3A8443%2F'), 'https://studio.example:8443')
  assert.equal(connectAddress('HERMES://connect?url=https://studio.example/'), 'https://studio.example')
  for (const raw of ['http://studio.example', 'https://single', 'https://a.b:0', 'https://a.b:99999',
    'https://a.b/login', 'https://a.b/..', 'https://a.b?key=abc', 'https://a.b#abc', 'https://a.b@c.d',
    'https://alice:secret@studio.example', 'https://studio.example\\other', 'https://a.b\n',
    'https://a..b', 'https://a.b%2f', 'https://0x7f.1', 'https://' + 'a'.repeat(300) + '.b'])
    assert.equal(connectAddress('hermes://connect?url=' + encodeURIComponent(raw)), undefined, raw)
  for (const link of ['hermes://open?url=', 'hermes://x@connect?url=', 'hermes://connect/path?url=',
    'http://connect?url=', 'hermes://connect?url=https://x.y&url=', 'hermes://connect?token=a&url='])
    assert.equal(connectAddress(link + 'https://studio.example'), undefined)
})
