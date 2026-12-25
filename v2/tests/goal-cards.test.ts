import assert from 'node:assert/strict'
import test from 'node:test'
import { goalBar, goalCard, goalSections, shelfGoals, teamWords } from '../src/components/goalCards'
import { taskMove } from '../src/components/TaskOrder'
import { allTags, tagCandidates, tagChoices, toggleTag } from '../src/shared/taskTags'
import { normalizeTaskList, type ListedGoal, type TaskList } from '../src/shared/tasks'
import { taskCalendar } from '../src/shared/taskSchedule'
import type { TaskChange } from '../src/shared/taskActions'
import { taskGroups } from '../src/shared/taskViews'
import { taskChange } from '../electron/taskChanges'

const now = new Date('2026-12-20T18:00:00Z')
const dates = taskCalendar('en-US', 'UTC', now)
const created = '2026-12-01T08:00:00Z'
const goal = (id: string, more: object = {}) => ({
  id,
  rev: 1,
  title: id,
  status: 'active',
  created_at: created,
  ...more,
})
const listOf = (goals: object[], tasks: object[] = [], more: object = {}): TaskList =>
  normalizeTaskList({
    rev: 1,
    goal_bots: true,
    settings: {},
    goals,
    tasks: tasks.map((t, i) => ({ id: 't' + i, rev: 1, title: 'Task ' + i, status: 'open', ...t })),
    ...more,
  })
const card = (more: object, tasks: object[] = [], extra: object = {}) => {
  const list = listOf([goal('g', more)], tasks, extra)
  return goalCard(list.goals![0], list, dates, 'en-US', 0, +now)
}
const measure = { start: 0, now: 340, target: 1000, unit: 'testers' }

test('a goal’s card says how far along it is, its pace and its next task', () => {
  const counting = card({ measure, due: '2027-01-31' }, [{ goal: 'g', title: 'Post the notes' }])
  assert.equal(counting.line, '340 of 1,000 · by Jan 31, 2027')
  assert.equal(counting.short, '340 · by Jan 31')
  assert.deepEqual(counting.pace, { words: 'on pace', tone: 'good' })
  assert.deepEqual(
    [counting.next.task?.title, counting.next.words],
    ['Post the notes', 'Next: Post the notes'],
  )
  assert.equal(
    card({ measure: { ...measure, start: 200, now: 185, target: 170, unit: 'lbs' } }).line,
    '185, down to 170',
  )
  assert.equal(card({ measure: { ...measure, unit: '$' } }).line, '$340 of $1,000')

  const steps = card(
    {
      milestones: [
        { id: 'a', title: 'A', done: true },
        { id: 'b', title: 'B', done: false },
        { id: 'c', title: 'C', done: false },
        { id: 'd', title: 'D', done: false },
      ],
      due: '2026-12-22',
    },
    [
      { goal: 'g', title: 'Loose' },
      { goal: 'g', milestone: 'b', title: 'In B' },
    ],
  )
  assert.equal(steps.line, '1 of 4 milestones · by Dec 22')
  assert.deepEqual(steps.pace, { words: '2 weeks behind', tone: 'behind' })
  assert.equal(steps.next.task?.title, 'In B')
  assert.deepEqual(card({ due: '2026-12-18' }).pace, { words: '2 days late', tone: 'late' })

  assert.equal(card({}, [{ goal: 'g', status: 'done' }]).line, '1 of 1 task')
  assert.equal(card({}, [{ goal: 'g', status: 'done' }]).next.words, 'Nothing next')
  assert.deepEqual(
    [card({}).line, card({}).short, card({}).next.words, card({}).fraction],
    ['No plan yet', '', 'No plan yet', undefined],
  )
  assert.equal(
    card({ status: 'paused', status_at: '2026-11-30T12:00:00Z', due: '2026-12-18' }).line,
    'Paused Nov 30',
  )
  assert.equal(card({ status: 'let_go', status_at: '2025-11-30T12:00:00Z' }).line, 'Let go Nov 30, 2025')
  assert.equal(card({ status: 'paused' }, [{ goal: 'g' }]).next.task, undefined)
})

test('a plan or an answer that waits is said, and never hides a task', () => {
  const offers = [{ id: 'o', kind: 'plan', state: 'new', goal: 'g', bot: 'ivy' }]
  const waiting = card({ lead: 'ivy', helpers: ['wren'] }, [], { offers })
  assert.deepEqual([waiting.next.words, waiting.next.plan, waiting.waits], ['Plan to look at', true, true])
  const name = (id: string) => ({ ivy: 'Ivy', wren: 'Wren' })[id] ?? id
  assert.equal(teamWords(waiting, name, 'en-US'), 'Led by Ivy, with Wren. Waiting for your answer.')
  assert.equal(teamWords(card({ helpers: ['wren'] }), name, 'en-US'), 'Helped by Wren. ')
  assert.equal(card({}, [{ goal: 'g', title: 'Now' }], { offers }).next.words, 'Next: Now')
  assert.equal(card({ offer: { kind: 'done', what: 'goal', by: 'ivy' } }).waits, true)
  const older = card({ lead: 'ivy' }, [], { offers, goal_bots: false })
  assert.deepEqual([older.team, older.waits, older.next.words], [[], false, 'No plan yet'])
})

test('the line under a goal’s name says an even pace and how long is left', () => {
  const bar = (more: object, tasks: object[] = []) => {
    const list = listOf([goal('g', more)], tasks)
    return goalBar(list.goals![0], list, dates, +now)
  }
  assert.equal(
    bar({ measure: { ...measure, now: 100 }, due: '2026-12-31' }),
    '10% · an even pace would be 63% today · 11 days left',
  )
  assert.equal(bar({ measure, due: '2027-01-31' }), '34% · on pace · 42 days left')
  assert.equal(bar({ due: '2026-12-20' }), 'No plan yet · Due today')
  assert.equal(bar({ due: '2026-12-19' }), 'No plan yet · 1 day late')
  assert.equal(bar({ due: '2027-06-30' }), 'No plan yet · 27 weeks left')
  assert.equal(bar({ due: '2026-12-21', status: 'achieved' }), 'No plan yet')
})

test('goals stand in your order, and the shelf holds the active ones', () => {
  const list = listOf([
    goal('c', { position: 9 }),
    goal('a', { position: 1 }),
    goal('old'),
    goal('p2', { status: 'paused', position: 4 }),
    goal('p1', { status: 'paused', position: 3 }),
    goal('x', { status: 'achieved', status_at: '2026-12-02T00:00:00Z' }),
    goal('y', { status: 'achieved', status_at: '2026-12-08T00:00:00Z' }),
  ])
  assert.deepEqual(
    goalSections(list.goals!).map((s) => [s.title, s.goals.map((g) => g.id)]),
    [
      ['Active', ['a', 'c', 'old']],
      ['Someday', ['p1', 'p2']],
      ['Achieved', ['y', 'x']],
    ],
  )
  const shelf = (more: object = {}) =>
    shelfGoals(list, { today: true, searching: false, bot: '', ...more }).map((g) => g.id)
  assert.deepEqual(shelf(), ['a', 'c', 'old'])
  assert.deepEqual(shelf({ bot: '@me' }).length, 3)
  for (const more of [{ today: false }, { searching: true }, { bot: 'ivy' }])
    assert.deepEqual(shelf(more), [])
  assert.deepEqual(
    shelfGoals(listOf([goal('a')], [], { settings: { goals: false } }), {
      today: true,
      searching: false,
      bot: '',
    }),
    [],
  )

  // Only the goal that moved is written, halfway between its new neighbours.
  const active = goalSections(list.goals!)[0].goals as ListedGoal[]
  assert.deepEqual(taskMove(active, 1, 0), [{ id: 'c', rev: 1, fields: { position: 0.5 } }])
  const change = { kind: 'goalAnswer', task: { id: 'c', rev: 1 }, fields: { position: 4.5 } } as TaskChange
  assert.deepEqual(
    taskChange(change, () => true),
    change,
  )
  for (const position of [NaN, Infinity, '4'])
    assert.throws(() => taskChange({ ...change, fields: { position } } as TaskChange, () => true))
})

test('tags in use can be switched on and off without near duplicates', () => {
  const known = allTags([
    { tags: ['Studio', 'home'] },
    { tags: ['home', ' '] },
    { tags: ['studio', 'errand'] },
    { tags: ['HOME'] },
  ])
  assert.deepEqual(known, ['home', 'Studio', 'errand'])
  assert.deepEqual(tagCandidates('#Home, home, ## garden ,,' + 'x'.repeat(40)), [
    'Home',
    'garden',
    'x'.repeat(30),
  ])
  assert.equal(toggleTag('', 'home', known), 'home')
  assert.equal(toggleTag('Home, errand', 'home', known), 'errand')
  // A half-typed word narrows the list, and the tag it found takes its place.
  assert.deepEqual(tagChoices('home, stu', known).shown, ['Studio'])
  assert.equal(toggleTag('home, stu', 'Studio', known), 'home, Studio')
  assert.deepEqual(tagChoices('home, garden, ', known).shown, ['garden', 'home', 'Studio', 'errand'])
  const full = Array.from({ length: 10 }, (_, i) => 'tag' + i).join(', ')
  assert.equal(toggleTag(full + ', ', 'home', known), full + ', ')
  assert.equal(tagChoices(full, known).slots, 0)
})

test('words typed in the Logbook find finished tasks alone', () => {
  const list = listOf(
    [],
    [
      { title: 'Paper order' },
      { title: 'Paper proof', status: 'done', done_at: '2026-12-20T09:00:00Z' },
      { title: 'Ink', status: 'done', done_at: '2026-12-19T09:00:00Z' },
    ],
  )
  const titles = (view: 'logbook' | 'today', q: string) =>
    taskGroups(list, view, q, dates, (id) => id).map((g) => [g.label, g.rows.map((t) => t.title)])
  assert.deepEqual(titles('logbook', 'paper'), [['Today', ['Paper proof']]])
  assert.deepEqual(
    titles('today', 'paper').map(([label]) => label),
    ['Matching tasks', 'Completed'],
  )
})
