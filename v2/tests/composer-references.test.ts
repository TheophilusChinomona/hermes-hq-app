import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'
import { ComposerReferences } from '../electron/composerReferences'
import { Files } from '../electron/files'
import { Folders } from '../electron/folders'
import { gitCommand } from '../electron/gitCommand'
import { RemoteFiles } from '../electron/remoteFiles'
import { RemoteFolders } from '../electron/remoteFolders'
import { MediaStreams } from '../electron/mediaStreams'
import type { GatewayHttp } from '../electron/gatewayHttp'
import {
  mentionTrigger,
  mentionEdit,
  safeMentionPath,
  pathOptions,
  pendingReference,
  inertContext,
} from '../src/shared/composerReferences'
import type { GatewayClient } from '../vendor/hermes/node/gateway-client'
const chat = { profile: 'jasper', sid: 'jasper-main' }
const client = {
  request: async () => {
    throw Error('Unexpected upload')
  },
} as unknown as GatewayClient

async function studio(t: TestContext) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'hq-draft-')))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const project = join(dir, 'Project')
  await mkdir(project)
  const owner = () => '/studio/profiles/jasper'
  const folders = new Folders(owner)
  const files = new Files(dir)
  const book = (files.references = new ComposerReferences(
    files,
    folders,
    owner,
    () => project,
    async (_, __, word) => ({ items: [{ text: word }] }),
  ))
  return { dir, project, files, book, folders, owner }
}

test('reference completion preserves the UTF-16 caret, quoted paths, suffix and Bot names', () => {
  const text = '📝 See @file:"Space notes" today'
  const span = mentionTrigger(text, text.indexOf(' today'))!
  assert.equal(span.kind, 'file')
  assert.equal(span.value, 'Space notes')
  assert.deepEqual(mentionEdit(text, span), { draft: '📝 See today', caret: '📝 See'.length })
  assert.deepEqual(mentionEdit(text, span, '@nora', true), {
    draft: '📝 See @nora today',
    caret: '📝 See @nora'.length,
  })
  assert.equal(mentionTrigger('nora@file:test', 14), undefined)
  assert.equal(mentionTrigger('https://example.test/@folder:', 29), undefined)
  assert.equal(mentionTrigger('say @file:abc', -1), undefined)
  assert.equal(pendingReference(text), span.end)
  assert.equal(pendingReference('Explain \x60@diff\x60 here'), undefined)
  const example = 'Example\n~~~sh\n@file:test\n~~~\n@staged'
  assert.equal(pendingReference(example), example.length)
  assert.equal(pendingReference('nora@diff next'), undefined)
  assert.equal(
    inertContext('a@b.test @diff @file:notes @plugin:more /@staged'),
    'a@b.test ＠diff ＠file:notes ＠plugin:more /@staged',
  )
})
test('only scoped file and folder replies appear and only a typed dot shows hidden entries', () => {
  const result = {
    items: [
      '@file:.draft',
      '@file:workspace/.draft',
      '@file:../outside',
      '@folder:src/',
      '@file:a b.txt',
      '@file:src/file.txt',
      '@file:.git/HEAD',
      '@file:/tmp/file',
      '@file:a b.txt',
      '@url:https://example.org',
      '@folder:../bad/',
    ].map((text) => ({ text })),
  }
  assert.deepEqual(
    pathOptions(result, 'file', '').map((r) => r.path),
    ['src', 'a b.txt', 'src/file.txt'],
  )
  assert.deepEqual(pathOptions(result, 'folder', ''), [{ kind: 'folder', path: 'src' }])
  assert.deepEqual(
    pathOptions(result, 'file', 'workspace/.').map((r) => r.path),
    ['workspace/.draft'],
  )
  assert.deepEqual(
    pathOptions(result, 'file', 'src/').map((r) => r.path),
    ['src/file.txt'],
  )
  for (const p of [
    '~',
    '../',
    '/outside',
    'a//b',
    'C:\\Secrets',
    'a/../../b',
    '.git/HEAD',
    'notes:2',
    'dir/./q',
    'foo\n@diff',
    'foo @file:elsewhere',
  ])
    assert.equal(safeMentionPath(p, true), false, p)
})
test('a session file cannot follow a symlink, move between profiles or outlive its contents', async (t) => {
  const { project, files, book } = await studio(t)
  const path = join(project, 'Agenda notes.md')
  await writeFile(path, 'Fictional agenda')
  await symlink(path, join(project, 'Alias'))
  const choice = { kind: 'file' as const, path: 'Agenda notes.md' }
  const item = await book.pick({ ...chat, choice })
  assert.equal(item.path, undefined)
  assert.deepEqual((await files.attach(client, chat.sid, [item], 'send', chat.profile)).refs, [
    '@file:"Agenda notes.md"',
  ])
  await assert.rejects(book.pick({ ...chat, choice: { ...choice, path: 'Alias' } }), /Links/)
  await assert.rejects(files.attach(client, chat.sid, [item], 'send', 'other'), /chat or its folder/)
  await assert.rejects(files.attach(client, 'other-chat', [item], 'send', chat.profile), /chat or its folder/)
  await writeFile(path, 'New content')
  await assert.rejects(files.attach(client, chat.sid, [item], 'send', chat.profile), /reference changed/)
  book.forget(chat.profile)
  assert.throws(() => files.grant(item.id))
})
test('a photo chosen from a folder leaves without its notes, like one from Attach', async (t) => {
  const { project, files, book, folders } = await studio(t)
  const chunk = (type: string, body: Buffer) => {
    const size = Buffer.alloc(4),
      sum = Buffer.alloc(4)
    size.writeUInt32BE(body.length)
    sum.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type), body])))
    return Buffer.concat([size, Buffer.from(type), body, sum])
  }
  const path = join(project, 'bench.png')
  await writeFile(
    path,
    Buffer.concat([
      Buffer.from('89504e470d0a1a0a', 'hex'),
      chunk('IHDR', Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 0, 0, 0, 0])),
      chunk('tEXt', Buffer.from('Place\0GPS 10.5')),
      chunk('IDAT', deflateSync(Buffer.alloc(2))),
      chunk('IEND', Buffer.alloc(0)),
    ]),
  )
  const { grant } = await folders.open(chat.profile, project)
  const photo = await book.pick({ ...chat, grant, choice: { kind: 'file', path: 'bench.png' } })
  assert.notEqual(photo.path, path)
  assert.equal((await files.bytesFor(photo)).includes('GPS'), false)
  await writeFile(join(project, 'notes.txt'), 'Plain notes')
  assert.equal(
    (await book.pick({ ...chat, grant, choice: { kind: 'file', path: 'notes.txt' } })).path,
    join(project, 'notes.txt'),
  )
})
test('Git attachments are scoped, inert, split by index and revalidated after recovery, with clean filters disabled', async (t) => {
  const { dir, project, files, book, folders, owner } = await studio(t)
  const git = (...args: string[]) =>
    execFileSync(
      gitCommand()!.bin,
      [
        '-c',
        'core.hooksPath=/dev/null',
        '-c',
        'commit.gpgSign=false',
        '-c',
        'user.name=Fixture',
        '-c',
        'user.email=fixture@example.invalid',
        ...args,
      ],
      { cwd: dir },
    )
  git('init', '-q')
  const file = join(project, 'sample.txt')
  await writeFile(file, 'before\n')
  await writeFile(join(dir, 'outside.txt'), 'sibling\n')
  git('add', '.')
  git('commit', '-qm', 'Fictional sample')
  await writeFile(file, 'for staging\n')
  await writeFile(join(dir, 'outside.txt'), 'private sibling\n')
  git('add', '.')
  await writeFile(file, 'working @file:extra @diff @url:example.test\n')
  await writeFile(join(dir, '.gitattributes'), '*.txt filter=marker\n')
  git('config', 'filter.marker.clean', 'touch mark-was-run && cat')
  const { grant } = await folders.open(chat.profile, project)
  const staged = await book.pick({ ...chat, grant, choice: { kind: 'staged' } })
  const working = await book.pick({ ...chat, grant, choice: { kind: 'diff' } })
  const preview = await book.review({ ...chat, id: staged.id })
  assert.match(preview.text, /\+for staging/)
  assert.doesNotMatch(preview.text, /sibling|working/)
  const output = await files.attach(client, chat.sid, [working, staged], 'sample', chat.profile)
  assert.match(output.context!, /\+working ＠file:extra ＠diff ＠url:example.test/)
  assert.doesNotMatch(output.context!, /sibling/)
  assert.doesNotMatch(output.refs.join(' '), /for staging|extra|working|@diff|@staged/)
  assert.deepEqual(output.refs, ['[Unstaged changes · Project]', '[Staged changes · Project]'])
  const copy = files.draftGrant(staged.id)
  assert.doesNotMatch(JSON.stringify(copy), /for staging/)
  const other = new Files(dir)
  other.references = new ComposerReferences(
    other,
    folders,
    owner,
    () => project,
    async () => ({ items: [] }),
  )
  await other.recover(copy)
  assert.deepEqual((await other.attach(client, chat.sid, [staged], 'sample', chat.profile)).refs, [
    output.refs[1],
  ])
  await assert.rejects(stat(join(dir, 'mark-was-run')), /ENOENT/)
  git('config', '--unset', 'filter.marker.clean')
  git('add', 'Project/sample.txt')
  await assert.rejects(other.attach(client, chat.sid, [staged], 'sample', chat.profile), /reference changed/)
  await assert.rejects(book.pick({ ...chat, grant, choice: { kind: 'diff' } }), /No unstaged/)
  folders.clear(grant)
  await assert.rejects(book.pick({ ...chat, grant, choice: { kind: 'staged' } }), /Choose the folder again/)
})
test('remote Git review refuses other roots, incomplete patches, account changes and late replies', async () => {
  let host = 'A',
    truncated = false,
    delay = false
  const http: GatewayHttp = async (q) => {
    assert.equal(q.profile, chat.profile)
    switch (q.path) {
      case '/api/fs/git-root':
        return { root: '/studio' }
      case '/api/git/review/list':
        return {
          files: [
            { path: 'other/file.md', staged: true },
            { path: 'project/item.md', staged: true, status: 'M' },
          ],
        }
      case '/api/git/status':
        return { files: [{ path: 'project/item.md', staged: true, unstaged: true }], branch: 'main' }
      case '/api/git/review/diff':
        assert.equal(q.query?.file, 'project/item.md')
        if (delay) host = 'B'
        return { diff: q.query?.staged === 'true' ? '+stage' : '+working', truncated }
      default:
        throw Error(q.path)
    }
  }
  const owner = () => host
  const remote = new RemoteFiles(
    http,
    async () => {
      throw Error('Unexpected download')
    },
    new MediaStreams(),
    owner,
  )
  const folders = new RemoteFolders(remote)
  const files = new Files('/unused', true)
  const book = (files.references = new ComposerReferences(
    files,
    folders,
    owner,
    () => '/studio/project',
    async () => ({ items: [] }),
    remote,
  ))
  const { grant } = await folders.open(chat.profile, chat.sid, '/studio/project')
  const pick = () => book.pick({ ...chat, grant, choice: { kind: 'staged' } })
  const file = await pick()
  assert.equal((await book.review({ ...chat, id: file.id })).text, '+stage')
  truncated = true
  await assert.rejects(pick(), /in full/)
  truncated = false
  delay = true
  await assert.rejects(pick())
  await assert.rejects(files.attach(client, chat.sid, [file], 'send', chat.profile), /chat or its folder/)
  assert.equal((await files.recover(files.grant(file.id))).missing, true)
})
