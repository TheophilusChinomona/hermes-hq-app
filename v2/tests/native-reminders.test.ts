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
