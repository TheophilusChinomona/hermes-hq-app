import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import test from 'node:test'
// @ts-expect-error Build scripts are plain JavaScript.
import { macArch, macTarget } from '../scripts/mac-arch.mjs'

test('the Mac target overrides the packaging host for both Electron and Xcode', () => {
  assert.equal(macArch([], 'x64'), 'x64')
  assert.equal(macArch(['--arch=x64'], 'arm64'), 'x64')
  assert.equal(macArch(['--workspace', '--arch', 'arm64'], 'x64'), 'arm64')
  assert.equal(macTarget('x64'), 'x86_64-apple-macosx13.0')
  assert.equal(macTarget('arm64', '14.0'), 'arm64-apple-macosx14.0')
  for (const option of ['--arch', '--arch=', '--arch=ia32']) {
    assert.throws(() => macArch([option], 'arm64'), /arch/)
  }
})

test('Mac builds use separate apps and versioned ZIPs with a shared release record', () => {
  for (const arch of ['arm64', 'x64']) {
    execFileSync('python3', ['-B', '-c', `
import importlib, sys, tempfile
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0, 'scripts')
release = importlib.import_module('release-beta')
mac = release.mac
arch = '${arch}'
assert mac.BETA and mac.ARCH == arch
assert mac.TARGET == ('x86_64' if arch == 'x64' else 'arm64')
assert release.bundle.parent == mac.BASE / ('release/beta/x64' if arch == 'x64' else 'release/beta')
assert release.archive == release.bundle.parent / f'HQ-2-Preview-{mac.VERSION}-{arch}.zip'
with tempfile.TemporaryDirectory() as temp, patch.object(release, 'r2_get', return_value=False) as get:
    path = Path(temp) / 'release.json'
    assert release.read_release(path, True) is None
    key = 'beta/desktop.json'
    get.assert_called_once_with(key, path, config=None)
`, 'verify', '--arch=' + arch])
  }
})
