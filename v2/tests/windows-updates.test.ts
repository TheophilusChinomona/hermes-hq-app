import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import type { AutoUpdater, Dialog, MessageBoxOptions } from 'electron'
import { betaUpdates, validateBetaManifest, windowsChannel, type UpdateManifest } from '../electron/betaUpdates'
import { WindowsUpdater, acceptsUpdates, installerArguments, samePublisher } from '../electron/windowsUpdates'
// @ts-expect-error Build scripts are plain JavaScript.
import { signs } from '../scripts/package-windows.mjs'

const setup = Buffer.from('a made-up installer')
const manifest: UpdateManifest = {
  name: '2.0.6',
  url: 'https://gethqapp.com/beta/HQ-2-Preview-2.0.6-x64-setup.exe',
  sha256: createHash('sha256').update(setup).digest('hex'),
  size: setup.length,
}

function fixture(t: TestContext, { body = setup, trusted = true }: { body?: Buffer; trusted?: boolean } = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'hq-updates-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  const runs: [string, string[]][] = []
  const events: string[] = []
  const updater = new WindowsUpdater({
    folder,
    exe: 'HQ.exe',
    load: async () => new Response(new Uint8Array(body)),
    quit: () => events.push('quit'),
    trusted: async () => trusted,
    run: (file, args) => runs.push([file, args]),
  })
  for (const name of ['update-available', 'update-downloaded', 'error']) updater.on(name, () => events.push(name))
  return { folder, runs, events, updater, file: join(folder, 'HQ-2-Preview-2.0.6-x64-setup.exe') }
}

test('a Windows update downloads once, waits for the restart and runs when HQ quits', async (t) => {
  const { folder, updater, runs, events, file } = fixture(t)
  writeFileSync(join(folder, 'HQ-2-Preview-2.0.5-x64-setup.exe'), 'old')
  await updater.download(manifest)
  assert.deepEqual(events, ['update-available', 'update-downloaded'])
  assert.deepEqual(readFileSync(file), setup)
  assert(!existsSync(join(folder, 'HQ-2-Preview-2.0.5-x64-setup.exe')))
  updater.tidy() // Never removes the update that is waiting.
  assert(existsSync(file))
  updater.quitAndInstall()
  assert.equal(events.at(-1), 'quit')
  updater.installOnQuit()
  updater.installOnQuit()
  assert.deepEqual(runs, [[file, installerArguments(true)]])
})

test('staying after choosing to restart installs on a later quit without opening HQ again', async (t) => {
  const { updater, runs } = fixture(t)
  updater.installOnQuit()
  assert.equal(runs.length, 0)
  await updater.download(manifest)
  updater.quitAndInstall()
  updater.stay()
  updater.installOnQuit()
  assert.deepEqual(runs.map(([, args]) => args), [installerArguments(false)])
})

test('a changed, oversized, short or differently signed installer is removed and never runs', async (t) => {
  const cases = [
    { body: Buffer.from('a made-up installes') },
    { body: Buffer.concat([setup, setup]) },
    { body: setup.subarray(1) },
    { trusted: false },
  ]
  for (const options of cases) {
    const { updater, runs, events, file } = fixture(t, options)
    await updater.download(manifest)
    assert.deepEqual(events, ['update-available', 'error'])
    assert(!existsSync(file))
    updater.installOnQuit()
    assert.deepEqual(runs, [])
  }
})

test('Windows asks its own feed, needs a digest and uses wording for a PC', async () => {
  const asked: string[] = []
  const prompts: MessageBoxOptions[] = []
  const started: UpdateManifest[] = []
  const updater = new WindowsUpdater({ folder: '', exe: '', load: fetch, quit() {} })
  const updates = betaUpdates(
    updater as unknown as AutoUpdater,
    { showMessageBox: async (box: MessageBoxOptions) => (prompts.push(box), { response: 1 }) } as unknown as Dialog,
    '2.0.5',
    () => undefined,
    undefined,
    async (url) => (asked.push(String(url)), Response.json(manifest)),
    undefined,
    windowsChannel('x64', (found) => started.push(found)),
  )
  await updates.check(false)
  assert.deepEqual(asked, ['https://gethqapp.com/beta/windows/x64/2.0.5'])
  assert.deepEqual(started, [manifest])
  updater.emit('update-downloaded', {}, '', '2.0.6')
  assert.equal(updates.phase, 'ready')
  assert.doesNotMatch(prompts[0].detail!, /Workspace app|Applications/)

  const { file } = windowsChannel('arm64', () => {})
  assert.throws(() => validateBetaManifest(manifest, '2.0.5', file, true), /location/)
  const { sha256: _, ...bare } = manifest
  assert.throws(() => validateBetaManifest(bare, '2.0.5', windowsChannel('x64', () => {}).file, true), /digest/)
})

test('only a signed build updates itself', () => {
  assert.equal(acceptsUpdates('/app', () => '{"updates":true}'), true)
  assert.equal(acceptsUpdates('/app', () => '{}'), false)
  assert.equal(acceptsUpdates('/missing'), false)
  assert.deepEqual(['HQ 2 Preview.exe', 'ffmpeg.dll', 'dxil.dll', 'icudtl.dat'].filter(signs), ['HQ 2 Preview.exe', 'ffmpeg.dll'])
})

test('Windows compares the publisher and version of two programs', { skip: process.platform !== 'win32' }, async () => {
  const node = process.execPath
  const other = join(process.env.SystemRoot!, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const version = process.versions.node
  assert.equal(await samePublisher(node, node, version), true)
  assert.equal(await samePublisher(node, node, '1.0.0'), false)
  assert.equal(await samePublisher(other, node, version), false)
  assert.equal(await samePublisher(node, node + '.missing', version), false)
})
