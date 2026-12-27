import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  chooseSoftwareRendering,
  hardwareAccelerationEnabled,
  gpuRecovery,
  softwareRenderingPath,
} from '../electron/gpuFallback'

test('choosing software rendering keeps it until hardware acceleration is turned back on', (t) => {
  const root = join(mkdtempSync(join(tmpdir(), 'hq-rendering-')), 'data')
  t.after(() => rmSync(join(root, '..'), { recursive: true, force: true }))
  assert.equal(hardwareAccelerationEnabled(root), true)
  chooseSoftwareRendering(root)
  assert.equal(hardwareAccelerationEnabled(root), false)
  const file = softwareRenderingPath(root)
  assert.ok(existsSync(file))
  assert.equal(readFileSync(file, 'utf8'), '1')
})

const failed = { type: 'GPU', reason: 'launch-failed' }
const first = { platform: 'linux' as NodeJS.Platform, hardwareEnabled: true, retried: false, uptimeMs: 5_000, handled: false }

test('a GPU process that could not launch restarts HQ Bot before giving up on hardware acceleration', () => {
  assert.equal(gpuRecovery(failed, first), 'restart')
  assert.equal(gpuRecovery(failed, { ...first, retried: true }), 'software')
  assert.equal(gpuRecovery(failed, { ...first, retried: true, uptimeMs: 3_600_000 }), 'restart')
  assert.equal(gpuRecovery(failed, { ...first, hardwareEnabled: false }), 'restart')
  assert.equal(gpuRecovery(failed, { ...first, hardwareEnabled: false, retried: true }), 'none')
})

test('other process endings and a restart already under way change nothing', () => {
  for (const ended of [
    { type: 'GPU', reason: 'crashed' },
    { type: 'GPU', reason: 'clean-exit' },
    { type: 'GPU', reason: 'killed' },
    { type: 'Renderer', reason: 'launch-failed' },
    { type: 'Utility', reason: 'oom' },
  ]) {
    assert.equal(gpuRecovery(ended, first), 'none')
  }
  assert.equal(gpuRecovery(failed, { ...first, handled: true }), 'none')
})

test('a Mac and Windows are left to Chromium’s own recovery', () => {
  for (const platform of ['darwin', 'win32'] as const)
    for (const retried of [false, true]) assert.equal(gpuRecovery(failed, { ...first, platform, retried }), 'none')
})
