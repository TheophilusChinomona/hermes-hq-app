import test from 'node:test'
import assert from 'node:assert/strict'
import { addedTask, askedForHelp, isAddedTask, offersHelp } from '../src/shared/addedTask'
import { cardsFor } from '../src/shared/chatCards'
import { requestText } from '../src/shared/conversationText'
import { helpMessage } from '../src/shared/tasks'
import type { Message } from '../src/shared/types'

const tool = (name: string, result: unknown, id = 'made'): Message => ({
  id,
  role: 'tool',
  name,
  text: name,
  time: 1,
  args: '{}',
  result: JSON.stringify(result),
})
const task = { id: 't1', title: 'Order paper samples', rev: 3, who: 'me', status: 'open' }

test('Only the card for a newly added task offers Undo and help', () => {
  const [card] = cardsFor(tool('tasks_add', { task }))
  assert.ok(isAddedTask(card))
  assert.ok(!isAddedTask(cardsFor(tool('tasks_update', { task }))[0]))
  assert.deepEqual(addedTask(card, []), { id: 't1', title: task.title, rev: 3, who: 'me', steps: 0 })
  assert.ok(offersHelp(card, [], 1))
  assert.ok(!offersHelp(card, [], 2), 'several tasks at once are not one question')
  assert.ok(!offersHelp(cardsFor(tool('tasks_add', { task: { ...task, who: 'bot' } }))[0], [], 1))
  assert.ok(
    !offersHelp(
      cardsFor(tool('tasks_add', { task: { ...task, steps: [{ title: 'Ask otto', who: 'bot' }] } }))[0],
      [],
      1,
    ),
  )
})

test('The Bot’s later change moves the revision Undo checks and ends the help offer', () => {
  const [card] = cardsFor(tool('tasks_add', { task }))
  const later = [
    tool('tasks_update', { task: { ...task, id: 'other', rev: 9 } }, 'a'),
    tool(
      'tasks_update',
      { task: { ...task, rev: 4, who: 'together', steps: [{ title: 'Compare', who: 'bot' }] } },
      'b',
    ),
  ]
  assert.equal(addedTask(card, later).rev, 4)
  assert.ok(!offersHelp(card, later, 1))
})

test('The help request matches the iPhone’s words and is found again after a refresh', () => {
  const [card] = cardsFor(tool('tasks_add', { task }))
  const text = helpMessage(task.title, task.id)
  assert.equal(
    text,
    'Help me with this: ask me which parts you should take, then start them.\n\nAbout my task “Order paper samples”\n(Task id t1)',
  )
  assert.equal(requestText(text), 'Help me with “Order paper samples”')
  const row: Message = { id: 'u', role: 'user', time: 2, text: requestText(text) }
  assert.ok(askedForHelp(card, [row]))
  assert.ok(!askedForHelp(card, [{ ...row, delivery: 'failed' }]))
  assert.ok(!askedForHelp(card, [{ ...row, text: 'Help me with “Something else”' }]))
})
