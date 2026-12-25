import assert from 'node:assert/strict'
import test from 'node:test'
import { CameraGrants, mayUseCamera } from '../electron/camera'

test('only a copy of HQ that macOS would let near a camera offers one', () => {
  const plist = (value: string) =>
    '<plist><dict><key>com.apple.security.device.camera</key>' + value + '</dict></plist>'
  assert.equal(mayUseCamera('CodeDirectory v=20500 flags=0x10000(runtime) hashes=9'), false)
  assert.equal(mayUseCamera('flags=0x10000(runtime)\n' + plist('<false/>')), false)
  assert.equal(mayUseCamera('flags=0x10000(runtime)\n' + plist('<true/>')), true)
  assert.equal(mayUseCamera('flags=0x2(adhoc) hashes=9'), true)
  assert.equal(mayUseCamera('flags=0x10002(adhoc,runtime)'), false)
})

test('video is allowed only for a window whose camera sheet is open, and never with sound', () => {
  const grants = new CameraGrants()
  assert.equal(grants.allows(4, ['video']), false)
  grants.start(4)
  assert.equal(grants.allows(4, ['video']), true)
  assert.equal(grants.allows(5, ['video']), false)
  assert.equal(grants.allows(4, ['video', 'audio']), false)
  assert.equal(grants.allows(4, undefined), false)
  grants.stop(4)
  assert.equal(grants.allows(4, ['video']), false)
})
