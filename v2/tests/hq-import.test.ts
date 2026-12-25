import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { readFile, rm, mkdtemp, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { Files } from '../electron/files'
import { hqTranscript } from '../electron/hqTranscript'
import { accountDigest,scanHQ } from '../electron/hqReader'
import { HQImport } from '../electron/hqImport'
import { nativeID, savedTranscript, writeHQ } from './support/native-history'

const cipher = {
  isEncryptionAvailable: () => true,
  encryptString: (s: string) => Buffer.from(s).reverse(),
  decryptString: (b: Buffer) => Buffer.from(b).reverse().toString(),
}
async function sandbox(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'hq-import-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const root = join(dir, 'Application Support'),
    target = join(dir, 'desktop')
  const files = await writeHQ(root)
  return { root, target, files }
}
test('HQT3 through HQT7 parse full records without exposing private tool input, output, paths or reasoning', () => {
  for (let i = 3; i < 8; i++) {
    const bytes = savedTranscript(i)
    const { partial, rows } = hqTranscript(bytes)
    assert.ok(partial)
    assert.deepEqual(
      rows.map((m) => m.text),
      ['Can we stop here?', 'The draft is ready.'],
    )
    assert.equal(rows[1].files?.[0].name, 'report.txt')
    assert.equal(rows[1].files?.[0].bytes, 9)
    assert.doesNotMatch(JSON.stringify(rows), /private|secret|helper|reasoning/)
    for (let j = 0; j < bytes.length; j++) assert.throws(() => hqTranscript(bytes.subarray(0, j)))
  }
  assert.throws(() => hqTranscript(savedTranscript(2)))
  assert.throws(() => hqTranscript(Buffer.concat([savedTranscript(), Buffer.alloc(2)])))
})
test('HQ folder matches only this signed-in account, validates scopes and symlinks and tolerates damaged caches', async (t) => {
  const { root, files } = await sandbox(t)
  await writeHQ(root, nativeID + '2', 'Other account text')
  const profiles = new Set(['jasper', 'atlas'])
  const result = await scanHQ(root, nativeID, profiles)
  const byDigest=await scanHQ(root,'digest:'+accountDigest(nativeID),profiles)
  assert.deepEqual({...byDigest,data:{...byDigest.data,date:result.data.date}},result)
  assert.equal(result.data.items.length, 5)
  assert.equal(result.data.files, 2)
  assert.equal(result.data.skipped, 2)
  assert.deepEqual(result.data.state.unread, ['atlas'])
  assert.equal(result.data.state.seen.jasper, 1700000000000)
  assert.deepEqual(result.items.find((i) => i.content.text === 'A saved idea')?.content.links, [
    'https://example.invalid/',
  ])
  assert.doesNotMatch(JSON.stringify(result), /Other account text|PRIVATE WRONG SIGN-IN|private reasoning/)
  assert.ok(JSON.stringify(result.data.state.docs.library).includes('Condense this text'))
  await assert.rejects(scanHQ(root, 'unknown|user', profiles), /No supported/)
  const path = join(root, 'HQNAttachments', files.k, files.id, 'todo.txt')
  await rm(path)
  await symlink(join(root, 'lists', 'botstate-' + files.k + '.json'), path)
  const again = await scanHQ(root, nativeID, profiles)
  assert.equal(again.data.files, 1)
  assert.equal(again.data.skipped, 3)
  assert.equal(again.data.skippedByReason?.['Missing or unreadable attachments'],1)
  assert.equal(Object.values(again.data.skippedByReason??{}).reduce((a,b)=>a+b,0),again.data.skipped)
  assert.doesNotMatch(JSON.stringify(again.data.skippedByReason),/todo.txt|PRIVATE/)
})
test('migration is idempotent and reversible, isolates re-created profiles, keeps old data and stages a copy only on request', async (t) => {
  const { root, target, files } = await sandbox(t)
  let key = nativeID,
    home = 'jasper-A'
  const service = () =>
    new HQImport(
      target,
      cipher,
      () => key,
      () =>
        new Map([
          ['jasper', home],
          ['atlas', 'atlas-A'],
        ]),
      async () => root,
      new Files(target, true),
    )
  let store = service()
  const scan = async () => (await store.request({ action: 'scan' })).preview!.id
  const stale = await scan()
  home = 'jasper-B'
  await assert.rejects(store.request({ action: 'import', review: stale }), /changed/)
  const first = (await store.request({ action: 'import', review: await scan() })).archive!
  assert.equal(first.items.length, 5)
  assert.match((await store.request({ action: 'scan' })).notice!, /already imported/)
  store = service()
  const detail = { archive: first.id, item: first.items.find((i) => i.labels?.includes('todo.txt'))!.id }
  const { content } = await store.request({ action: 'read', ...detail })
  assert.equal(content!.text, 'A saved idea')
  assert.ok(!content!.attachments)
  const opened = (await store.request({ action: 'recover', ...detail })).content!
  assert.equal(await readFile(opened.attachments![0].path!, 'utf8'), 'Notes')
  assert.ok(
    opened.attachments![0].path!.startsWith(target) ||
      opened.attachments![0].path!.includes(join('desktop', 'Attachments') + sep),
  )
  const drafts = join(root, 'drafts', files.k + '.json')
  const before = await readFile(drafts, 'utf8')
  await writeHQ(root, nativeID, 'New copy')
  const second = (await store.request({ action: 'import', review: await scan() })).archive!
  assert.notEqual(second.id, first.id)
  const undo = await store.request({ action: 'undo', review: second.id })
  assert.equal(undo.archive?.id, first.id)
  assert.equal((await store.request({ action: 'read', ...detail })).content!.text, 'A saved idea')
  assert.equal(await readFile(drafts, 'utf8'), before.replace('A saved idea', 'New copy'))
  key = nativeID + 'other'
  assert.equal((await store.request({ action: 'status' })).archive, undefined)
  await assert.rejects(store.request({ action: 'read', ...detail }))
  key = nativeID
  home = 'jasper-C'
  await assert.rejects(store.request({ action: 'read', ...detail }), /changed/)
  assert.equal((await store.request({ action: 'status' })).archive!.items.length, 0)
  await store.request({ action: 'undo', review: first.id })
  assert.equal((await store.request({ action: 'status' })).archive, undefined)
})

test('preview inventories history references without granting file access or listing other Bot identities',async t=>{
 const {root}=await sandbox(t)
 const {data}=await scanHQ(root,nativeID,new Set(['jasper']))
 assert.equal(data.inventory?.cachedFiles,1)
 assert.equal(data.inventory?.unavailableProfiles,1)
 assert.equal(data.inventory?.historyWithoutCopy,0)
 assert.doesNotMatch(JSON.stringify(data.inventory),/atlas|report|private/)
})
