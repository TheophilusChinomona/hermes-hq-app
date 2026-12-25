import assert from 'node:assert/strict'
import test from 'node:test'
import type { CanonicalSnapshot } from '../vendor/hermes/gateway-contract.generated'
import type { GatewayClient } from '../vendor/hermes/node/gateway-client'
import { goalChats } from '../electron/goalChat'
import { GatewayHttpError, type HttpRequest } from '../electron/gatewayHttp'
import { createOwnedChat } from '../electron/ownedChat'
import { goalLinkStore } from '../electron/taskIdeas'
import { requestText } from '../src/shared/conversationText'
import {
  doneOf,
  goalGroups,
  goalMessage,
  goalSessionTitle,
  goalShown,
  mayAskPlan,
  measureWords,
  needsPlan,
  planNotAsked,
  planRequest,
} from '../src/shared/goalChat'
import { normalizeTaskList } from '../src/shared/tasks'

const raw = {
  id: 'goal-123456',
  rev: 4,
  title: 'Draw every day',
  why: ' To relax. ',
  due: '2027-01-31',
  status: 'active',
  lead: 'ivy',
  created_at: '2026-05-01T00:00:00Z',
  measure: { start: 0, now: 340, target: 1000, unit: 'sketches' },
  milestones: [
    { id: 'm1', title: 'Buy paper' },
    { id: 'm2', title: 'First ten' },
  ],
  stands: { text: 'Going well', next: 'Buy ink' },
}
const listOf = (goal: object = raw, more: object = {}) =>
  normalizeTaskList({ rev: 9, goal_bots: true, settings: {}, tasks: [], goals: [goal], ...more })
const goal = listOf().goals![0]
const when = new Date('2026-05-20T12:00:00Z')

test('the first words of a goal chat carry the goal as the iPhone writes it, and the bubble shows only yours', () => {
  assert.equal(goalSessionTitle(goal), 'Goal: Draw every day · goal-1')
  assert.equal(goalSessionTitle({ id: 'x', title: 'a'.repeat(80) }), 'Goal: ' + 'a'.repeat(69) + '… · x')
  const sent = goalMessage(' Where do we start? ', goal, when)
  assert.equal(
    sent,
    [
      'Where do we start?',
      '',
      'Goal: “Draw every day”',
      'Why: To relax.',
      'By Sun, Jan 31, 2027',
      'Number: 340 of 1,000 sketches',
      'Milestones: Buy paper; First ten',
      '(Goal id goal-123456)',
    ].join('\n'),
  )
  assert.equal(requestText(sent), 'Where do we start?')
  assert.equal(measureWords({ start: 200, now: 185, target: 170, unit: 'lbs' }), '185, down to 170 lbs')
  assert.equal(measureWords({ start: 0, now: 1200.5, target: 2000, unit: '$' }), '$1,200.5 of $2,000')
  const plan = planRequest(goal, when)
  assert(
    plan.startsWith(
      'I just made this goal and want you to lead it. In my words: “Draw every day”.\nGoal: “Draw every day”\n',
    ),
  )
  assert(plan.endsWith('Nothing is added until I tap.'))
  assert.equal(goalMessage(plan, goal), plan)
  assert.equal(requestText(plan), 'Draw every day')
  for (const text of ['Nothing here', 'About (Goal id x) in the middle', '(Goal id x)'])
    assert.equal(goalShown(text), text)
})

test('a plan is offered only while there is none, and asked for once a minute', () => {
  const bare = { ...goal, milestones: [] }
  const offer = { id: 'o', kind: 'plan', state: 'new', goal: goal.id } as never
  assert(needsPlan(bare, []))
  assert(!needsPlan(goal, []))
  assert(!needsPlan({ ...bare, status: 'paused' }, []))
  assert(!needsPlan(bare, [], [offer]))
  const [task] = listOf(raw, { tasks: [{ id: 't', rev: 1, title: 'T', goal: goal.id }] }).tasks
  assert(!needsPlan(bare, [task]))
  assert(needsPlan(bare, [{ ...task, status: 'done' }]))
  assert(mayAskPlan('g', 1000))
  assert(!mayAskPlan('g', 60_999))
  assert(mayAskPlan('g', 61_000))
  planNotAsked('g')
  assert(mayAskPlan('g', 61_001))
})

test('tasks sit under their milestone, in order, and a lost milestone falls back to none', () => {
  const { tasks } = listOf(raw, {
    tasks: [
      { id: 'b', milestone: 'm1', position: 2, status: 'done' },
      { id: 'a', milestone: 'm1', position: 1 },
      { id: 'c', milestone: 'gone', position: 1 },
      { id: 'd', position: 3 },
      { id: 'e', goal: 'other' },
    ].map((t) => ({ goal: goal.id, rev: 1, title: t.id, ...t })),
  })
  const groups = goalGroups(goal, tasks)
  assert.deepEqual(
    groups.milestones.map((g) => [g.milestone.id, g.tasks.map((t) => t.id), doneOf(g.tasks)]),
    [
      ['m1', ['a', 'b'], '1 of 2'],
      ['m2', [], ''],
    ],
  )
  assert.deepEqual(
    groups.loose.map((t) => t.id),
    ['c', 'd'],
  )
})

const empty = {
  session_id: 'fresh',
  stored_session_id: 'fresh',
  message_count: 0,
  messages: [],
  running: false,
  info: { profile_name: 'ivy', title: 'Goal: Draw every day · goal-1' },
} as unknown as CanonicalSnapshot
const request = { profile: 'default', id: raw.id, rev: 4, bot: 'ivy' }

test('a goal chat is made once for its lead and refuses a changed goal, Bot or gateway', async () => {
  let owner: string | undefined = 'one',
    created = 0
  const linked: unknown[] = []
  const service = {
    owner: () => owner,
    list: async () => listOf(),
    create: async (_: string, params: { title: string; hidden: true }) => {
      created++
      assert.equal(params.title, 'Goal: Draw every day · goal-1')
      assert.equal(params.hidden, true)
      return empty
    },
    link: async (link: { id: string; rev: number; bot: string; session_id: string }) => {
      linked.push(link)
      return { ...raw, rev: 5, chat: { profile: link.bot, session_id: link.session_id } }
    },
  }
  const saved = await goalChats(service)(request)
  assert.deepEqual(
    [saved.rev, saved.chat, saved.stands, saved.next],
    [5, { profile: 'ivy', session_id: 'fresh' }, 'Going well', 'Buy ink'],
  )
  assert.deepEqual(linked, [{ id: raw.id, rev: 4, bot: 'ivy', session_id: 'fresh' }])
  const kept = {
    ...service,
    list: async () => listOf({ ...raw, chat: { profile: 'ivy', session_id: 'kept' } }),
  }
  assert.equal((await goalChats(kept)(request)).chat?.session_id, 'kept')
  assert.equal(created, 1)
  // A former lead's chat stays with that Bot.
  const former = {
    ...service,
    list: async () => listOf({ ...raw, chat: { profile: 'otto', session_id: 'old' } }),
  }
  assert.equal((await goalChats(former)(request)).chat?.session_id, 'fresh')
  for (const bad of [{ rev: 5 }, { bot: 'otto' }, { id: 'gone' }, { id: '' }, { rev: -1 }])
    await assert.rejects(goalChats(service)({ ...request, ...bad }), /changed/)
  for (const more of [{ goal_bots: false }, { settings: { goals: false } }, { settings: { enabled: false } }])
    await assert.rejects(goalChats({ ...service, list: async () => listOf(raw, more) })(request), /changed/)
  for (const wrong of [
    { info: { ...empty.info, archived: true } },
    { info: { ...empty.info, title: 'Main chat' } },
    { stored_session_id: 'a b' },
  ])
    await assert.rejects(
      goalChats({ ...service, create: async () => ({ ...empty, ...wrong }) as CanonicalSnapshot })(request),
      /confirm/,
    )
  await assert.rejects(
    goalChats({
      ...service,
      create: async () => {
        owner = 'two'
        return empty
      },
      link: async () => assert.fail('No write'),
    })(request),
    /changed/,
  )
  owner = undefined
  await assert.rejects(goalChats(service)(request), /lead Bot/)
})

test('a goal chat another device already started is opened again, but a task chat must be empty', async () => {
  const used = { ...empty, message_count: 3, messages: [{ role: 'user' }] }
  const open = (result: object, reopen?: boolean) =>
    createOwnedChat(
      { request: async () => result } as unknown as Pick<GatewayClient, 'request'>,
      'ivy',
      { title: 'Goal: Draw every day · goal-1', request_id: 'r', hidden: true, follow_profile_config: true },
      () => {},
      reopen,
    )
  assert.equal((await open(used, true)).session_id, 'fresh')
  await assert.rejects(open(used), /confirmed/)
  await assert.rejects(open({ ...used, info: { profile_name: 'ivy', title: null } }, true), /confirmed/)
  await assert.rejects(open({ ...used, info: { ...empty.info, archived: true } }, true), /confirmed/)
})

test('the chat is saved on the goal with its revision and no other field', async () => {
  const calls: HttpRequest[] = []
  let scope: string | undefined = 'one',
    fail: Error | undefined,
    wrote = 0
  const save = goalLinkStore(
    async (request) => {
      calls.push(request)
      if (fail) throw fail
      return { goal: { ...raw, rev: 5 } }
    },
    () => scope,
    () => {
      wrote++
    },
  )
  const link = { id: raw.id, rev: 4, bot: 'ivy', session_id: 'fresh' }
  assert.equal((await save(link)).rev, 5)
  assert.deepEqual(
    [calls[0].method, calls[0].path, calls[0].body],
    [
      'PATCH',
      '/api/plugins/hermes-hq-push/goals/goal-123456',
      { rev: 4, chat: { profile: 'ivy', session_id: 'fresh' } },
    ],
  )
  assert.equal(wrote, 1)
  fail = new GatewayHttpError(409)
  await assert.rejects(save(link), /changed in HQ/)
  scope = undefined
  await assert.rejects(save(link), /connection changed/)
  assert.equal(calls.length, 2)
})
