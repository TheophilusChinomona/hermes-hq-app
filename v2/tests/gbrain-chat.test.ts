import assert from 'node:assert/strict'
import test from 'node:test'
import { brainCitation, brainQuestion } from '../src/shared/gbrain'
import { humanPreview, requestText } from '../src/shared/conversationText'
import { toMessages } from '../src/shared/messages'

test('GBrain appends visible guidance to an unsent draft and still reads legacy notes', () => {
  const shown = 'Ask GBrain · When is the demo?'
  assert.equal(brainQuestion(' When is the demo? ', 'Earlier'), 'Earlier\n\n' + shown + '\nPlease link the GBrain sources you used.')
  const raw = shown + '\n\n[Hermes HQ GBrain note, not from the person: Use GBrain read tools to answer this question. Cite pages as [Title](#gbrain/slug?source_id=id) using the returned slug and source ID. Omit the query string if no source ID is available. Say when you cannot find evidence.]'
  assert.equal(requestText(raw), shown)
  assert.equal(humanPreview(raw), shown)
  assert.equal(humanPreview(raw.slice(0, -20)), shown)
  assert.equal(toMessages([{ role: 'user', text: raw }])[0].text, shown)
  assert.equal(requestText('Example\n\n```\n' + raw + '\n```'), 'Example\n\n```\n' + raw + '\n```')
})

test('GBrain citations can open a source by slug without selecting another Bot or endpoint', () => {
  assert.deepEqual(brainCitation('#gbrain/atlas/launch?source_id=studio'), {
    slug: 'atlas/launch',
    sourceId: 'studio',
  })
  assert.equal(brainCitation('#gbrain/calendrier:%C3%A9t%C3%A9')?.slug, 'calendrier:été')
  for (const path of [
    'https://example.com/#gbrain/note',
    '#gbrain/',
    '#gbrain/../notes',
    '#gbrain/a//b',
    '#gbrain/%2e%2e/pages',
    '#gbrain/%25bad',
    '#gbrain/%',
    '#gbrain/notes?profile=other',
    '#gbrain/notes?source_id=studio&profile=other',
    '#gbrain/foo?source_id=',
    '#gbrain/notes?source_id=-x',
    '#gbrain/notes?source_id=x-',
    '#gbrain/' + 'a'.repeat(256),
  ])
    assert.equal(brainCitation(path), undefined, path)
})
