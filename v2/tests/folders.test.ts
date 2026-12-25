import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Folders } from '../electron/folders'
import { gitCommand } from '../electron/gitCommand'

test('folder access excludes linked, sibling and replaced locations and expires with the profile', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'hq-folder-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const sub = join(dir, 'inside')
  await mkdir(sub)
  await writeFile(join(dir, 'private.txt'), 'Hidden')
  await writeFile(join(sub, '.hidden'), 'Hidden')
  await symlink(dir, join(sub, 'link'))
  let home = 'one'
  const files = new Folders(() => home)
  const q = { ...(await files.open('jasper', sub)), path: '', hidden: false }
  assert.deepEqual(await files.list(q), [{ kind: 'link', name: 'link' }])
  assert.equal((await files.list({ ...q, hidden: true })).length, 2)
  for (const path of ['link/private.txt', '../private.txt', '/private.txt', '.git/HEAD', './.hidden']) {
    await assert.rejects(files.file({ ...q, path }))
  }
  await assert.rejects(files.list({ ...q, profile: 'other' }))
  home = 'two'
  await assert.rejects(files.list(q))
  home = 'one'
  const replacement = await files.open('jasper', dir)
  await assert.rejects(files.list(q))
  files.clear(q.grant)
  assert.equal((await files.list({ ...q, ...replacement })).length, 2)
  files.clear()
  await assert.rejects(files.list({ ...q, ...replacement }))
})
test('Git review scopes nested folders and separates staged, working and untracked changes', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'hq-repo-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const git = (...args: string[]) =>
    execFileSync(
      gitCommand()!.bin,
      [
        '-c',
        'core.hooksPath=/dev/null',
        '-c',
        'commit.gpgSign=false',
        '-c',
        'user.email=hq@example.invalid',
        '-c',
        'user.name=Fixture',
        ...args,
      ],
      { cwd: dir },
    )
  git('init', '-q')
  const sub = join(dir, 'project')
  await mkdir(sub)
  const file = join(sub, '[test].md')
  await writeFile(file, 'original\n')
  git('add', '.')
  git('commit', '-qm', 'sample')
  await writeFile(file, 'staged\n')
  git('add', '.')
  await writeFile(file, 'working\n')
  await writeFile(join(dir, 'outside'), 'outside')
  await writeFile(join(sub, 'new.txt'), 'new')
  const folders = new Folders(() => '/home')
  const q = { ...(await folders.open('jasper', sub)), path: '' }
  assert.deepEqual(await folders.changes(q), [
    { name: '[test].md', code: 'MM' },
    { name: 'new.txt', code: '??' },
  ])
  const diff = await folders.diff({ ...q, name: '[test].md' })
  assert.match(diff.working, /\+working/)
  assert.match(diff.staged, /\+staged/)
  await assert.rejects(folders.diff({ ...q, name: '../outside' }))
})

import { parseTable } from '../src/shared/delimited'
test('table preview respects quoted fields, line breaks and malformed data', () => {
  assert.deepEqual(parseTable('\uFEFFitem,notes\r\n"1,2","line\r\n2"\r\n3,"a ""test"""\r\n', ','), {
    header: ['item', 'notes'],
    rows: [
      ['1,2', 'line\r\n2'],
      ['3', 'a "test"'],
    ],
  })
  assert.deepEqual(parseTable('item\tvalue\n4\t0', '\t')?.rows, [['4', '0']])
  assert.equal(parseTable('x,y\nopen,"unclosed', ','), undefined)
  assert.equal(parseTable('x,y\nx', ','), undefined)
})
