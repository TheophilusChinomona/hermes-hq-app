import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { pythonHelper } from '../electron/agent'
import { bootstrap, localCommand, localInstallation, localSource } from '../electron/connection'

test('Windows finds the installed Hermes code and its Python', { skip: process.platform !== 'win32' }, async (t) => {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'hq-win-')))
  const before = { ...process.env }
  t.after(async () => {
    process.env = before
    await rm(home, { recursive: true, force: true })
  })
  delete process.env.HQ_BOT_HERMES
  process.env.HERMES_HOME = home
  const root = join(home, 'hermes-agent')
  const python = join(root, 'venv', 'Scripts', 'python.exe')
  await mkdir(join(root, 'venv', 'Scripts'), { recursive: true })
  await writeFile(join(root, 'hermes_constants.py'), '')
  await writeFile(python, '')
  assert.deepEqual(localSource(), { python, script: undefined, base: home, root })
  // Without the attach script, connections go through the CLI.
  assert.equal(bootstrap('default'), undefined)
})

test('Windows finds Hermes installed since HQ opened', { skip: process.platform !== 'win32' }, async (t) => {
  const local = await realpath(await mkdtemp(join(tmpdir(), 'hq-win-')))
  const before = { ...process.env }
  t.after(async () => {
    process.env = before
    await rm(local, { recursive: true, force: true })
  })
  delete process.env.HQ_BOT_HERMES
  delete process.env.HERMES_HOME
  process.env.LOCALAPPDATA = local
  process.env.PATH = ''
  assert.equal(localInstallation(), 'missing')
  const program = join(local, 'hermes', 'bin', 'hermes.exe')
  await mkdir(join(local, 'hermes', 'bin'), { recursive: true })
  await writeFile(program, '')
  assert.equal(localCommand().bin, program)
  assert.equal(localInstallation(), 'installed')
})

test('Windows sends a large Python helper over stdin', () => {
  const code = '# é\n'.repeat(20000)
  const windows = pythonHelper(code, ['root'], '{"a":1}', 'win32')
  assert.ok(windows.args.join(' ').length < 1000)
  assert.equal(windows.input, Buffer.byteLength(code) + '\n' + code + '{"a":1}')
  assert.deepEqual(pythonHelper('pass', ['root'], '{}', 'darwin'), { args: ['-I', '-c', 'pass', 'root'], input: '{}' })
})

test('Linux sends a large Python helper over stdin instead of one oversized argument', () => {
  const code = '# é\n'.repeat(30000)
  const linux = pythonHelper(code, ['root'], '{"a":1}', 'linux')
  assert.ok(Buffer.byteLength(code) > 128 * 1024)
  assert.ok(linux.args.every((arg) => Buffer.byteLength(arg) < 128 * 1024))
  assert.equal(linux.input, Buffer.byteLength(code) + '\n' + code + '{"a":1}')
})
