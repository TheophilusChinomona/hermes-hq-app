import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { readdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'
import type { ShortcutRequest } from '../../src/shared/macShortcuts'

// Only the test runner's private inbox is connected to these pipes.
export async function nativeShortcuts(root: string, mode: 'all' | 'migration' = 'all') {
  const executable = join(root, 'Intents')
  const sources = (await readdir('electron/mac'))
    .filter((name) => name.endsWith('.swift'))
    .map((name) => join('electron/mac', name))
  await promisify(execFile)('/usr/bin/xcrun', [
    'swiftc',
    '-target',
    (process.arch === 'arm64' ? 'arm64' : 'x86_64') + '-apple-macosx13.0',
    '-module-name',
    'HQMacIntentsTest',
    '-parse-as-library',
    ...sources,
    'tests/mac-shortcuts-native.swift',
    '-o',
    executable,
  ])

  const args = mode === 'migration' ? [resolve('tests/mac/ShortcutsV1.json')] : []
  const child = spawn(executable, args, {
    cwd: root,
    env: { ...process.env, TMPDIR: root, HOME: root, CFFIXED_USER_HOME: root, TZ: 'America/Chicago' },
    timeout: 20000,
  })
  const closed = once(child, 'close')
  const requests = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  let errors = ''
  child.stderr.on('data', (value) => (errors += value))
  return {
    async next() {
      const line = await requests.next()
      if (!line.done)
        return JSON.parse(line.value) as Pick<ShortcutRequest, 'command' | 'args' | 'ticket' | 'expires'>
    },
    reply(packet: Record<string, unknown>) {
      child.stdin.write(JSON.stringify(packet) + '\n')
    },
    async done() {
      const [status, signal] = await closed
      assert.equal(status, 0, errors || String(signal))
    },
    stop() {
      if (child.exitCode === null && !child.signalCode) child.kill()
    },
  }
}
