import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { GoalFields, TaskChange } from '../src/shared/taskActions'
import { DatabaseSync } from 'node:sqlite'
import { agentOperations, chatLinkStore, reminderStore } from '../electron/agent'
import { taskCalendar } from '../src/shared/taskSchedule'
import { Profiles } from '../electron/profiles'
import { hasTasks, prepareTasks } from './support/tasks'

test(
  'HQ uses the primary add-on, guards conflicting edits and never creates a Kanban board',
  { skip: !hasTasks },
  async () => {
    const home = await realpath(await mkdtemp(join(tmpdir(), 'hq-bot-tasks-')))
    const variables = ['HERMES_HOME', 'HERMES_HQ_PUSH_DATA_DIR'] as const
    const original = variables.map((key) => process.env[key])
    try {
      process.env.HERMES_HOME = home
      process.env.HERMES_HQ_PUSH_DATA_DIR = join(home, 'plugin-data', 'hermes-hq-push')
      const profiles = new Profiles(() => {
        throw Error('No gateway in unit tests')
      })
      profiles.rows.set('default', { name: 'default', path: home })
      const path = join(home, 'profiles', 'jasper')
      await mkdir(path, { recursive: true })
      profiles.rows.set('jasper', { name: 'jasper', path })
      const ops = agentOperations(profiles)
      const request = { profile: 'jasper' }
      await assert.rejects(ops.tasks(request), /HQ push add-on/)
      await prepareTasks(home, true)
      const initial = await ops.tasks(request)
      assert.equal(initial.tasks.length, 4)
      assert.equal(initial.sections?.[0].name, 'Design')
      const list = await ops.taskListCreate({ ...request, rev: initial.rev, name: 'Suppliers' })
      assert.equal(list.name, 'Suppliers')
      await assert.rejects(
        ops.taskListCreate({ ...request, rev: initial.rev, name: 'Stale list' }),
        /changed in HQ/,
      )
      const fresh = await ops.tasks(request)
      assert.deepEqual(
        fresh.sections?.map((s) => s.name),
        ['Design', 'Suppliers'],
      )
      await assert.rejects(
        ops.taskListCreate({ ...request, rev: fresh.rev, name: 'suppliers' }),
        /different list name/,
      )
      await assert.rejects(ops.tasks({ profile: 'missing' }), /existing Bot/)
      await assert.rejects(
        ops.taskCreate({ ...request, fields: { title: 'Research', bot: 'hidden-no-access', who: 'bot' } }),
        /existing Bot/,
      )
      const task = await ops.taskCreate({
        ...request,
        fields: {
          title: 'Check finishes',
          section: 'design',
          who: 'bot',
          bot: 'jasper',
          tags: ['studio'],
          due: '2027-01-01',
        },
      })
      assert.equal(task.section, 'design')
      assert.equal(task.bot, 'jasper')
      const revision = { profile: 'default', id: task.id, rev: task.rev }
      const next = await ops.taskUpdate({ ...revision, fields: { status: 'done' } })
      assert.equal(next.status, 'done')
      await assert.rejects(ops.taskUpdate({ ...revision, fields: { title: 'Stale' } }), /changed in HQ/)
      await ops.taskUpdate({ ...revision, rev: next.rev, fields: { status: 'open' } })
      const result = (await ops.tasks(request)).tasks.find((t) => t.id === task.id)
      assert.equal(result?.status, 'open')
      const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
      const importing = reminderStore(profiles)
      const apple = [{ id: 'paper-1', fields: { title: 'Water the press', due: taskCalendar('en-US', zone).stamp('2028-05-09', '09:00'), repeat: 'daily' } }]
      assert.equal((await importing(apple)).added, 1)
      assert.equal((await importing(apple)).added, 0)
      assert.deepEqual((await importing()).known, ['paper-1'])
      const db = new DatabaseSync(join(process.env.HERMES_HQ_PUSH_DATA_DIR, 'tasks.db'), { readOnly: true })
      const stored = JSON.parse(String(db.prepare("select source from tasks where title='Water the press'").get()?.source))
      db.close()
      assert.equal(stored.reminder_id, 'paper-1')
      assert.equal(stored.hq_recurrence.zone, zone)
      assert.equal(result?.title, task.title)
      assert.deepEqual(result?.tags, ['studio'])

      const apply = (change: TaskChange) => ops.taskChange({ ...request, change })
      assert.equal(initial.ideas?.length, 2)
      await apply({ kind: 'idea', id: initial.ideas![0].id, action: 'dismiss' })
      const savedIdea = await apply({ kind: 'idea', id: initial.ideas![1].id, action: 'add' })
      assert.equal(savedIdea.ideas?.length, 0)
      // The task, the imported reminder and the idea.
      assert.equal(savedIdea.tasks.length, initial.tasks.length + 3)
      const offer = initial.offers![0]
      const accepted = await apply({ kind: 'offer', id: offer.id, action: 'accept' })
      assert.ok(accepted.tasks.some((t) => t.title === 'Review prototype notes'))
      const resolved = await apply({ kind: 'offer', id: offer.id, action: 'undo' })
      assert.equal(
        resolved.tasks.some((t) => t.title === 'Review prototype notes'),
        false,
      )
      const edited = await apply({
        kind: 'section',
        rev: (await ops.tasks(request)).rev,
        section: { ...list, name: 'Supply orders', color: 'teal', today: false },
      })
      assert.deepEqual(edited.sections?.[1], {
        id: list.id,
        name: 'Supply orders',
        color: 'teal',
        today: false,
      })
      const [one, two] = edited.tasks
      await assert.rejects(
        apply({
          kind: 'batch',
          items: [
            { id: one.id, rev: one.rev, fields: { priority: 1 } },
            { id: two.id, rev: two.rev - 1, fields: { priority: 1 } },
          ],
        }),
        /changed in HQ/,
      )
      const batched = await apply({
        kind: 'batch',
        items: [one, two].map(({ id, rev }, i) => ({
          id,
          rev,
          fields: { priority: 1, section: list.id, position: 20 - i },
        })),
      })
      const changed = batched.tasks.filter((t) => t.section === list.id)
      assert.equal(changed.length, 2)
      assert.deepEqual(
        changed.map((t) => t.priority),
        [1, 1],
      )
      assert.equal(changed.find((t) => t.id === one.id)?.position, 20)
      const unfiled = await apply({ kind: 'section', rev: batched.rev, section: list, remove: true })
      assert.equal(unfiled.sections?.length, 1)
      assert.equal(unfiled.tasks.filter((t) => t.section === list.id).length, 0)
      assert.ok(unfiled.settings)
      const preferences = await apply({
        kind: 'preferences',
        before: unfiled.settings,
        fields: { capture: 'off', quiet_end: '09:15' },
      })
      assert.equal(preferences.settings?.quiet_end, '09:15')
      await assert.rejects(
        apply({ kind: 'preferences', before: unfiled.settings, fields: { quiet_end: '07:15' } }),
        /changed in HQ/,
      )
      const fields: GoalFields = {
        title: 'Bind a book',
        why: 'Make a print sample',
        status: 'active',
        due: '2098-03-01',
        measure: { start: 0, now: 1, target: 10, unit: 'pages' },
        milestones: [{ id: 'm1', title: 'Draft', due: null, done: false }],
        lead: null,
        helpers: [],
        review: null,
        adds: 'ask',
        known_to_all: true,
      }
      const goal = (await apply({ kind: 'goal', fields })).goals?.[0]
      assert.ok(goal)
      assert.equal(goal.measure?.now, 1)
      const timed = await ops.taskCreate({
        ...request,
        fields: {
          title: 'Review pages',
          goal: goal.id,
          milestone: goal.milestones[0].id,
          due: '2098-02-01T15:00:00-06:00',
          starts: '2098-01-30',
          alert: 15,
          repeat: 'weekly',
          steps: [{ id: 's1', title: 'Compare colors', who: 'me', done: false }],
        },
      })
      assert.equal(timed.goal, goal.id)
      assert.equal(timed.milestone, goal.milestones[0].id)
      const updated = await apply({
        kind: 'goal',
        task: goal,
        fields: { ...fields, measure: { ...fields.measure!, now: 3 } },
      })
      assert.equal(updated.goals?.[0].measure?.now, 3)
      await assert.rejects(apply({ kind: 'goal', task: goal, fields }), /changed in HQ/)
      const reminders = await ops.taskReminders({ ...request, previews: false })
      assert.equal(reminders.find((t) => t.id === timed.id)?.title, '')
      assert.equal(reminders.find((t) => t.id === timed.id)?.alert, 15)
      assert.ok(updated.settings)
      const off = await apply({ kind: 'preferences', before: updated.settings, fields: { enabled: false } })
      assert.equal(off.enabled, false)
      assert.deepEqual(await ops.taskReminders({ ...request, previews: true }), [])
      await assert.rejects(
        ops.taskCreate({ ...request, fields: { title: 'Blocked while disabled' } }),
        /Turn on Tasks/,
      )
      assert.ok(off.settings)
      const on = await apply({ kind: 'preferences', before: off.settings, fields: { enabled: true } })
      assert.equal(on.enabled, true)
      assert.equal(on.tasks.find((t) => t.id === timed.id)?.rev, timed.rev)
      assert.equal(
        (await ops.taskReminders({ ...request, previews: true })).find((t) => t.id === timed.id)?.title,
        timed.title,
      )
      const nextDue = await ops.taskUpdate({
        ...request,
        id: timed.id,
        rev: timed.rev,
        fields: { status: 'done' },
      })
      assert.equal(nextDue.status, 'open')
      assert.ok(nextDue.due?.startsWith('2098-02-08T15:00'))
      assert.equal(nextDue.starts, '2098-02-06')
      const promoted = await apply({ kind: 'promote', task: nextDue, step: nextDue.steps![0].id })
      const child = promoted.tasks.find((t) => t.title === 'Compare colors')
      assert.ok(child)
      assert.equal(child.goal, goal.id)
      assert.equal(promoted.tasks.find((t) => t.id === timed.id)?.steps?.length, 0)
      await assert.rejects(apply({ kind: 'delete', items: [child, timed] }), /changed in HQ/)
      const ungrouped = await apply({ kind: 'deleteGoal', id: goal.id })
      assert.deepEqual(ungrouped.goals, [])
      for (const id of [child.id, timed.id]) {
        const kept = ungrouped.tasks.find((t) => t.id === id)
        assert.ok(kept)
        assert.equal(kept.goal || kept.milestone || null, null)
      }
      assert.deepEqual((await apply({ kind: 'deleteGoal', id: goal.id })).goals, [])
      const after = await apply({
        kind: 'delete',
        items: [child.id, timed.id].map((id) => ungrouped.tasks.find((t) => t.id === id)!),
      })
      assert.equal(
        after.tasks.some((t) => t.id === child.id || t.id === timed.id),
        false,
      )
      assert.equal(
        (await ops.taskReminders({ ...request, previews: true })).some((t) => t.id === timed.id),
        false,
      )
      assert.equal(existsSync(join(path, 'plugin-data')), false)
      assert.equal(existsSync(join(home, 'kanban.db')), false)
    } finally {
      variables.forEach((key, i) => {
        if (original[i] === undefined) delete process.env[key]
        else process.env[key] = original[i]
      })
      await rm(home, { recursive: true, force: true })
    }
  },
)

test('QA17 single and batch completions keep the selected local hour through seasonal clock changes', {
  skip: !hasTasks,
}, async () => {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'hq-bot-calendar-')))
  const variables = ['HERMES_HOME','HERMES_HQ_PUSH_DATA_DIR'] as const
  const original = variables.map((key) => process.env[key])
  try {
    process.env.HERMES_HOME = home
    process.env.HERMES_HQ_PUSH_DATA_DIR = join(home,'plugin-data','hermes-hq-push')
    const profiles = new Profiles(() => { throw Error('No external gateway in the calendar fixture') })
    profiles.rows.set('default', {name:'default',path:home})
    const ops = agentOperations(profiles)
    await prepareTasks(home,true)
    const profile = 'default'
    const timezone = 'America/Chicago'
    for (const [due, expected] of [
      ['2026-03-07T09:15:00-06:00', '2026-03-08T09:15:00-05:00'],
      ['2026-10-31T09:15:00-05:00', '2026-11-01T09:15:00-06:00'],
      ['2026-10-31T01:30:00-05:00', '2026-11-01T01:30:00-05:00'],
      ['2026-03-07T11:30:00+09:00', '2026-03-08T11:30:00+09:00'],
      ['2026-03-07','2026-03-08'],
    ]) {
      const task = await ops.taskCreate({profile,fields:{title:'Inspect paper '+due,who:'me',repeat:'daily',due}})
      const next = await ops.taskUpdate({profile, timezone, id:task.id,rev:task.rev,fields:{status:'done'}})
      assert.equal(next.status,'open')
      assert.equal(next.due,expected)
      assert.equal((await ops.tasks({profile})).tasks.find(t=>t.id===task.id)?.due, expected)
      if (due.includes('T01:30')) {
        const second = await ops.taskUpdate({profile,timezone,id:next.id,rev:next.rev,fields:{status:'done'}})
        assert.equal(second.due,'2026-11-02T01:30:00-06:00')
      }
    }
    const rows = await Promise.all([
      ['2026-03-06T09:15:00-06:00','2026-03-09T09:15:00-05:00'],
      ['2026-10-30T09:15:00-05:00','2026-11-02T09:15:00-06:00'],
    ].map(async ([due, expected])=>({
      task: await ops.taskCreate({profile,fields:{title:'Book cover review '+due,who:'me',repeat:'weekdays',due}}), expected,
    })))
    const change = {kind:'batch' as const, items:rows.map(({task})=>({
      id:task.id,rev:task.rev,fields:{status:'done' as const},
    }))}
    const saved = await ops.taskChange({profile,timezone,change})
    for(const {task,expected} of rows) {
      const next = saved.tasks.find(t=>t.id===task.id)
      assert.equal(next?.status,'open')
      assert.equal(next.due,expected)
    }
    await assert.rejects(ops.taskChange({profile,timezone,change}), /changed/)
    const last = await ops.tasks({profile})
    assert.deepEqual(last.tasks, saved.tasks)
  } finally {
    for(const [i,key] of variables.entries()) {
      if (original[i] === undefined) delete process.env[key]
      else process.env[key] = original[i]
    }
    await rm(home,{recursive:true,force:true,maxRetries:5})
  }
})

test('the add-on keeps a goal’s color, its number’s reader and each quick answer, and takes every task status', { skip: !hasTasks }, async t => {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'hq-goal-answers-')))
  const keys = ['HERMES_HOME', 'HERMES_HQ_PUSH_DATA_DIR']
  const original = keys.map(key => process.env[key])
  t.after(async () => {
    keys.forEach((key, i) => { if (original[i] === undefined) delete process.env[key]; else process.env[key] = original[i] })
    await rm(home, { recursive: true, force: true, maxRetries: 5 })
  })
  process.env.HERMES_HOME = home
  process.env.HERMES_HQ_PUSH_DATA_DIR = join(home, 'plugin-data', 'hermes-hq-push')
  const profiles = new Profiles(() => { throw Error('No gateway in unit tests') })
  profiles.rows.set('default', { name: 'default', path: home })
  const ops = agentOperations(profiles)
  await prepareTasks(home, true)
  const profile = 'default'
  const apply = async (change: TaskChange) => (await ops.taskChange({ profile, change })).goals![0]
  const fields: GoalFields = { title: 'Bind a book', why: '', status: 'active', due: null, lead: null, helpers: [], review: null, adds: 'ask',
    known_to_all: true, color: 'pink', milestones: [{ id: 'm1', title: 'Draft', due: null, done: false }],
    measure: { start: 0, now: 1, target: 10, unit: 'pages', source: { bot: 'default', what: 'Shelf list' } } }
  let goal = await apply({ kind: 'goal', fields })
  assert.equal(goal.color, 'pink')
  assert.deepEqual(goal.measure?.source, { bot: 'default', what: 'Shelf list' })
  const { source: _, ...measure } = fields.measure!
  goal = await apply({ kind: 'goal', task: goal, fields: { ...fields, color: '', measure: { ...measure, now: 2 } } })
  assert.equal(goal.color, 'pink')
  assert.deepEqual([goal.measure?.now, goal.measure?.source], [2, { bot: 'default', what: 'Shelf list' }])
  goal = await apply({ kind: 'goalAnswer', task: goal, fields: { keep: true } })
  assert.ok(goal.kept_at)
  // With nothing to answer, the add-on takes it and changes nothing.
  goal = await apply({ kind: 'goalAnswer', task: goal, fields: { offer_answer: 'keep' } })
  const { measure: __, ...rest } = fields
  goal = await apply({ kind: 'goal', task: goal, fields: { ...rest, why: 'A print sample' } })
  assert.deepEqual([goal.measure?.now, goal.why], [2, 'A print sample'])
  goal = await apply({ kind: 'goalAnswer', task: goal, fields: { milestones: [{ ...goal.milestones[0], done: true }] } })
  assert.equal(goal.milestones[0].done, true)
  goal = await apply({ kind: 'goalAnswer', task: goal, fields: { status: 'let_go' } })
  assert.equal(goal.status, 'let_go')
  assert.equal(goal.title, 'Bind a book')
  let task = await ops.taskCreate({ profile, fields: { title: 'Fold the pages' } })
  for (const status of ['working', 'ready', 'needs_you', 'open'] as const) {
    task = await ops.taskUpdate({ profile, id: task.id, rev: task.rev, fields: { status } })
    assert.equal(task.status, status)
  }
})

test('the add-on rechecks the list watcher before saving a personal task chat', { skip: !hasTasks }, async t => {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'hq-watcher-')))
  const keys = ['HERMES_HOME', 'HERMES_HQ_PUSH_DATA_DIR']
  const original = keys.map(key => process.env[key])
  t.after(async () => {
    keys.forEach((key, i) => {
      if (original[i] === undefined) delete process.env[key]
      else process.env[key] = original[i]
    })
    await rm(home, { recursive: true, force: true })
  })
  process.env.HERMES_HOME = home
  process.env.HERMES_HQ_PUSH_DATA_DIR = join(home, 'plugin-data', 'hermes-hq-push')
  await prepareTasks(home, 'documents')
  const profiles = new Profiles(() => { throw Error('No external gateway') })
  const profile = 'default'
  profiles.rows.set(profile, { name: profile, path: home })
  await mkdir(join(home, 'profiles', 'atlas'), { recursive: true })
  const ops = agentOperations(profiles)
  const link = chatLinkStore(profiles)
  const list = await ops.tasks({ profile })
  const { id, rev } = list.tasks.find(t => t.title === 'Review the studio proof')!
  const request = { profile, id, rev, bot: profile, session_id: 'review' }
  // Both a stale watcher and an unwatched fallback must lose to the current list.
  await assert.rejects(link({ ...request, watcher: profile }), /watching this list changed/)
  await assert.rejects(link(request), /watching this list changed/)
  const saved = await link({ ...request, bot: 'atlas', watcher: 'atlas' })
  assert.equal(saved.who, 'me')
  assert.equal(saved.chat?.profile, 'atlas')
  await assert.rejects(link({ ...request, rev: saved.rev }), /chat changed/)
})
