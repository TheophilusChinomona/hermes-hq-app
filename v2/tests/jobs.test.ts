import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'
import { localSource } from '../electron/connection'
import { inboxPage } from '../src/shared/inbox'
import { deliveryNotice } from '../src/deliveries'
import { Profiles } from '../electron/profiles'
import { jobOperations } from '../electron/jobs'
import { defaultTiming, readTiming, expression, toggleWeekday, weekdayList, jobIssue, changes } from '../src/shared/jobs'
import { jobAttention, needsJobs, revisionOf } from '../src/shared/jobAttention'

test('structured schedules round-trip and custom expressions are kept intact', () => {
  for (const time of [
    '45 12 * * 1-5',
    '1 0 * * 0,6',
    '20 1 * * 3',
    '15 20 * * 1,3,5',
    '15 20 * * 1,2,3,4,5',
    '7 * * * *',
    '15 21 30 * *',
    '0 0 * * *',
    'every 45m',
    '2032-04-08T06:34:00',
  ])
    assert.equal(expression(readTiming(time)), time)
  for (const custom of ['15 20 * * 1-3', '50 16 2 * 4', '30 12 * * 8', '30 12 * * 1,'])
    assert.equal(readTiming(custom).frequency, 'custom')
  assert.equal(expression({ ...defaultTiming, frequency: 'monthly', day: '32' }), '')
  assert.equal(expression({ ...defaultTiming, frequency: 'interval', minutes: '0' }), '')
  const before = {
    name: 'Brief',
    schedule: '0 8 * * 0',
    deliver: 'local',
    prompt: 'Summarize the calendar',
    provider: 'fixture',
    model: 'studio',
  }
  assert.deepEqual(changes(before, { ...before, schedule: '0 9 * * 0' }), { schedule: '0 9 * * 0' })
})
test('overdue and delivery issues are isolated from paused and completed jobs', () => {
  const next = { job_id: 'test', next_run_at: '2028-04-08T13:05:00Z' }
  const now = Date.parse('2028-04-08T13:11:00Z')
  assert.match(jobIssue(next, now), /Overdue/)
  assert.equal(jobIssue({ ...next, state: 'paused' }, now), '')
  assert.equal(jobIssue({ ...next, enabled: false }, now), '')
  assert.equal(jobIssue({ ...next, state: 'completed' }, now), '')
  assert.equal(jobIssue({ ...next, last_delivery_error: 'Retry later' }, now), 'Retry later')
})

test(
  'Hermes jobs support blueprints, history, scoped edits, stale rejection and queuing in a disposable profile',
  { skip: !localSource() && 'Requires the local Hermes source installation' },
  async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'hq-job-unit-')))
    const old = process.env.HERMES_HOME
    const home = join(root, '.hermes')
    const profile = 'jasper'
    const path = join(home, 'profiles', profile)
    try {
      await mkdir(path, { recursive: true })
      await writeFile(join(home, 'config.yaml'), 'agent:\n  max_turns: 8\n')
      await writeFile(join(path, 'config.yaml'), 'agent:\n  max_turns: 8\n')
      process.env.HERMES_HOME = home
      const profiles = new Profiles(() => {
        throw new Error('No gateway in the test suite')
      })
      profiles.rows.set(profile, { name: profile, path })
      profiles.rows.set('default', { name: 'default', path: home })
      const { jobDetails } = jobOperations(profiles)
      const starter=(await jobDetails({profile,action:'builtins'})).blueprints?.find(b=>b.key==='morning-brief')
      assert(starter)
      assert(starter.revision?.startsWith('builtin:'))
      const quick=await jobDetails({profile,action:'blueprint',key:starter.key,revision:starter.revision,
        values:{...Object.fromEntries(starter.fields.map(f=>[f.name,f.default||''])),time:'08:05',deliver:'local'}})
      assert.equal(quick.job?.schedule,'5 8 * * *')
      const catalog = await jobDetails({ profile, action: 'catalog' })
      const blueprint = catalog.blueprints?.find((b) => b.key === 'morning-brief')
      assert(blueprint)
      const values = Object.fromEntries(blueprint.fields.map((f) => [f.name, f.default || '']))
      const filled = await jobDetails({
        profile,
        action: 'blueprint',
        key: blueprint.key,
        values: { ...values, time: '08:15', deliver: 'local' },
      })
      assert(filled.job?.prompt)
      assert.equal(filled.job.deliver, 'local')
      assert(filled.review?.revision)
      await assert.rejects(jobDetails({profile,action:'create',fields:filled.job,
        review:{...filled.review,revision:'old-template'}}),/blueprint changed/)
      const fields = {
        name: 'Studio review',
        schedule: '0 8 * * 5',
        deliver: 'inbox',
        model: 'studio',
        provider: 'fixture',
        prompt: 'Check the meeting room.',
      }
      const { id } = await jobDetails({ profile, action: 'create', fields })
      assert(id)
      await assert.rejects(jobDetails({ profile: 'default', action: 'get', id }), /no longer exists/)
      await assert.rejects(jobDetails({ profile: '../jasper', action: 'get', id }), /matching profile/)
      const { job, revision: expected } = await jobDetails({ profile, action: 'get', id })
      assert(expected)
      assert.deepEqual(job, fields)
      const update = { profile, id, expected, action: 'update' as const, fields: { schedule: '10 11 * * 1' } }
      assert.equal((await jobDetails(update)).id, id)
      await assert.rejects(jobDetails(update), /changed elsewhere/)
      assert.deepEqual((await jobDetails({ profile, action: 'get', id })).job, {
        ...fields,
        ...update.fields,
      })
      const output = join(path, 'cron/output', id)
      await mkdir(output, { recursive: true })
      const stamp = '2026-04-07_10-00-00'
      await writeFile(join(output, stamp + '.md'), 'No conflicts in the room calendar.')
      const runs = (await jobDetails({ profile, action: 'runs', id })).runs
      assert.equal(runs?.length, 1)
      assert(runs?.[0].output)
      assert.equal(
        (await jobDetails({ profile, action: 'output', id, run: runs[0].id })).output,
        'No conflicts in the room calendar.',
      )
      await assert.rejects(
        jobDetails({ profile, action: 'output', id, run: 'cron_output:' + id + ':../../config' }),
        /no longer available/,
      )
      const db=join(path,'cron/jobs.json')
      const data=JSON.parse(await readFile(db,'utf8'))
      const script={...data.jobs.find((it:{id:string})=>it.id===id),id:'script-only',name:'Collect room counts',script:'counts.py',
        prompt:'',no_agent:true,enabled_toolsets:[],timezone:'America/Chicago',future_field:{untouched:true}}
      data.jobs.push(script)
      await writeFile(db,JSON.stringify(data))
      const info=await jobDetails({profile,action:'get',id:script.id})
      assert(info.scriptOnly&&info.revision)
      const modify={profile,id:script.id,action:'update' as const,expected:info.revision}
      await assert.rejects(jobDetails({...modify,fields:{prompt:'Edit'}}),/Script-only/)
      await jobDetails({...modify,fields:{name:'Updated room counts'}})
      const after=JSON.parse(await readFile(db,'utf8')).jobs.find((j:{id:string})=>j.id===script.id)
      assert.equal(after.name,'Updated room counts')
      assert.equal(after.timezone,script.timezone)
      assert.deepEqual(after.enabled_toolsets,[])
      assert.deepEqual(after.future_field,script.future_field)
      assert.equal(after.script,'counts.py')
      assert.equal((await jobDetails({ profile, action: 'run', id })).id, id)
      await assert.rejects(jobDetails({ profile, action: 'run', id }), /already been requested/)
    } finally {
      if (old === undefined) delete process.env.HERMES_HOME
      else process.env.HERMES_HOME = old
      await rm(root, { recursive: true, force: true, maxRetries: 4 })
    }
  },
)

test('delivery notices do not replay old, running or read entries, or leak a private result', () => {
  const since = Date.parse('2026-10-01T12:00:00Z')
  const item = {
    session_id: 'run-a',
    job_id: 'nightly',
    job_name: 'Studio orders',
    preview: 'Private result',
    unread: true,
    delivered_at: since / 1000 + 1,
    running: false,
  }
  const batch = [
    item,
    { ...item, session_id: 'old', delivered_at: since / 1000 },
    { ...item, session_id: 'running', running: true },
    { ...item, session_id: 'read', unread: false },
  ]
  const first = deliveryNotice(batch, since, [], false)
  assert.equal(first.sid, item.session_id)
  assert.equal(first.detail, 'New Inbox delivery')
  assert.deepEqual(first.seen, ['run-a', 'read'])
  assert.equal(deliveryNotice(batch, since, first.seen, true).sid, undefined)
  const next = deliveryNotice(
    batch.map((row) => ({ ...row, running: false })),
    since,
    first.seen,
    true,
  )
  assert.equal(next.sid, 'running')
  assert.match(next.detail, /Studio orders/)
  assert(!JSON.stringify(next).includes('Private result'))
})

test('Inbox previews, unread counts and alerts use the same distinct visible delivery sessions', () => {
  const since = Date.parse('2026-12-17T06:00:00Z')
  const row = {
    session_id:'first',job_id:'daily',job_name:'Daily report',profile:'atlas',
    preview:'<think>PRIVATE_REASON</think>Schedule ready.',delivered_at:since/1000+10,unread:true,running:false,
  }
  const items = [
    row, row, {...row,session_id:'second',preview:'The marker [SILENT] is documented.'},
    {...row,session_id:'silent',preview:'[SILENT]'},
    {...row,session_id:'hidden',display_kind:'internal',preview:'PRIVATE_NOTE'},
    {...row,session_id:'unavailable',display_kind:'failed_turn',preview:'PRIVATE_ERROR'},
    {...row,session_id:'collision'}, {...row,session_id:'collision',job_id:'another'},
    {...row,session_id:'peer',profile:'jasper'},
    {...row,session_id:'started',running:true,preview:''},
  ]
  const page = inboxPage({items,unread_count:items.length+12},'atlas')
  assert.deepEqual(page.items.map(item=>item.session_id),['first','second','unavailable','started'])
  assert.equal(page.unread_count,16)
  assert.equal(page.items[0].preview,'Schedule ready.')
  assert.match(page.items[1].preview,/marker.*documented/)
  assert.match(page.items[2].preview,/could not deliver/)
  assert.doesNotMatch(JSON.stringify(page),/PRIVATE_|collision/)
  const alert = deliveryNotice(items,since,[],true,'atlas')
  assert.equal(alert.detail,'3 new Inbox deliveries')
  assert.equal(deliveryNotice(items,since,alert.seen,true,'atlas').sid,undefined)
  const one = deliveryNotice([row,row],since,[],true,'atlas')
  assert.equal(one.detail,'Daily report · Result ready')
  assert.deepEqual(one.seen,['first'])
})

test('the Needs You card lists failed and overdue jobs of every bot and skips inactive, running and dismissed ones', () => {
  const now = Date.parse('2032-04-08T12:00:00Z')
  const at = (minutes: number) => new Date(now - minutes * 60_000).toISOString()
  const job = (job_id: string, fields = {}) => ({ job_id, state: 'scheduled', enabled: true, ...fields })
  const reason = (fields: object) => jobAttention(job('x', fields), now).kind
  assert.equal(reason({ last_status: 'Failed' }), 'failed')
  assert.equal(reason({ last_error: 'No route' }), 'failed')
  assert.equal(reason({ state: 'error' }), 'failed')
  assert.equal(reason({ next_run_at: at(16) }), 'overdue')
  assert.equal(reason({ next_run_at: at(14) }), undefined)
  assert.equal(reason({ last_delivery_error: 'No chat' }), 'other')
  for (const state of ['paused', 'completed', 'running'])
    assert.equal(reason({ state, last_error: 'Old', next_run_at: at(90) }), undefined)
  assert.equal(reason({ state: '', enabled: false, last_error: 'Old' }), undefined)
  const out = { last_error: 'Old', latest_run_status: 'claimed', latest_run_claimed_at: at(1) }
  assert.equal(reason({ ...out, last_run_at: at(5) }), undefined)
  assert.equal(reason({ ...out, last_run_at: at(0) }), 'failed')
  assert.equal(reason({ last_error: 'Old', bot_working: 'claimed' }), undefined)

  const failed = job('a', { last_status: 'error', last_run_at: at(30) })
  const lists = [
    { profile: 'otto', jobs: [job('ok'), failed] },
    { profile: 'ivy', jobs: [job('a', { next_run_at: at(60) })] },
  ]
  const jobIssueRevision = (row: Parameters<typeof jobIssue>[0]) => revisionOf(row, jobIssue(row))
  const found = (dismissed: Record<string, string>) =>
    needsJobs(lists, dismissed, now).map((r) => [r.profile, r.job.job_id, r.reason])
  assert.deepEqual(found({}), [['otto', 'a', 'failed'], ['ivy', 'a', 'overdue']])
  const key = JSON.stringify(['otto', 'a'])
  assert.deepEqual(found({ [key]: jobIssueRevision(failed) }), [['ivy', 'a', 'overdue']])
  assert.equal(found({ [key]: jobIssueRevision({ ...failed, last_run_at: at(90) }) }).length, 2)
})

test('a weekly job runs on any set of days, written as the iPhone writes them, and never on none', () => {
  let day = '1'
  for (const pick of [5, 3]) day = toggleWeekday(day, pick)
  assert.equal(expression({ ...defaultTiming, frequency: 'weekly', time: '09:05', day }), '5 9 * * 1,3,5')
  assert.equal(toggleWeekday(day, 3), '1,5')
  assert.equal(toggleWeekday('4', 4), '4')
  assert.deepEqual(readTiming('30 12 * * 7'), { ...defaultTiming, frequency: 'weekly', day: '0', time: '12:30' })
  assert.equal(readTiming('30 12 * * 5,1,1').day, '1,5')
  assert.deepEqual(weekdayList('1,9'), [])
  assert.equal(expression({ ...defaultTiming, frequency: 'weekly', day: '1,9' }), '')
})
