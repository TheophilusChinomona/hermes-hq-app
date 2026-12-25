import { test } from 'node:test'
import assert from 'node:assert/strict'
import { builtInNames, fixLessons, learnWordFixes, soundKey, tidyWords } from '../src/shared/wordTidy'

const fixes = [
  { heard: 'Jewno', meant: 'JUNO' },
  { heard: 'from mountain', meant: 'for Rowan' },
]
const tidy = (text: string) => tidyWords(text, fixes, ['Ivy', 'Home'])

test('fillers go and the sentence still reads', () => {
  assert.equal(
    tidy('Where are the notes? And, uh, sorted by date.'),
    'Where are the notes? And sorted by date.',
  )
  assert.equal(tidy('Uh, yeah, that works.'), 'Yeah, that works.')
  assert.equal(tidy('We need a toy robot. Uh, toy that walks.'), 'We need a toy robot. Toy that walks.')
  assert.equal(tidy('I think, um.'), 'I think.')
  assert.equal(tidy('Draw a picture of, um, a boat.'), 'Draw a picture of a boat.')
  assert.equal(tidy('Um'), '')
  assert.equal(tidy('Ummm, erm, uhm'), '')
  assert.equal(tidy('Hmm, uh-huh, the ER.'), 'Hmm, uh-huh, the ER.')
})

test('names heard as other words are written as names', () => {
  assert.equal(tidy('Create a, uh, clawed code session.'), 'Create a Claude Code session.')
  assert.equal(tidy('Any test flight feedback?'), 'Any TestFlight feedback?')
  assert.equal(
    tidy('Use cloud code and the testflight build on my iphone.'),
    'Use Claude Code and the TestFlight build on my iPhone.',
  )
  assert.equal(tidy('Open the github page and chat gpt.'), 'Open the GitHub page and ChatGPT.')
  assert.equal(
    tidy('Ask Hermes about the home assistant setup.'),
    'Ask Hermes about the Home Assistant setup.',
  )
  assert.equal(tidyWords('ask rose mary', [], ['RoseMary']), 'ask RoseMary')
})

test('everyday words that sound like a name are left alone', () => {
  for (const text of [
    'Go home and tidy the kitchen, some of it.',
    'Code the cloud function.',
    '今天 天气 很好。',
    '',
  ])
    assert.equal(tidy(text), text)
})

test('the person’s fixes are written, never across a sentence’s end', () => {
  assert.equal(
    tidy('Remember that you can use, Jewno, like that.'),
    'Remember that you can use, JUNO, like that.',
  )
  assert.equal(
    tidy('Hearts all over the page, from mountain to color?'),
    'Hearts all over the page, for Rowan to color?',
  )
  assert.equal(tidy('That is Jewno’s boat, not jewno.'), 'That is JUNO’s boat, not JUNO.')
  assert.equal(tidy('From mountain with care'), 'For Rowan with care')
  assert.equal(tidy('Go from. Mountain air is cold.'), 'Go from. Mountain air is cold.')
})

test('sound keys match what a recognizer mishears', () => {
  assert.equal(soundKey('clawed'), soundKey('Claude'))
  assert.equal(soundKey('cloud'), soundKey('Claude'))
  assert.equal(soundKey('knight'), soundKey('night'))
  assert.notEqual(soundKey('her'), soundKey('Hermes'))
  assert.equal(soundKey('123'), '')
  assert.ok(builtInNames.includes('Claude Code'))
})

test('a corrected name is learned and an everyday edit is not', () => {
  assert.deepEqual(fixLessons('you can use, Jewno, like that', 'you can use, JUNO, like that'), [
    { heard: 'Jewno', meant: 'JUNO' },
  ])
  assert.deepEqual(fixLessons('the page, from mountain to color?', 'the page, for Rowan to color?'), [
    { heard: 'from mountain', meant: 'for Rowan' },
  ])
  assert.deepEqual(fixLessons('use juno now', 'use JUNO now'), [{ heard: 'juno', meant: 'JUNO' }])
  for (const [a, b] of [
    ['Can you check it', 'Can we check it'],
    ['Send it to him', 'Send it to her now'],
    ['same words', 'same words'],
    ['Ask Ivy', ''],
    ["That's done. Tomorrow we ship", "That's done, tomorrow we ship"],
  ])
    assert.deepEqual(fixLessons(a, b), [])
  const kept = learnWordFixes(
    [
      { heard: 'Jewno', meant: 'Juneau' },
      { heard: 'a', meant: 'b' },
    ],
    'use jewno now',
    'use JUNO now',
  )
  assert.deepEqual(kept, [
    { heard: 'jewno', meant: 'JUNO' },
    { heard: 'a', meant: 'b' },
  ])
  assert.equal(learnWordFixes(kept, 'same', 'same'), kept)
})
