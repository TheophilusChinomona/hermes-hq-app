// Input comes only from tests/mac/MigrationFixture.swift in the disposable
// Catalyst build. Never enumerate the installed app's Application Support.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Continuity } from '../electron/continuity'
import { Files } from '../electron/files'
import { HQImport } from '../electron/hqImport'
import { accountDigest } from '../electron/hqReader'
import { nativeID } from '../tests/support/native-history'
import type { GatewayClient } from '../vendor/hermes/node/gateway-client'

async function digest(root: string) {
  const hash = createHash('sha256')
  for (const item of (await readdir(root, { withFileTypes: true, recursive: true }))
    .filter((row) => row.isFile())
    .map((row) => join(row.parentPath, row.name))
    .sort())
    hash.update(item).update(await readFile(item))
  return hash.digest('hex')
}

async function verify(root: string, local: string) {
  const before = await digest(root)
  const profile = 'jasper',
    sid = 'sample-Québec'
  const homes = new Map([
    [profile, 'fixture-jasper'],
    ['atlas', 'fixture-atlas'],
  ])
  let account = 'digest:' + accountDigest(nativeID)
  // Exercise the same persistence boundaries without an OS Keychain prompt.
  const cipher = {
    isEncryptionAvailable: () => true,
    encryptString: (s: string) => Buffer.from(s).reverse(),
    decryptString: (b: Buffer) => Buffer.from(b).reverse().toString(),
  }
  const start = () => {
    const files = new Files(local, true)
    return {
      files,
      continuity: new Continuity(local, cipher, files, (key) => homes.get(key)),
      archive: new HQImport(
        local,
        cipher,
        () => account,
        () => homes,
        async () => root,
        files,
      ),
    }
  }
  const first = start()
  const scan = await first.archive.request({ action: 'scan' })
  assert.ok(scan.preview)
  assert.equal(scan.preview.files, 16)
  assert.equal(scan.preview.skipped, 0)
  assert.equal(scan.preview.inventory?.cachedFiles, 1)
  assert.equal(scan.preview.inventory?.unavailableProfiles, 1)
  assert.equal(scan.preview.inventory?.historyWithoutCopy, 1)
  assert.deepEqual(scan.preview.state.docs.bots, {
    pinOrder: ['atlas', profile],
    rowOrder: [profile, 'atlas'],
  })
  assert.equal(scan.preview.items.length, 2)
  const history = scan.preview.items.find((i) => i.kind === 'chat')!
  const draft = scan.preview.items.find((i) => i.kind === 'draft')!
  assert.equal(history.sid, sid)
  assert.equal(history.profile, profile)
  assert.equal(history.title, 'Samples & drawings')
  assert.equal(draft.sid, sid)
  assert.equal(draft.profile, profile)
  assert.equal(draft.labels?.length, 16)
  assert.equal((await first.archive.request({ action: 'status' })).archive, undefined)
  const imported = (await first.archive.request({ action: 'import', review: scan.preview.id })).archive!
  const current = start()
  assert.match((await current.archive.request({ action: 'scan' })).notice!, /already imported/)
  const chat = { archive: imported.id, item: history.id }
  const saved = (await current.archive.request({ ...chat, action: 'read' })).content!
  assert.deepEqual(
    saved.rows.map((m) => m.text),
    ['Please show the samples.', 'Walnut, oak and maple.'],
  )
  assert.equal(saved.rows[1].files?.[0]?.name, 'file.txt')
  assert.doesNotMatch(JSON.stringify(saved), /UNEXPORTED-/)
  assert.ok(saved.rows.every((m) => m.protectedTurn))
  const open = (await current.archive.request({ action: 'recover', archive: imported.id, item: draft.id }))
    .content!
  assert.equal(open.text, 'Unsent samples')
  assert.equal(open.attachments?.length, 16)
  const ref = { key: profile + '::' + sid, profile }
  current.continuity.remember({ ...ref, ids: open.attachments!.map((f) => f.id) })
  const restored = start()
  const generation = 'migration-test'
  restored.continuity.index(generation)
  const picks = await restored.continuity.restore({ ...ref, generation })
  await restored.continuity.restore({ generation, finish: true })
  assert.ok(picks)
  assert.equal(picks.length, 16)
  const names: string[] = []
  const gateway = {
    request: async (method: string, params: { name: string; session_id: string; data_url: string }) => {
      assert.equal(method, 'file.attach')
      assert.equal(params.session_id, sid)
      names.push(params.name)
      assert.equal(Buffer.from(params.data_url.split(',')[1], 'base64').toString(), 'Swatch ' + names.length)
      return { attached: true, ref_text: '@file:/sample-' + names.length + '.txt' }
    },
  } as unknown as GatewayClient
  const batch = await restored.files.attach(gateway, sid, picks, 'reviewed', profile)
  assert.equal(batch.refs.length, 16)
  assert.deepEqual(
    names,
    Array.from({ length: 16 }, (_, i) => 'Oak ' + (i + 1) + '.txt'),
  )
  account = 'digest:' + accountDigest(nativeID + '-other')
  await assert.rejects(restored.archive.request({ action: 'read', ...chat }))
  account = 'digest:' + accountDigest(nativeID)
  await restored.archive.request({ action: 'undo', review: imported.id })
  assert.equal((await start().archive.request({ action: 'status' })).archive, undefined)
  assert.equal(await digest(root), before)
  console.log(
    'Mac migration passed: HQT7, native attachments and drafts, pins and ordering, missing history, removed Bot, account isolation, 16 files and bytes after relaunch, re-import, undo and source integrity.',
  )
}

async function main() {
  const dir = await mkdtemp(join(tmpdir(), 'hq-mac-migration-'))
  try {
    await verify(process.argv[2], dir)
  } finally {
    await rm(dir, { force: true, recursive: true })
  }
}
void main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
