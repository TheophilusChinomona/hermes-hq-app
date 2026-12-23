import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { bootstrap, localSource } from '../electron/connection'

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
