import test from 'node:test'
import assert from 'node:assert/strict'
import {
  usage,
  checkUpdate,
  changeUpdate,
  updateActivity,
  runMaintenance,
  operationStatus,
  lastUpdate,
  type Job,
} from '../electron/maintenance'
import { allowsRead } from '../src/shared/readOnly'
import { GatewayHttpError, type GatewayHttp, type HttpRequest } from '../electron/gatewayHttp'
test('maintenance validates actions, pins updates to the reviewed target and masks diagnostics', async () => {
  const calls: HttpRequest[] = []
  let target = '2'
  const api: GatewayHttp = async (q) => {
    calls.push(q)
    if (q.path.endsWith('/check'))
      return { current_version: '1', source_version: target, can_apply: true, update_available: true }
    if (q.path.endsWith('/status')) return { name: 'doctor', exit_code: 0, lines: ['password=fictional'] }
    if (q.path.endsWith('/receipt'))
      return { summary: { outcome: 'partial', user_action: { step: 'Restart', reason: 'Changed' } } }
    return { ok: true }
  }
  const job: Job = { profile: 'studio', operation: 'hermes-update' }
  const review = JSON.stringify(await checkUpdate(api))
  target = '3'
  await assert.rejects(runMaintenance(api, { ...job, review }), /changed/)
  assert.equal(
    calls.some((c) => c.method === 'POST'),
    false,
  )
  target = '2'
  await runMaintenance(api, { ...job, review })
  assert.equal(calls.at(-1)?.profile, 'default')
  await runMaintenance(api, { ...job, operation: 'gateway-restart' })
  assert.equal(calls.at(-1)?.profile, 'studio')
  assert.equal(calls.at(-1)?.path, '/api/gateway/restart')
  await assert.rejects(runMaintenance(api, { ...job, operation: 'constructor' as Job['operation'] }))
  const result = await operationStatus(api, { ...job, operation: 'doctor' })
  assert.equal(result.running, false)
  assert.equal(result.lines[0], 'password=[redacted]')
  assert.deepEqual((await lastUpdate(api)).followup, ['Restart · Changed'])
  assert.equal(allowsRead('maintenanceRun', job), false)
  assert.equal(allowsRead('maintenanceStatus', job), true)
})
test('usage validates dates, preserves zeroes, drops duplicate dates and unknown private fields', async () => {
  const api: GatewayHttp = async (q) => {
    assert.deepEqual(q.query, { days: '90' })
    return {
      daily: [
        { day: '2026-02-31' },
        { day: '2026-03-02', input_tokens: 45, output_tokens: 4, secret: 'x' },
        { day: '2026-03-02' },
      ],
      totals: { total_estimated_cost: 0 },
      skills: { top_skills: [{ skill: 'Writing', view_count: 2, manage_count: 1 }] },
    }
  }
  const result = await usage(api, 90)
  assert.deepEqual(result.daily, [{ day: '2026-03-02', tokens: 49, input: 45, output: 4, sessions: undefined, cost: undefined }])
  assert.equal(result.cost, 0)
  assert.equal(result.skills[0].uses, 3)
  await assert.rejects(usage(api, 500))
})

test('Doctor, security audit and backup follow the exact process and hide older profile output', async () => {
  for (const operation of ['doctor', 'security-audit', 'backup'] as const) {
    const start = await runMaintenance(async (request) => {
      assert.equal(request.profile, 'jasper')
      assert.equal(request.path, '/api/ops/' + operation)
      assert.equal(request.method, 'POST')
      assert.deepEqual(request.body, operation === 'security-audit' ? undefined : {})
      return { ok: true, name: operation, pid: 257 }
    }, { profile: 'jasper', operation })
    const latest = await operationStatus(async (request) => {
      assert.equal(request.profile, 'jasper')
      assert.equal(request.path, '/api/actions/' + operation + '/status')
      return {
        name: operation, running: false, pid: 257, exit_code: 0,
        lines: ['Atlas workspace', '=== ' + operation + ' started yesterday ===', 'password=fictional'],
      }
    }, start)
    assert.equal(latest.code, 0)
    assert.equal(latest.running, false)
    assert.ok(latest.lines.includes('password=[redacted]'))
    assert.ok(!latest.lines.includes('Atlas workspace'))
    for (const other of [258, undefined]) {
      const reply = await operationStatus(async () => ({
        name: operation, pid: other, exit_code: 0, lines: ['another profile'],
      }), start)
      assert.equal(reply.code, undefined)
      assert.deepEqual(reply.lines, [])
      assert.match(reply.reason, /no longer identifies/)
    }
    for (const unsupported of [404, 405]) {
      const reply = await operationStatus(async () => { throw new GatewayHttpError(unsupported) }, start)
      assert.match(reply.reason, /does not report/)
      assert.equal(reply.running, false)
    }
    await assert.rejects(operationStatus(async () => { throw new GatewayHttpError(401) }, start), /Sign in/)
  }
})

test('gateway update status and receipt are pinned to the approved run', async () => {
  const job = { profile: 'jasper', operation: 'hermes-update' as const, actionId: 'expected-run' }
  const answer = await operationStatus(async (request) => {
    assert.equal(request.profile, 'default')
    assert.equal(request.query?.action_id, job.actionId)
    return { action_id: 'other-run', running: false, exit_code: 0, receipt: { outcome: 'success' } }
  }, job)
  assert.equal(answer.code, undefined)
  assert.equal(answer.receipt.outcome, '')
  assert.match(answer.reason, /no longer identifies/)
})

test('updates review the exact channel, rollback and active work without exposing raw routes or tokens', async () => {
  const posts: HttpRequest[] = []
  let count = 1
  let elapsed = 20
  const http: GatewayHttp = async (q) => {
    assert.equal(q.profile, 'default')
    if (q.path.endsWith('/check')) return {
      update_available: true, can_apply: true, channel_selectable: true, channel: 'stable',
      install_method: 'git', current_version: '3', source_version: '2', rollback_to: '2',
    }
    if (q.path.endsWith('/active-work')) return { count, active_work: [{
      kind: 'turn', profile: 'atlas', title: 'password=fictional', work_id: 'work-private',
      session_key: 'raw-private-route', session_id: 'session-private', elapsed_s: elapsed++,
    }] }
    posts.push(q)
    if (q.path.endsWith('/channel')) return { channel: 'canary' }
    return { ok: true, name: 'hermes-update', action_id: 'updated-job' }
  }
  const check = await checkUpdate(http)
  assert.equal(check.selectable, true)
  assert.equal(check.rollback, '2')
  assert.equal(check.work?.count, 1)
  assert.deepEqual(check.work?.labels, ['@atlas · password=[redacted]'])
  const review = JSON.stringify(check)
  assert.doesNotMatch(review, /private|fictional/)
  assert.deepEqual(await checkUpdate(http, true), check)
  const start = { operation: 'hermes-update' as const, profile: 'jasper', review }
  count = 2
  await assert.rejects(runMaintenance(http, start), /changed/)
  await assert.rejects(changeUpdate(http, {action: 'channel', channel: 'canary', review}), /changed/)
  assert.equal(posts.length, 0)
  count = 1
  const job = await runMaintenance(http, start)
  assert.equal(job.actionId, 'updated-job')
  assert.equal(posts.at(-1)?.body, undefined)
  await changeUpdate(http, {action:'channel', channel:'canary',review})
  assert.equal(posts.at(-1)?.path, '/api/hermes/update/channel')
  assert.deepEqual(posts.at(-1)?.body, {channel:'canary'})
  assert.equal(allowsRead('maintenanceChange', { action:'channel', channel:'main', review }), false)
})

test('only the reviewed waiting update can be cancelled or advanced, including cancellation during cleanup', async () => {
  const posts: HttpRequest[] = []
  const id = 'fixture-update-001'
  let active = id
  let identity = 'original-work'
  let cancelling = false
  let cancelSafe = true
  const http: GatewayHttp = async (q) => {
    assert.equal(q.profile, 'default')
    if (q.method === 'POST') {
      posts.push(q)
      if (q.path.endsWith('/cancel')) return { ok: true, cancelled: true, pending_exit: true }
      return { ok: true, name: 'hermes-update', forced: true, action_id: active }
    }
    assert.equal(q.query?.action_id, id)
    return {
      action_id: active, running: true, waiting_for_idle: true, can_cancel: cancelSafe,
      cancelling, wait_remaining_s: 121, active_work: [{ profile: 'jasper', work_id: identity, title: 'Proof' }],
    }
  }
  const job = { operation:'hermes-update' as const, profile:'jasper', actionId:id }
  const progress = await operationStatus(http,job)
  assert.equal(progress.update?.remaining, 121)
  assert.equal(progress.update?.canForce, true)
  const force = {action:'force' as const, actionId:id, revision:progress.update!.work!.revision!}
  const cancel = {action:'cancel' as const, actionId:id}
  await assert.rejects(changeUpdate(http, {...cancel, actionId:'bad'}), /valid update/)
  await assert.rejects(operationStatus(http, {...job, actionId:'bad'}), /valid update/)
  active = 'replacement-update'
  await assert.rejects(changeUpdate(http, cancel), /no longer active/)
  await assert.rejects(changeUpdate(http, force), /no longer active/)
  active = id
  identity = 'new-work'
  await assert.rejects(changeUpdate(http, force), /work changed/)
  cancelSafe = false
  await assert.rejects(changeUpdate(http, cancel), /safely/)
  cancelling = true
  cancelSafe = true
  await assert.rejects(changeUpdate(http, cancel), /safely/)
  identity = 'original-work'
  await assert.rejects(changeUpdate(http, force), /work changed/)
  assert.equal(posts.length,0)
  cancelling = false
  await changeUpdate(http, force)
  assert.deepEqual(posts.at(-1)?.body, {action_id:id, escalate:true, force:true})
  const result = await Promise.allSettled([changeUpdate(http,cancel), changeUpdate(http,cancel)])
  assert.deepEqual(result.map((entry) => entry.status), ['fulfilled','rejected'])
  assert.deepEqual(result[0], {status:'fulfilled',value:{action:'cancel',pending:true}})
  assert.equal(posts.at(-1)?.path, '/api/hermes/update/cancel')
  assert.deepEqual(posts.at(-1)?.body, {action_id:id})
  assert.equal(posts.length,2)
})

test('old or incomplete update reports allow checking but never authorize stopping unidentified work', async () => {
  const unavailable: GatewayHttp = async () => { throw new GatewayHttpError(404) }
  assert.equal(await updateActivity(unavailable), undefined)
  assert.equal((await lastUpdate(unavailable)).outcome, '')
  await assert.rejects(updateActivity(async () => { throw new GatewayHttpError(401) }), /Sign in/)
  const job = {operation:'hermes-update' as const,profile:'jasper',actionId:'current-run'}
  for (const active_work of [['Draft'], [{profile:'atlas'}], [{work_id:'same'},{work_id:'same'}], []]) {
    const result = await operationStatus(async () => ({
      running:true, action_id:job.actionId, active_work, waiting_for_idle:true, can_cancel:false,
    }),job)
    assert.equal(result.update?.canForce,false)
    assert.equal(result.update?.canCancel,false)
  }
})

test('the latest shared update receipt never overrides a different running action', async () => {
  const reply = await operationStatus(async () => ({
    action_id: 'current-run', running: true,
    receipt: {action_id:'another-run',outcome:'success',post_version:'7'},
  }), {operation:'hermes-update',profile:'jasper',actionId:'current-run'})
  assert.equal(reply.running,true)
  assert.equal(reply.receipt.outcome,'')
  assert.equal(reply.receipt.version,'')
})

test('an unavailable work list keeps update discovery visible but cannot authorize installation', async () => {
  let polls = 0, posts = 0
  const api: GatewayHttp = async (q) => {
    if (q.method === 'POST') posts++
    if (q.path.endsWith('/check'))
      return { current_version:'1',source_version:'2',can_apply:true,update_available:true }
    if (q.path.endsWith('/active-work')) {
      polls++
      throw Error('Offline')
    }
    throw Error('Unexpected method')
  }
  const menu = await checkUpdate(api, false, true)
  assert.equal(menu.available, true)
  assert.equal(menu.canApply, false)
  assert.equal(polls, 0)
  const review = await checkUpdate(api)
  assert.equal(review.available, true)
  assert.equal(review.canApply, false)
  assert.match(review.message, /Refresh before updating/)
  assert.equal(polls, 1)
  await assert.rejects(runMaintenance(api, {
    profile:'studio', operation:'hermes-update', review:JSON.stringify(review),
  }), /changed/)
  assert.equal(posts, 0)
})

test('usage totals combine each available Bot once, retain cache counters and label partial periods',async()=>{
  const requested:string[]=[]
  const response=await usage(async q=>{
    requested.push(q.profile)
    assert(q.includeDefaultProfile)
    if(q.profile==='missing')throw Error('Offline')
    if(q.profile==='old')return {period_days:30,daily:[]}
    if(q.profile==='wrong')return {profile:'other',daily:[]}
    const first=q.profile==='default'
    return {
      period_days:7,profile:q.profile,
      daily:[{day:'2027-02-02',input_tokens:first?12:50,output_tokens:6,sessions:2,estimated_cost:0.75},
        {day:'2027-02-02',input_tokens:1000},{day:'2027-02-01',input_tokens:0,output_tokens:0,sessions:0,estimated_cost:0}],
      totals:{total_tokens:first?120:170,total_cache_read:102,cache_write_tokens:12},
      by_model:[{model:'Paper',input_tokens:9,output_tokens:11,sessions:1},{model:'Paper',input_tokens:1000}],
      skills:{top_skills:[{skill:'Layout',total_count:2},{skill:'Layout',total_count:1000}]},
    }
  },7,['default','atlas','missing','old','wrong','atlas'])
  assert.deepEqual(requested.sort(),['atlas','default','missing','old','wrong'])
  assert.equal(response.totalBots,5)
  assert.deepEqual(response.bots.map(b=>b.profile),['atlas','default'])
  assert.equal(response.tokens,290)
  assert.equal(response.sessions,4)
  assert.equal(response.cost,1.5)
  assert.equal(response.cacheRead,204)
  assert.equal(response.cacheWrite,24)
  assert.deepEqual(response.daily[1],{day:'2027-02-02',input:62,output:12,tokens:74,sessions:4,cost:1.5})
  assert.deepEqual(response.models,[{name:'Paper',tokens:40,cost:undefined,sessions:2}])
  assert.deepEqual(response.skills,[{name:'Layout',uses:4}])
  assert.equal(response.daily[0].tokens,0)
})

test('gateway usage limits simultaneous reads and discards a replaced Bot or a failed range',async()=>{
  let active=0, peak=0
  const responses=await usage(async q=>{
    peak=Math.max(++active,peak)
    await new Promise(resolve=>setTimeout(resolve,2))
    active--
    return {daily:[],profile:q.profile,totals:{total_sessions:0,total_input:0,total_output:0}}
  },365,Array.from({length:14},(_,i)=>'test-'+i))
  assert.equal(responses.tokens,0)
  assert.equal(responses.cost,undefined)
  assert.equal(responses.sessions,0)
  assert.equal(peak,3)
  let same=true
  await assert.rejects(usage(async()=>{same=false;return {daily:[]}},7,['default'],()=>same),/changed/)
  await assert.rejects(usage(async()=>({profile:'other',daily:[]}),7),/unavailable/)
  await assert.rejects(usage(async()=>({period_days:90,daily:[]}),30),/unavailable/)
})

test('an update that kept the old version because of saved chats says so', async () => {
  const action_id = 'update-run-1'
  let full: Record<string, unknown> | number = { action_id, stop_class: 'incompatible_saved_state' }
  let status: Record<string, unknown> = { action_id, running: false, exit_code: 1, receipt: { action_id, outcome: 'refused' } }
  let reads = 0
  const api: GatewayHttp = async (q) => {
    if (q.path.endsWith('/status')) return status
    reads++
    if (typeof full === 'number') throw new GatewayHttpError(full)
    return { receipt: full, summary: { action_id, outcome: 'refused' } }
  }
  const stop = async () =>
    (await operationStatus(api, { operation: 'hermes-update', profile: 'jasper', actionId: action_id })).receipt.stop
  assert.match(await stop(), /cannot read some of your saved chats/)
  assert.match((await lastUpdate(api)).stop, /cannot read/)
  full = { action_id, stop_class: 'state_compat_unverified' }
  assert.match(await stop(), /could not check your saved chats/)
  // Another run, an unknown reason, an older gateway and a failed read keep the usual result.
  for (const other of [{ ...full, action_id: 'another-run' }, { action_id, stop_class: 'fetch_failed' }, { action_id }, 404, 502]) {
    full = other
    assert.equal(await stop(), '')
  }
  full = { action_id, stop_class: 'incompatible_saved_state' }
  reads = 0
  for (const next of [{ ...status, running: true }, { ...status, exit_code: 0 }]) {
    status = next
    assert.equal(await stop(), '')
  }
  assert.equal(reads, 0)
})
