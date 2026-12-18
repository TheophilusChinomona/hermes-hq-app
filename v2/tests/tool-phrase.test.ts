import assert from 'node:assert/strict'
import test from 'node:test'
import { toolPhrase } from '../src/shared/tool-phrase'

function phrase(name: string, args: unknown) {
  return toolPhrase({ name, args: JSON.stringify(args) })
}

test('the typing row uses a short file name from structured Hermes tool arguments', () => {
  assert.equal(phrase('read_file', { file: 'notes.txt' }), 'reading notes.txt')
  assert.equal(
    phrase('functions.write_file', { path: '/work/Friday agenda.html' }),
    'writing Friday agenda.html',
  )
  assert.equal(phrase('patch', { file_path: 'C:\\Projects\\task-list.ts' }), 'editing task-list.ts')
  assert.equal(phrase('read_file', { path: '~/文档/资料.md' }), 'reading 资料.md')
  for (const path of [
    'https://example.invalid/private.txt',
    '//example.invalid/private',
    'notes?key=sample',
    'fake\ncommand',
    '/project/sk-sample',
    'file\u202e.txt',
    'a'.repeat(100),
    '..',
  ]) {
    assert.equal(phrase('read_file', { path }), 'reading a file')
  }
  assert.equal(toolPhrase({ name: 'read_file', args: 'unstructured preview' }), 'reading a file')
})

test('activity labels keep commands, queries, recipients and unrecognized input out of chat', () => {
  const args = {
    command: 'sample',
    query: 'sample',
    prompt: 'sample',
    url: 'https://sample.invalid',
    file: 'sample',
  }
  for (const [tool, expected] of [
    ['terminal', 'running a command'],
    ['execute_code', 'running code'],
    ['web_search', 'searching the web'],
    ['search_files', 'searching files'],
    ['web_extract', 'reading a page'],
    ['browser_navigate', 'opening a page'],
    ['image_generate', 'making an image'],
    ['message_agent', 'messaging another bot'],
    ['mcp__linear__LINEAR_SEARCH_ISSUES', 'using linear search issues'],
    ['mcp_example_sk-sample', 'using a tool'],
    ['constructor', 'using a tool'],
    ['unknown', 'using a tool'],
  ]) {
    assert.equal(phrase(tool, args), expected)
  }
  assert.equal(toolPhrase({}), 'using a tool')
})

test('the Hermes tool_call wrapper reports the inner action or the number of tools', () => {
  const read = { name: 'read_file', arguments: { path: 'docs/brief.md' } }
  assert.equal(phrase('tool_call', { calls: [read] }), 'reading brief.md')
  const nested = { ...read, arguments: JSON.stringify(read.arguments) }
  assert.equal(phrase('functions.tool_call', { calls: [nested] }), 'reading brief.md')
  assert.equal(phrase('tool_call', { calls: [read, nested] }), 'running 2 tools')
  assert.equal(phrase('tool_call', { calls: [null] }), 'using a tool')
})
