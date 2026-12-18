import test from 'node:test'
import assert from 'node:assert/strict'
import { allowedSetting } from '../src/shared/sync'
import { nestedPath, folderHint, folderKey, rememberFolder } from '../src/shared/folderPreferences'
test('folder hints can never be links, relative paths or native picker grants', () => {
  for (const bad of [
    null,
    '',
    42,
    {},
    '../invalid',
    '//server/path',
    '/Users/../Private',
    'https://example.org',
    'file:///Studio',
    '/Studio\0/Other',
    '/.git\n/target',
  ])
    assert.equal(folderHint(bad), '')
  const files = folderKey('files', 'artist'),
    project = folderKey('project', 'artist')
  assert.equal(files, 'pages.filesRoot.{account}.artist')
  assert.equal(project, 'hqn.defaultProjectFolder.{account}.artist')
  assert.ok(allowedSetting(files) && allowedSetting(project))
  assert.equal(nestedPath('/', 'Press/Photos'), '/Press/Photos')
  assert.equal(nestedPath('C:\\Studio', 'Press/Proofs'), 'C:\\Studio\\Press\\Proofs')
  const saved = rememberFolder({ [project]: '/Work' }, files, '/Print')
  assert.deepEqual(saved, { [project]: '/Work', [files]: '/Print' })
  assert.deepEqual(rememberFolder(saved, files, ''), { [project]: '/Work' })
})
