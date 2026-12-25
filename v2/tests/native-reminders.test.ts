import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test(
  'native task reminders respect permission, cancellation and system scheduling receipts',
  {
    skip: process.platform !== 'darwin',
  },
  (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'hq-reminders-'))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    const binary = join(dir, 'reminders')
    execFileSync(
      '/usr/bin/xcrun',
      [
        'clang',
        '-fobjc-arc',
        '-fblocks',
        '-framework',
        'Foundation',
        '-framework',
        'UserNotifications',
        'tests/mac/Reminders.m',
        '-o',
        binary,
      ],
      { timeout: 60000 },
    )
    assert.match(
      execFileSync(binary, { encoding: 'utf8', timeout: 15000 }),
      /Verified macOS reminder scheduling/,
    )
  },
)

test(
  'approvals reach Notification Center with their rank and everything else as Electron made it',
  { skip: process.platform !== 'darwin' },
  (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'hq-alert-rank-'))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    const binary = join(dir, 'rank')
    execFileSync(
      '/usr/bin/xcrun',
      [
        'clang',
        '-fobjc-arc',
        '-fblocks',
        '-Wall',
        '-Werror',
        '-framework',
        'Foundation',
        '-framework',
        'UserNotifications',
        'tests/mac/AlertRank.m',
        '-o',
        binary,
      ],
      { timeout: 60000 },
    )
    assert.match(execFileSync(binary, { encoding: 'utf8', timeout: 15000 }), /Verified macOS alert ranking/)
    // The module that ships in the app.
    execFileSync(
      '/usr/bin/xcrun',
      [
        'clang',
        '-fobjc-arc',
        '-fblocks',
        '-bundle',
        '-undefined',
        'dynamic_lookup',
        '-I' + join(process.execPath, '../../include/node'),
        '-framework',
        'Foundation',
        '-framework',
        'UserNotifications',
        '-framework',
        'AppKit',
        '-framework',
        'Security',
        'electron/MacReminders.m',
        '-o',
        join(dir, 'HQReminders.node'),
      ],
      { timeout: 60000 },
    )
  },
)
