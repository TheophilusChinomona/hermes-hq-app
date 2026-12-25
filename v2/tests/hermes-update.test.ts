import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  completedVersion,
  drainProfile,
  elapsedWords,
  fillWords,
  installMethod,
  newProgress,
  progressState,
  readProgress,
  sameVersion,
  stepDetail,
  unanswered,
  updateCommits,
  updateDrain,
  updateEnding,
  updateFailure,
  updateHeadline,
  updateLine,
  updateStage,
  versionChange,
  waitWords,
  type HermesUpdateRun,
  type UpdateStatus,
} from '../src/shared/hermesUpdate'
import { HermesUpdates } from '../electron/hermesUpdates'
import { GatewayHttpError, type GatewayHttp, type HttpRequest } from '../electron/gatewayHttp'

const status = (change: Partial<UpdateStatus>): UpdateStatus => ({
  running: true,
  lines: [],
  waiting: false,
  canCancel: false,
  cancelling: false,
  cancelled: false,
  ...change,
})
const waiting =
  '⏳ Waiting up to 1905s for in-flight turns on ai.hermes.gateway-otto, ai.hermes.gateway to finish before the update...'

test('the update log names the Bots it waits for, its step and why it failed', () => {
  assert.equal(drainProfile('ai.hermes.gateway'), 'default')
  assert.equal(drainProfile('hermes-gateway@wren.service'), 'wren')
  assert.equal(drainProfile('gateway PID 4012'), undefined)
  const drain = updateDrain([waiting, '  waiting on 2 active work unit(s)', '  still draining — 1875s left'])!
  assert.deepEqual(drain, { profiles: ['otto', 'default'], budget: 1905, over: false, units: 2, left: 1875 })
  assert.equal(updateDrain([waiting, '→ Fetching origin…'])!.over, true)
  assert.deepEqual(updateDrain(['→ ai.hermes.gateway-ivy: draining (up to 60s)...'])!.profiles, ['ivy'])
  assert.equal(updateStage(['→ Fetching origin…']), 'check')
  assert.equal(updateStage([waiting]), 'drain')
  assert.equal(updateStage([waiting, 'Installing Python packages']), 'install')
  assert.equal(updateStage(['Installing', 'Restarting gateway']), 'restart')
  assert.equal(completedVersion(['✓ Update complete! (v0.22.2 → v0.22.5)']), '0.22.5')
  assert.equal(
    updateFailure(['✗ Local changes hit conflicts.', 'Kept the old version.', '=== end']),
    'Local changes hit conflicts.',
  )
})

test('versions, waits and names read the same as on the phone', () => {
  assert.ok(sameVersion('Hermes v0.22.5', '0.22.5'))
  assert.equal(versionChange('v0.22.5', '0.23.0'), '0.22.5 → 0.23.0')
  assert.equal(versionChange(undefined, '0.23.0'), '→ 0.23.0')
  assert.equal(versionChange('0.23.0', '0.23.0'), '0.23.0')
  assert.deepEqual(
    [0, 61, 1905, 3900, 7200].map((seconds) => waitWords(seconds)),
    ['under a minute', '2 min', '32 min', '1 hr 5 min', '2 hr'],
  )
  assert.deepEqual([245000, 4503000].map(elapsedWords), ['4:05', '1:15:03'])
  assert.equal(fillWords('Update %1$@ on %2$@', '$& %@', 'Studio'), 'Update $& %@ on Studio')
  assert.match(installMethod('docker')!, /Docker/)
  assert.equal(installMethod('git'), undefined)
  assert.deepEqual(updateCommits([{ sha: 'abc', summary: ' Faster lists ' }, { sha: 'x' }, null]), [
    { sha: 'abc', summary: 'Faster lists' },
  ])
})

test('status answers turn into steps, a skipped wait and a restart seen as a gap', () => {
  let p = readProgress(newProgress(), status({ lines: [waiting] }), 0)
  assert.equal(p.deadline, 1905000)
  assert.deepEqual(
    ['check', 'drain', 'install'].map((id) => progressState(p, id as 'check')),
    ['done', 'active', 'waiting'],
  )
  p = readProgress(p, status({ lines: [waiting, 'still draining — 100s left'] }), 1000)
  assert.equal(p.deadline, 101000)
  p = readProgress(p, status({ lines: [waiting, 'Installing'] }))
  assert.equal(progressState(p, 'drain'), 'done')
  p = readProgress(unanswered(p), status({ lines: [waiting, 'Installing'] }))
  assert.equal(progressState(p, 'restart'), 'active')
  p = readProgress(p, status({ running: false, code: 0 }))
  assert.equal(progressState(p, 'confirm'), 'active')
  // No Bot was busy, and a failed run stays on the step it stopped on.
  let quick = readProgress(newProgress(), status({ lines: ['Installing'] }))
  assert.equal(progressState(quick, 'drain'), 'skipped')
  quick = readProgress(quick, status({ running: false, code: 1 }))
  assert.equal(progressState(quick, 'install'), 'active')
  assert.equal(unanswered(newProgress()).gap, false)
})

test('an update only counts once the gateway reports another version', () => {
  const end = (change: Partial<Parameters<typeof updateEnding>[0]>) =>
    updateEnding({ code: 0, lines: [], before: '1.0', after: '1.0', ...change })
  assert.deepEqual(end({ after: 'v1.1', code: 1 }), { kind: 'updated', version: 'v1.1' })
  assert.deepEqual(end({}), { kind: 'unchanged', version: '1.0' })
  assert.deepEqual(end({ after: undefined }), { kind: 'unconfirmed' })
  assert.deepEqual(end({ before: undefined }), { kind: 'unconfirmed' })
  assert.deepEqual(
    end({
      before: undefined,
      after: '1.1',
      receipt: { outcome: 'success', preSha: 'a', postSha: 'b', version: '1.1' },
    }),
    { kind: 'updated', version: '1.1' },
  )
  assert.deepEqual(end({ code: 1, lines: ['✗ No room'] }), { kind: 'failed', reason: 'No room' })
  assert.deepEqual(end({ receipt: { outcome: 'failed', owed: 'Free some space' } }), {
    kind: 'failed',
    reason: 'Free some space',
  })
  assert.deepEqual(end({ code: 2 }), { kind: 'failed', reason: 'Hermes stopped with an error (exit 2).' })
  assert.deepEqual(end({ code: 1, cancelled: true }), { kind: 'cancelled' })
})

function gateway() {
  const calls: HttpRequest[] = []
  const state = { version: '1.0', polls: 0, fail: false, offlineFrom: 2 }
  const http: GatewayHttp = async (q) => {
    calls.push(q)
    if (q.path === '/api/status') return { version: state.version }
    if (q.path === '/api/hermes/update/check')
      return {
        update_available: state.version === '1.0',
        can_apply: true,
        behind: 2,
        current_version: state.version,
        source_version: '1.1',
        commits: [
          { sha: 'a1', summary: 'Faster lists password=fictional' },
          { sha: 'b2', summary: 'Quieter restarts' },
        ],
      }
    if (q.path === '/api/hermes/update/active-work') return { active_work: [], count: 0 }
    if (q.path === '/api/hermes/update') return { ok: true, name: 'hermes-update', action_id: 'update-0001' }
    if (q.path === '/api/hermes/update/receipt')
      return { summary: { outcome: 'success', post_version: '1.1' } }
    state.polls++
    if (state.fail)
      return { action_id: 'update-0001', running: false, exit_code: 1, lines: ['Installing', '✗ No room'] }
    if (state.polls === 1)
      return { action_id: 'update-0001', running: true, lines: ['=== hermes-update started now', waiting] }
    if (state.polls === 2)
      return {
        action_id: 'update-0001',
        running: true,
        lines: ['=== hermes-update started now', waiting, 'Installing'],
      }
    if (state.polls === 3) throw new GatewayHttpError(0, 'offline')
    if (state.polls === 4)
      return {
        action_id: 'update-0001',
        running: true,
        lines: ['=== hermes-update started now', waiting, 'Installing', 'Restarting gateway'],
      }
    state.version = '1.1'
    return {
      action_id: 'update-0001',
      running: false,
      exit_code: 0,
      lines: ['=== hermes-update started now', waiting, 'Installing', 'Restarting gateway'],
    }
  }
  return { calls, state, http }
}
function updates(studio: ReturnType<typeof gateway>, change: { locked?: boolean } = {}) {
  const ended: [HermesUpdateRun, boolean][] = []
  const seen: string[] = []
  const center = new HermesUpdates({
    http: () => studio.http,
    about: () => ({ name: 'Studio', address: 'studio.example.com' }),
    gateways: () => ['studio'],
    locked: () => !!change.locked,
    // A version read under one sign-in is shown only while that sign-in lasts.
    grant: () => 'signed-in',
    botName: (_, profile) => (profile === 'otto' ? 'Otto' : 'Hermes'),
    changed: (answer) => {
      for (const run of answer.runs) seen.push(run.steps.map((s) => s.id + ':' + s.state).join(' '))
    },
    ended: (run, shown) => ended.push([run, shown]),
    wait: async () => {},
  })
  const done = async () => {
    while (!ended.length) await new Promise(setImmediate)
  }
  return { center, ended, seen, done }
}
const say = (key: string) => key

test('a saved gateway is checked, updated after review, and confirmed by its new version', async () => {
  const studio = gateway()
  const { center, ended, seen, done } = updates(studio)
  const versions = await center.request({ action: 'versions', gateways: ['studio', 'unknown'] })
  assert.deepEqual(versions.versions, {
    studio: { version: '1.0', available: true, target: '1.1', locked: undefined },
  })
  await center.request({ action: 'check', gateway: 'studio' }, 7)
  let run = center.answer().runs[0]
  assert.equal(run.phase, 'asking')
  assert.deepEqual(
    run.commits.map((c) => c.summary),
    ['Faster lists password=[redacted]', 'Quieter restarts'],
  )
  assert.equal(updateHeadline(run, say), 'Update Hermes on Studio')
  assert.equal(
    studio.calls.some((q) => q.method === 'POST'),
    false,
  )
  await center.request({ action: 'start', gateway: 'studio' }, 7)
  await center.request({ action: 'hide', gateway: 'studio' }, 7)
  assert.equal(center.answer().runs.length, 1, 'closing the sheet leaves the update running')
  await done()
  run = ended[0][0]
  assert.equal(ended[0][1], false)
  assert.deepEqual(run.end, { kind: 'updated', version: '1.1' })
  assert.deepEqual(
    run.steps.map((s) => s.state),
    ['done', 'done', 'done', 'done', 'done'],
  )
  assert.ok(
    seen.some((row) => row.includes('drain:active')) && seen.some((row) => row.includes('restart:active')),
  )
  assert.equal(updateLine(run, say), 'Studio is back and running the new Hermes.')
  assert.equal(studio.calls.filter((q) => q.method === 'POST').length, 1)
  assert.deepEqual(center.answer().versions.studio, { version: '1.1', available: false, locked: undefined })
  await center.request({ action: 'dismiss', gateway: 'studio' })
  assert.equal(center.answer().runs.length, 0)
})

test('a failed update keeps the step it stopped on, and Not Now forgets the question', async () => {
  const studio = gateway()
  studio.state.fail = true
  const { center, ended, done } = updates(studio)
  await center.request({ action: 'check', gateway: 'studio' }, 1)
  await center.request({ action: 'hide', gateway: 'studio' }, 1)
  assert.equal(center.answer().runs.length, 0)
  await center.request({ action: 'check', gateway: 'studio' }, 1)
  await center.request({ action: 'start', gateway: 'studio' }, 1)
  await done()
  const [run, shown] = ended[0]
  assert.equal(shown, true)
  assert.deepEqual(run.end, { kind: 'failed', reason: 'No room' })
  assert.equal(run.steps.find((s) => s.id === 'install')?.state, 'failed')
  assert.equal(run.steps.find((s) => s.id === 'restart')?.state, 'waiting')
  assert.equal(stepDetail(run, run.steps[1], say), 'No Bots were busy')
})

test('read-only gateways, unknown gateways and gateways that cannot update themselves are refused in words', async () => {
  const studio = gateway()
  const { center } = updates(studio, { locked: true })
  await center.request({ action: 'check', gateway: 'studio' })
  await assert.rejects(center.request({ action: 'start', gateway: 'studio' }), /Read-only/)
  await assert.rejects(center.request({ action: 'check', gateway: 'another' }), /saved Hermes gateway/)
  await assert.rejects(center.request({ action: 'check', gateway: 5 as never }), /saved Hermes gateway/)
  assert.equal(
    studio.calls.some((q) => q.method === 'POST'),
    false,
  )
  const docker = updates({
    ...studio,
    http: async () => ({
      update_available: true,
      can_apply: false,
      install_method: 'docker',
      update_command: 'docker compose pull',
      current_version: '1.0',
    }),
  }).center
  await docker.request({ action: 'check', gateway: 'studio' })
  assert.deepEqual(docker.answer().runs[0].end, {
    kind: 'cantUpdate',
    method: 'Hermes runs in a Docker container here',
    command: 'docker compose pull',
  })
  assert.match(updateLine(docker.answer().runs[0], say)!, /Run this on Studio/)
  const quiet = updates({
    ...studio,
    http: async () => {
      throw new GatewayHttpError(0, 'offline')
    },
  }).center
  await quiet.request({ action: 'check', gateway: 'studio' })
  assert.equal(updateHeadline(quiet.answer().runs[0], say), 'Couldn’t Check for Updates')
})

test('work that changes while the question is open doesn’t stop the update, but another version does', async () => {
  for (const [work, target, posted] of [
    ['Render', '1.1', true],
    [undefined, '1.1', true],
    ['Search', '1.2', false],
  ] as const) {
    let reviewed = false
    let posts = 0
    const http: GatewayHttp = async (q) => {
      if (q.path === '/api/hermes/update/check')
        return {
          update_available: true,
          can_apply: true,
          current_version: '1.0',
          source_version: reviewed ? target : '1.1',
        }
      if (q.path === '/api/hermes/update/active-work') {
        if (reviewed && !work) throw new GatewayHttpError(0, 'busy')
        return {
          count: 1,
          active_work: [
            { work_id: 'a', profile: 'otto', title: 'Drawing', current_tool: reviewed ? work : 'Draft' },
          ],
        }
      }
      if (q.path === '/api/hermes/update') {
        posts++
        return { ok: false, error: 'docker_update_unsupported', update_command: 'docker compose pull' }
      }
      return { version: '1.0' }
    }
    const { center, ended, done } = updates({ ...gateway(), http })
    await center.request({ action: 'check', gateway: 'studio' })
    assert.equal(center.answer().runs[0].workCount, 1)
    reviewed = true
    await center.request({ action: 'start', gateway: 'studio' })
    await done()
    assert.equal(posts, posted ? 1 : 0)
    // Hermes refused: say what it is and what to run instead.
    if (posted)
      assert.deepEqual(ended[0][0].end, {
        kind: 'cantUpdate',
        method: 'Hermes runs in a Docker container here',
        command: 'docker compose pull',
      })
    else assert.match((ended[0][0].end as { reason: string }).reason, /changed/)
  }
})

test('a list shows each version it can read, says which it cannot, and drops one from an earlier account', async () => {
  let grant = 'one'
  const answers: Record<string, [object | number, object | number]> = {
    a: [404, { current_version: '1.0.7', behind: 3 }],
    b: [{ version: '1.0.2' }, 404],
    c: [404, 404],
    d: [500, 500],
  }
  let during = () => {}
  const center = new HermesUpdates({
    http: (id) => async (q) => {
      during()
      const body = answers[id][q.path === '/api/status' ? 0 : 1]
      if (typeof body === 'number') throw new GatewayHttpError(body, 'private')
      return { ...body }
    },
    about: () => ({ name: 'Studio', address: 'studio.example.com' }),
    gateways: () => Object.keys(answers),
    locked: () => false,
    grant: () => grant,
    botName: (_, profile) => profile,
    changed: () => {},
    ended: () => {},
  })
  const { versions } = await center.request({ action: 'versions', gateways: Object.keys(answers) })
  assert.deepEqual(
    [versions.a.version, versions.a.available, versions.b.version, versions.c],
    ['1.0.7', true, '1.0.2', undefined],
  )
  assert.ok(versions.d.problem)
  assert.doesNotMatch(JSON.stringify(versions), /private/)
  // One that stops answering keeps what it last reported.
  answers.b = [500, 500]
  assert.equal((await center.request({ action: 'versions', gateways: ['b'] })).versions.b.version, '1.0.2')
  grant = 'two'
  assert.deepEqual(center.answer().versions, {})
  during = () => (grant = 'three')
  assert.deepEqual((await center.request({ action: 'versions', gateways: ['a'] })).versions, {})
})

test('an update Hermes stopped over saved chats says that, whatever else the run reports', async () => {
  for (const [status, summary] of [
    [undefined, { outcome: 'refused' }],
    [{ outcome: 'refused', user_action: 'Run hermes update' }, { outcome: 'refused' }],
  ] as const) {
    for (const [action_id, stop_class, reason] of [
      ['update-0001', 'incompatible_saved_state', /cannot read some of your saved chats/],
      ['update-0001', 'state_compat_unverified', /could not check your saved chats/],
      // Another run's receipt explains nothing about this one.
      ['update-0002', 'incompatible_saved_state', /No room|Run hermes update/],
    ] as const) {
      const studio = gateway()
      studio.state.fail = true
      const http: GatewayHttp = async (q) => {
        if (q.path === '/api/hermes/update/receipt') return { summary, receipt: { action_id, stop_class } }
        const answer = await studio.http(q)
        return q.path.endsWith('/hermes-update/status') && status ? { ...answer, receipt: status } : answer
      }
      const { center, ended, done } = updates({ ...studio, http })
      await center.request({ action: 'check', gateway: 'studio' }, 1)
      await center.request({ action: 'start', gateway: 'studio' }, 1)
      await done()
      const { end } = ended[0][0]
      assert.equal(end?.kind, 'failed')
      assert.match((end as { reason: string }).reason, reason)
    }
  }
})
