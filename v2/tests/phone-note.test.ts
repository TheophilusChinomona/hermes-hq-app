import assert from 'node:assert/strict'
import test from 'node:test'
import {
  cutPhoneNote,
  mentionsCalling,
  phoneNote,
  phoneNoteFor,
  withoutPhoneNote,
} from '../src/shared/phoneNote'
import { toMessages } from '../src/shared/messages'
import { cleanPreviewText } from '../src/hq/bot-preview'

test('only a message that mentions calling carries the note, and only when Phone calls is ready', () => {
  for (const words of ['Call Example Bistro', 'could you PHONE them?', 'leave a voicemail', 'Dial it.'])
    assert.equal(phoneNoteFor(words, true), phoneNote())
  for (const words of ['Recall the plan', 'Buy headphones', 'Who called?', 'spring cleaning', ''])
    assert.equal(mentionsCalling(words), false)
  assert.equal(phoneNoteFor('Call Example Bistro', false), undefined)
  assert.equal(phoneNoteFor('Call Example Bistro\n\n' + phoneNote(), true), undefined)
})
test('a note a phone stored is taken out of the bubble and the chat list, in any app’s link scheme', () => {
  for (const scheme of ['hermes', 'hermeshq-native']) {
    const stored = 'Call Example Bistro for 7 PM.\n\n' + phoneNote(scheme)
    assert.equal(withoutPhoneNote(stored), 'Call Example Bistro for 7 PM.')
    const [row] = toMessages([{ role: 'user', content: stored, timestamp: 1, row_id: 4 } as never])
    assert.equal(row.text, 'Call Example Bistro for 7 PM.')
    assert.equal(cleanPreviewText(stored.slice(0, 110)), 'Call Example Bistro for 7 PM.')
  }
  const old =
    "(Hermes HQ: this person can place AI phone calls from the app. To propose one, put a markdown link on its own line in your reply: [Call +12125550142](hermeshq-native://phone-call?to=%2B12125550142&goal=<URL-encoded goal in plain words>). Use the full number with + and country code. Optional &voicemail=leave to leave a message if voicemail answers. They approve it with a tap and the call's result comes back as their next message. Never say a call was made before that result arrives. If you don't have the number, ask for it or look it up first.)"
  assert.equal(withoutPhoneNote('Ring wren\n\n' + old), 'Ring wren')
})
test('words that only look like the note stay', () => {
  for (const text of ['See (hermes://phone-call?to=%2B12125550142)', phoneNote(), 'Call me (please)'])
    assert.equal(withoutPhoneNote(text), undefined)
  assert.equal(cutPhoneNote('Call me (please)'), 'Call me (please)')
})
