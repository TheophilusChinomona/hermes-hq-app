import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

test(
  'Mac native serialization and redaction use only synthetic records',
  { skip: process.platform !== 'darwin' },
  async (t) => {
    const work = await mkdtemp(join(tmpdir(), 'hq-native-test-'))
    t.after(() => rm(work, { recursive: true, force: true }))
    const sources = (await readdir('electron/mac'))
      .filter((file) => file.endsWith('.swift'))
      .map((name) => join('electron/mac', name))
    const executable = join(work, 'MacServiceTests')
    const run = promisify(execFile)
    await run('/usr/bin/xcrun', [
      'swiftc',
      '-target',
      (process.arch === 'arm64' ? 'arm64' : 'x86_64') + '-apple-macosx13.0',
      '-parse-as-library',
      ...sources,
      'tests/mac-access-native.swift',
      '-o',
      executable,
    ])
    const { stdout } = await run(executable, [], { cwd: work })
    assert.match(stdout, /Verified synthetic Mac service replies/)
  },
)
