import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'

test(
  'Mac Device Access uses synthetic records across time zones without opening stores',
  {
    skip: process.platform !== 'darwin',
  },
  async (t) => {
    const work = await mkdtemp(join(tmpdir(), 'hq-access-parity-'))
    t.after(() => rm(work, { recursive: true, force: true }))
    const executable = join(work, 'DeviceAccessParity')
    const run = promisify(execFile)
    const sources = (await readdir('electron/mac'))
      .filter((file) => file.endsWith('.swift'))
      .map((file) => join('electron/mac', file))
    await run('/usr/bin/xcrun', [
      'swiftc',
      '-target',
      (process.arch === 'arm64' ? 'arm64' : 'x86_64') + '-apple-macosx13.0',
      '-parse-as-library',
      ...sources,
      'tests/mac-access-parity.swift',
      '-o',
      executable,
    ])
    for (const TZ of ['America/Chicago', 'Pacific/Kiritimati', 'UTC']) {
      const { stdout } = await run(executable, [], { cwd: work, env: { ...process.env, TZ } })
      assert.match(stdout, /Synthetic Device Access checks passed/)
    }
  },
)
