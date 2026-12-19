import assert from 'node:assert/strict'
import test from 'node:test'
import type { Attachment, Message } from '../src/shared/types'
import { indexEntry, indexInput, libraryItems, RevisionIndex, toolRows } from '../src/components/utilityIndex'
import { collectArtifacts } from '../src/shared/artifacts'

const row = (id: string, text: string, extra: Partial<Message> = {}): Message => ({
  id,
  text,
  time: 10,
  role: 'assistant',
  ...extra,
})

test('late index batches cannot revive edits, deleted links, or another chat with the same message IDs', () => {
  const index = new RevisionIndex('library')
  const history = Array.from({ length: 900 }, (_, i) => row(String(i), 'https://example.invalid/' + i))
  const initial = index.read([history])
  assert.equal(initial.missing.length, 900)
  assert.deepEqual(initial.hits, [[]])
  const changed = row('452', 'https://edited.invalid/ https://example.invalid/1 https://example.invalid/1')
  const incoming = row('incoming', 'https://incoming.invalid/, [Plan](file:///draft/Plan.md)')
  const latest = [...history.slice(0, 452), changed, ...history.slice(454), incoming]
  for (const old of initial.missing) index.commit(old, indexEntry('library', indexInput('library', old)))
  const { hits, missing } = index.read([latest])
  const catalog = libraryItems(hits[0])
  assert.equal(missing.length, 0)
  assert.equal(catalog.links.length, 900)
  assert.deepEqual(catalog.links.slice(0, 1), [['https://incoming.invalid/', 'incoming.invalid']])
  assert.equal(catalog.files[0].name, 'Plan.md')
  assert.equal(
    catalog.links.some(([url]) => /\/(452|453)$/.test(url)),
    false,
  )
  assert.equal(catalog.links.filter(([url]) => url === 'https://example.invalid/1').length, 1)
  assert.equal(
    libraryItems(index.read([[row('452', 'https://another.invalid')]]).hits[0]).links[0][1],
    'another.invalid',
  )
})

test('long streams reuse settled links, files and step rows, including replacements away from the tail', () => {
  let reads = 0
  const message = row('start', 'https://fixture.invalid')
  Object.defineProperty(message, 'text', {
    get() {
      reads++
      return 'https://fixture.invalid [Note](/demo/note.md)'
    },
  })
  const step = row('call', 'Building', { role: 'tool', pending: true })
  const index = new RevisionIndex('library')
  const tools = toolRows([message, step], [])
  const settled = index.read([[message, step]]).hits
  const before = reads
  for (let i = 0; i < 80; i++) {
    const rows = [
      message,
      step,
      row('tail', 'https://partial.invalid/' + 'Answer'.repeat(i + 1), { pending: true }),
    ]
    assert.equal(index.read([rows]).hits, settled)
    assert.equal(toolRows(rows, tools), tools)
  }
  assert.equal(new RevisionIndex('library').read([[message]]).hits[0][0], settled[0][0])
  assert.equal(reads, before)
  assert.equal(index.read([[message, row('tail', 'https://settled.invalid/')]]).hits[0].length, 2)
  const final = { ...step, pending: false, stopped: true }
  const updated = toolRows([final, message, row('new', 'Done', { role: 'tool' })], tools)
  assert.equal(updated[1], final)
  assert.deepEqual(toolRows([message, updated[0]], updated), [updated[0]])
  assert.deepEqual(toolRows([], updated), [])
})

test('indexing is metadata-only, with room, OpenClaw, unavailable attachment and protected path boundaries', () => {
  const doc: Attachment = {
    id: 'doc',
    path: '/demo/report.md',
    name: 'report.md',
    bytes: 1,
    mime: 'text/plain',
    url: 'fictional-preview',
  }
  const room = {
    ...doc,
    id: 'room',
    path: undefined,
    roomFile: { room_id: 'studio', attachment_id: '1', event_id: '2' },
  }
  const message = row(
    'same',
    '[Local](/demo/local.md) [Private](/demo/.ssh/key.txt) https://reader:example@example.invalid',
    {
      files: [doc, room],
      thought: 'hidden notes',
      outputToken: 'private output reference',
      args: 'private arguments',
    },
  )
  const input = indexInput('artifacts', message)
  assert.deepEqual(input.files, [{ id: '', name: '', path: doc.path, bytes: 1, mime: 'text/plain' }])
  assert.doesNotMatch(
    JSON.stringify(input),
    /fictional-preview|hidden notes|private (output|arguments)|room_id/,
  )
  const limited = new RevisionIndex('links').read([[message]]).hits[0]
  assert.deepEqual(libraryItems(limited, 'room:other').files, [])
  assert.deepEqual(libraryItems(limited, 'room:studio').files, [room])
  assert.deepEqual(libraryItems(limited).files, [doc])
  assert.deepEqual(libraryItems(limited).links, [])
  const index = new RevisionIndex('library')
  const unavailable = { ...doc, missing: true, url: undefined }
  const files = libraryItems(index.read([[message, row('new', '', { files: [unavailable] })]]).hits[0]).files
  assert.deepEqual(
    files.map((f) => f.name),
    ['report.md', 'local.md'],
  )
  assert.equal(files[0], unavailable)
  const artifacts = new RevisionIndex('artifacts').read([[row('offline', '', { files: [unavailable] })]])
  assert.equal(artifacts.hits[0][0].files[0].missing, true)
})

test('worker projections retain artifact rules and never include failed or uncommitted products', () => {
  const source = { profile: 'fixture', sid: 'chat', time: 0, title: 'Demo' }
  const index = new RevisionIndex('artifacts')
  const tool = row('call', 'Tool', {
    role: 'tool',
    name: 'image_generate',
    args: 'private input',
    result: JSON.stringify({ image: '/agent/out.png', host_image: '/host/out.png' }),
  })
  const rows = [
    tool,
    { ...tool, pending: true },
    { ...tool, toolFailed: true },
    row('a', '[Draft](/demo/work.txt) https://fixture.invalid/report'),
    row('b', '/demo/hidden.pdf', { commentary: true }),
    row('c', '/demo/unsent.pdf', { delivery: 'failed' }),
  ]
  const files = index.read([rows]).hits[0].flatMap((h) => h.files)
  assert.deepEqual(
    files,
    collectArtifacts(source, rows).map((item) => item.file),
  )
  assert.deepEqual(
    files.map((f) => f.path),
    ['/host/out.png', '/demo/work.txt', 'https://fixture.invalid/report'],
  )
  assert.equal(index.read([[{ ...tool, toolFailed: true }]]).hits[0].length, 0)
})
