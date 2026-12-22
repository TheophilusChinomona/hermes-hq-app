import test from 'node:test'
import assert from 'node:assert/strict'
import { botPreview, cleanPreviewText, stripMarkdown } from '../src/hq/bot-preview'
import { lastShownMessage, replyForPerson } from '../src/shared/chatPreview'
import { toMessages } from '../src/shared/messages'
import { toBot } from '../src/shared/identity'

test('directory previews use the same decision words as the chat and keep silent replies quiet', () => {
  const text =
    '[Hermes HQ draft d-1234abcd: send]\nSend this to #example (Slack) exactly as written:\n\nSample message.'
  assert.equal(cleanPreviewText(text), 'Send it')
  assert.equal(cleanPreviewText(text.slice(0, 80)), 'Send it')
  assert.equal(cleanPreviewText('[Hermes HQ draft d-1234'), '')
  assert.equal(cleanPreviewText('[SILENT]'), '')
  assert.equal(cleanPreviewText('**NO_REPLY**'), '')
  assert.equal(botPreview({ text: '[SILENT]', role: 'Calendar helper' }).text, 'Calendar helper')
  assert.equal(cleanPreviewText('Ready.\n[Hermes HQ app note, not from the person: Hidden]'), 'Ready.')
  assert.equal(cleanPreviewText('Read MEDIA:/tmp/details.txt now.'), 'Read details.txt now.')
  assert.equal(cleanPreviewText('Here.\n::preview{file="/tmp/example.html"}'), 'Here.')
  assert.equal(cleanPreviewText('Done. [Report](#media:%2Ftmp%2Fsecret'), 'Done. Report')
})

test('a newer follow-up, commentary, delivery or folded exchange cannot displace the public reply', () => {
  const bot = toBot({
    name: 'ivy',
    path: '',
    canonical_session: { id: 'main', resolved_id: 'main', preview: 'Reply intended for Ivy' },
  })
  assert.equal(bot.preview, '')
  const conversation = toMessages([
    { role: 'user', text: 'First request' },
    { role: 'assistant', text: 'Earlier answer' },
    { role: 'user', text: 'Follow-up' },
    { role: 'assistant', text: 'Working on it', display_kind: 'commentary' },
    { role: 'user', display_kind: 'internal_notification', text: "Message from agent 'ivy': Internal request" },
  ])
  assert.equal(lastShownMessage(conversation)?.text, 'Earlier answer')
  assert.equal(lastShownMessage(conversation, true)?.text, 'Follow-up')
  const next = [...conversation, ...toMessages([{ role: 'assistant', text: 'Reply intended for Ivy' }])]
  assert.equal(lastShownMessage(next)?.text, 'Earlier answer')
  assert.equal(replyForPerson(next,'live','Reply intended for Ivy'),false)
  assert.equal(replyForPerson(next,'live','Other reply'),true)
  assert.equal(replyForPerson(next,'row:123','Reply intended for Ivy'),true)
  assert.equal(replyForPerson(conversation,'live','Earlier answer'),true)
  const resumed = [
    ...next,
    ...toMessages([
      { role: 'user', text: 'Any progress?' },
      { role: 'assistant', text: 'Final answer' },
    ]),
  ]
  assert.equal(lastShownMessage(resumed)?.text, 'Final answer')
})

test('inline code keeps its characters while formatting around it is removed', () => {
  for (const [raw, shown] of [
    ['Edit `__init__.py` next.', 'Edit __init__.py next.'],
    ['Pass `**kwargs` and ``a ` b``', 'Pass **kwargs and a ` b'],
    ['`~~old~~` then `_id_`', '~~old~~ then _id_'],
    ['**Use `a|b` now**, ~~not~~ _that_', 'Use a|b now, not that'],
    ['- [`__main__`](https://example.test)', '__main__'],
    ['Cut **short `he', 'Cut short he'],
    ['One\n```\n__hidden__\n```\n`__two__`', 'One __two__'],
  ])
    assert.equal(cleanPreviewText(raw), shown)
})

test('a code span that wraps onto a second line keeps the words around it apart', () => {
  assert.equal(stripMarkdown('Check the `config\nfile` **before** you `restart`.'), 'Check the config file before you restart.')
  assert.equal(stripMarkdown('Run `npm run\nbuild` and then `npm test`.'), 'Run npm run build and then npm test.')
  assert.equal(stripMarkdown('> Run `npm\n> run build` now'), 'Run npm run build now')
  // A stray mark stays inside its own paragraph, list item, heading or table row.
  for (const next of ['\n', '- ', '2. ', '## ', '| '])
    assert.match(stripMarkdown('One ` mark.\n' + next + 'Then **bold** and `code`.'), /^One mark\.( 2\.| ·)? Then bold and code\.$/, next)
  assert.equal(stripMarkdown('It`s in `config` and **done**'), 'Its in config and done')
})
