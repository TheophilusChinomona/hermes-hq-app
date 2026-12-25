import test from 'node:test'
import assert from 'node:assert/strict'
import { addWordFix, editWordFix } from '../src/shared/talk'
import {
  deletePrompt,
  inOrder,
  movePrompt,
  promptTitle,
  restorePrompt,
  storePrompt,
} from '../src/shared/promptLibrary'
import { SpringHold } from '../src/shared/springHold'
import { priceLine } from '../src/shared/modelPreferences'
import { canTurnOnAuto, turnOnAuto, undoAuto } from '../src/autoTip'

const prompts = ['a', 'b', 'c', 'd'].map((id) => ({
  id,
  title: id.toUpperCase(),
  text: 'text ' + id,
  ...(id === 'c' ? { favorite: true } : {}),
}))
const ids = (list: { id: string }[]) => list.map((s) => s.id).join('')

test('prompts move inside their part of the list and keep every other place', () => {
  assert.equal(ids(inOrder(prompts)), 'cabd')
  assert.equal(ids(movePrompt(prompts, 'a', 'd')), 'bdca')
  assert.equal(ids(movePrompt(prompts, 'd', 'a')), 'dacb')
  assert.equal(movePrompt(prompts, 'a', 'c'), prompts)
  assert.equal(movePrompt(prompts, 'a', 'gone'), prompts)
})
test('a deleted prompt returns to its place, and one saved again since is left alone', () => {
  const { list, gone } = deletePrompt(prompts, 'b')
  assert.equal(ids(list), 'acd')
  assert.equal(ids(restorePrompt(list, gone!)), 'abcd')
  assert.equal(restorePrompt(prompts, gone!), prompts)
  assert.equal(ids(restorePrompt([], gone!)), 'b')
  assert.equal(deletePrompt(prompts, 'x').gone, undefined)
})
test('a new prompt goes on top and an edited one stays where it is', () => {
  assert.equal(ids(storePrompt(prompts, { id: 'e', title: '', text: 'New' })), 'eabcd')
  const edited = storePrompt(prompts, { ...prompts[1], text: 'Changed' })
  assert.equal(ids(edited), 'abcd')
  assert.equal(edited[1].text, 'Changed')
  assert.equal(promptTitle({ title: ' ', text: '\n  First line\nSecond' }), 'First line')
  assert.equal(promptTitle({ title: '', text: ' ' }), 'Untitled Prompt')
})
test('a correction changes in place and never leaves two for the same words', () => {
  const fixes = [
    { heard: 'har miss', meant: 'Hermes' },
    { heard: 'auto', meant: 'Otto' },
  ]
  assert.deepEqual(editWordFix(fixes, 1, { heard: 'otto ', meant: ' Otto' }), [
    fixes[0],
    { heard: 'otto', meant: 'Otto' },
  ])
  assert.deepEqual(editWordFix(fixes, 1, { heard: 'Har Miss', meant: 'Hermès' }), [
    { heard: 'Har Miss', meant: 'Hermès' },
  ])
  for (const bad of [
    { heard: '', meant: 'x' },
    { heard: 'x', meant: 'x' },
    { heard: 'x', meant: 'y'.repeat(101) },
  ])
    assert.equal(editWordFix(fixes, 0, bad), fixes)
  assert.equal(editWordFix(fixes, 5, { heard: 'x', meant: 'y' }), fixes)
  assert.deepEqual(addWordFix(fixes, { heard: 'AUTO', meant: 'Otto' })[0], { heard: 'AUTO', meant: 'Otto' })
})
test('a held file drag opens a row once, after the pause, until it leaves', () => {
  const hold = new SpringHold()
  assert.equal(hold.over('otto', 0), true)
  assert.equal(hold.over('otto', 400), false)
  assert.equal(hold.due(500), undefined)
  assert.equal(hold.due(700), 'otto')
  hold.didOpen('otto')
  assert.equal(hold.due(5000), undefined)
  hold.over('ivy', 5000)
  assert.equal(hold.due(5100), undefined)
  hold.over('otto', 5200)
  assert.equal(hold.due(5900), 'otto')
  hold.reset()
  assert.equal(hold.due(9000), undefined)
})
test('Copy Price names the model and is left out when there is no price', () => {
  const provider = {
    slug: 'x',
    pricing: { a: { input: '2', output: '$8' }, b: { free: true }, c: {} },
  } as never
  assert.equal(priceLine(provider, 'a', 'Review'), 'Review: $2 in · $8 out per 1M tokens')
  assert.equal(priceLine(provider, 'b', 'Small'), 'Small: Free')
  assert.equal(priceLine(provider, 'c', 'Other'), undefined)
  assert.equal(priceLine(undefined, 'a', 'Review'), undefined)
})
test('Auto is suggested only over the original Steer default, and Undo leaves a later choice alone', () => {
  assert.equal(canTurnOnAuto({ appearance: {} }, 'steer'), true)
  assert.equal(canTurnOnAuto({ appearance: {} }, 'auto'), false)
  assert.equal(canTurnOnAuto({ appearance: { 'hqn.sendWhileBusy': 'steer' } }, 'steer'), false)
  assert.equal(canTurnOnAuto({ appearance: {}, hideChatTips: true }, 'steer'), false)
  const saved: unknown[] = []
  const save = (v: unknown) => saved.push(v)
  turnOnAuto({ appearance: { other: 1 } }, 'steer', save)
  undoAuto({ appearance: { other: 1, 'hqn.sendWhileBusy': 'auto' } }, save)
  undoAuto({ appearance: { 'hqn.sendWhileBusy': 'queue' } }, save)
  turnOnAuto({ appearance: { 'hqn.sendWhileBusy': 'queue' } }, 'queue', save)
  assert.deepEqual(saved, [{ other: 1, 'hqn.sendWhileBusy': 'auto' }, { other: 1 }])
})
