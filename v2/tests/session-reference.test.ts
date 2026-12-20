import assert from 'node:assert/strict'
import test from 'node:test'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { remarkSessionReferences, sessionReference } from '../src/shared/sessionReference'

test('Hermes references accept exact scoped and unscoped IDs', () => {
  assert.deepEqual(sessionReference('#session/ivy-lab%2Fchat_1'), {
    profile: 'ivy-lab',
    sid: 'chat_1',
    href: '#session/ivy-lab/chat_1',
  })
  assert.deepEqual(sessionReference('@session:chat_1'), {
    profile: undefined,
    sid: 'chat_1',
    href: '#session/chat_1',
  })
  for (const value of [
    '',
    '/x',
    'ivy/',
    'ivy/b/c',
    'ivy/..',
    'ivy/test?foo',
    'ivy/%ZZ',
    'ivy/%2f',
    'draft-new',
    'a'.repeat(161),
  ]) {
    assert.equal(sessionReference('#session/' + value), undefined)
  }
})

test('only standalone tokens in Markdown prose become links', () => {
  const source = [
    'See (@session:ivy-lab/chat_1). Next @session:other!',
    'me@session:ivy/mail https://example.com/@session:ivy/web @session:ivy/a/b @session:ivy/test?wrong',
    '@session:ivy/ @session:' + 'a'.repeat(161),
    '`@session:ivy/example` [@session:ivy/label](https://example.com)',
    '```text\n@session:ivy/code\n```',
  ].join('\n\n')
  const tree = fromMarkdown(source)
  remarkSessionReferences()(tree)
  const links = tree.children.flatMap((p) =>
    p.type === 'paragraph' ? p.children.flatMap((n) => (n.type === 'link' ? [n.url] : [])) : [],
  )
  assert.deepEqual(links, ['#session/ivy-lab/chat_1', '#session/other', 'https://example.com'])
})
