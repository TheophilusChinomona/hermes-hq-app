import assert from 'node:assert/strict'
import test from 'node:test'
import { execFileSync } from 'node:child_process'
import { remoteJob } from '../electron/remoteJobs'
import { GatewayHttpError, type GatewayHttp, type HttpRequest } from '../electron/gatewayHttp'
import { workingJobs } from '../electron/jobs'
import {
  atHour,
  choosePreset,
  cleanSchedule,
  hostClock,
  nextCronRun,
  presetOf,
  recurrence,
  resultFirst,
  retype,
  scheduleWords,
  skipNote,
  suggestedName,
  whenWords,
} from '../src/shared/jobSchedule'
import { pickPlace, placeTicked } from '../src/shared/jobDelivery'
import { jobDraft, jobSchedule, readJobWords } from '../src/shared/workCapture'
import { jobAttention, jobRunning, revisionOf, runOut } from '../src/shared/jobAttention'
import { jobIssue } from '../src/shared/jobs'

const plain = (text: string) => text.replace(/ /g, ' ')

test('the words at the end of a job say when it runs', () => {
  const read = (text: string) => recurrence('Water the plants ' + text)?.schedule
  for (const [words, line] of [
    ['daily', '0 9 * * *'],
    ['every morning', '0 9 * * *'],
    ['every afternoon', '0 15 * * *'],
    ['every evening', '0 20 * * *'],
    ['every night at 9:30', '30 21 * * *'],
    ['every evening at 12', '0 12 * * *'],
    ['hourly', '0 * * * *'],
    ['every hour.', '0 * * * *'],
    ['every 15 minutes', '*/15 * * * *'],
    ['weekly', '0 9 * * 1'],
    ['every week at 7 pm', '0 19 * * 1'],
    ['monthly', '0 9 1 * *'],
    ['every month at 8:05 a.m.', '5 8 1 * *'],
    ['weekends', '0 9 * * 0,6'],
    ['every weekday at 7', '0 7 * * 1-5'],
    ['Every Thursday at 14:20', '20 14 * * 4'],
  ])
    assert.equal(read(words), line, words)
  for (const words of [
    'hourly at 5',
    'daily at 25',
    'daily at 13 pm',
    'daily at 9:75',
    'every 20 minutes',
    'every day unless it rains',
  ])
    assert.equal(read(words), undefined, words)
  assert.equal(recurrence('every day'), undefined)
  assert.equal(recurrence('Water the plants, every evening')?.prompt, 'Water the plants')
  for (const words of [
    'Back up daily at 13 pm.',
    'Check in daily at 9 and send it',
    'Daily at 13 pm, check in',
    'Daily at 9 p.m, check in',
  ])
    assert.deepEqual([jobDraft(words).prompt, jobDraft(words).schedule], [words, ''], words)
  // The words may also come first, as they could before.
  assert.deepEqual(
    [jobDraft('Every Monday at 12 pm, recap').schedule, jobDraft('Every Monday at 12 pm, recap').prompt],
    ['0 12 * * 1', 'recap'],
  )
})

test('the schedule menu sets, keeps or clears a schedule, and typing on keeps the choice', () => {
  assert.equal(choosePreset('Weekly', '30 7 * * *'), '30 7 * * 1')
  assert.equal(choosePreset('Monthly', '15 18 * * 3'), '15 18 1 * *')
  assert.equal(choosePreset('Every 15 minutes', '15 18 * * 3'), '*/15 * * * *')
  assert.equal(choosePreset('Daily'), '0 9 * * *')
  assert.deepEqual(
    ['0 9 * * 1-5', '0 9 * * 0,6', '5 * * * *', '*/15 * * * *', 'every 2h'].map((line) => presetOf(line)),
    ['Weekdays', 'Weekly', 'Hourly', 'Every 15 minutes', undefined],
  )
  assert.equal(atHour('30 7 * * 2', 17), '0 17 * * 2')
  assert.equal(atHour('5 * * * *', 17), '5 * * * *')
  const typed = { text: 'Water the plants daily' }
  assert.equal(jobSchedule(typed), '0 9 * * *')
  const kept = { ...typed, keep: true }
  assert.deepEqual([jobDraft(kept).prompt, jobDraft(kept).schedule], ['Water the plants daily', ''])
  const chosen = { text: 'Water the plants', chosen: '0 6 * * *' }
  assert.equal(jobDraft(retype(chosen, 'Water the big plants', readJobWords)).schedule, '0 6 * * *')
  assert.equal(jobSchedule(retype(chosen, 'Water the plants weekly', readJobWords)), '0 9 * * 1')
  assert.deepEqual(retype(kept, '  ', readJobWords), { text: '  ' })
})

test('a schedule is said plainly, with the runs short months skip', () => {
  const say = (line: string) => plain(scheduleWords(line, 'en-US'))
  for (const [line, words] of [
    ['0 9 * * *', 'Every day at 9:00 AM'],
    ['30 18 * * 1-5', 'Weekdays at 6:30 PM'],
    ['0 9 * * 0,6', 'Weekends at 9:00 AM'],
    ['0 9 * * 3', 'Every Wednesday at 9:00 AM'],
    ['0 9 * * 0,1,3', 'Every Mon, Wed and Sun at 9:00 AM'],
    ['5 0 31 * *', 'Monthly on day 31 at 12:05 AM'],
    ['0 * * * *', 'At the top of every hour'],
    ['5 * * * *', 'Every hour at :05'],
    ['*/15 * * * *', 'Every 15 minutes'],
    ['every 90m', 'Every 90 minutes'],
    ['2028-06-04T09:00:00', 'Once on Sun, Jun 4 at 9:00 AM'],
    ['0 8-10 * * *', 'Every hour, on the hour, 8:00 AM–10:59 AM'],
    ['0 9 1 6 *', ''],
    ['0 */2 * * *', 'Every 2 hours at :00'],
    ['whenever', ''],
  ])
    assert.equal(say(line), words, line)
  assert.equal(skipNote('0 9 31 * *'), 'Months without day 31 skip this run.')
  assert.equal(skipNote('0 9 28 * *'), '')
  assert.equal(cleanSchedule(' “0 9 * * 1–5” '), '"0 9 * * 1-5"')
})

test('the next run is worked out on the gateway’s clock and said on yours', () => {
  const now = Date.parse('2026-12-20T18:00:00Z') // A Sunday.
  const next = (line: string, clock = {}, at = now) => {
    const run = nextCronRun(line, clock, at)
    return run && new Date(run).toISOString()
  }
  assert.equal(next('0 9 * * *', { offset: 0 }), '2026-12-21T09:00:00.000Z')
  assert.equal(next('0 20 * * *', { offset: 60 }), '2026-12-20T19:00:00.000Z')
  assert.equal(next('0 9 * * 1-5', { offset: -360 }), '2026-12-21T15:00:00.000Z')
  assert.equal(next('0 9 31 2 *', { offset: 0 }), undefined)
  assert.equal(next('0 9 13 * 5', { offset: 0 }), '2026-12-25T09:00:00.000Z')
  assert.equal(next('*/15 18 * * 7', { offset: 0 }), '2026-12-20T18:15:00.000Z')
  // A named zone follows its own clock changes.
  assert.equal(
    next('0 9 * * *', { zone: 'America/Chicago' }, Date.parse('2027-03-13T18:00:00Z')),
    '2027-03-14T14:00:00.000Z',
  )
  for (const line of ['every 2h', '60 9 * * *', '0 9 * *', '0 9 * * MON'])
    assert.equal(next(line, { offset: 0 }), undefined)

  assert.deepEqual(hostClock([null, '2026-12-21T09:00:00+01:00'], undefined, now, 'UTC'), { offset: 60 })
  assert.deepEqual(hostClock(['2026-07-21T09:00:00+02:00'], undefined, now, 'Europe/Paris'), {
    zone: 'Europe/Paris',
  })
  assert.deepEqual(hostClock([], undefined, now, 'UTC'), { zone: 'UTC' })
  assert.deepEqual(hostClock(['2026-12-21T09:00:00Z'], 'Asia/Tokyo', now, 'UTC'), { zone: 'Asia/Tokyo' })
  assert.deepEqual(hostClock(['2026-12-21T09:00:00Z'], 'Nowhere/Else', now, 'UTC'), { zone: 'UTC' })

  const say = (at: string) => plain(whenWords(Date.parse(at), { language: 'en-US', timezone: 'UTC', now }))
  assert.deepEqual(
    [
      say('2026-12-20T20:00:00Z'),
      say('2026-12-21T09:00:00Z'),
      say('2026-12-23T09:00:00Z'),
      say('2027-02-01T09:00:00Z'),
    ],
    ['Today at 8:00 PM', 'Tomorrow at 9:00 AM', 'Wed at 9:00 AM', 'Feb 1, 2027 at 9:00 AM'],
  )
})

test('a job without a name takes one from its instructions, and results come first', () => {
  assert.equal(
    suggestedName('  Check the shelves\n\nand list what is low, then order whatever runs out first  '),
    'Check the shelves and list what is low, then order',
  )
  assert.equal(suggestedName(' \n '), '')
  const saved = '# Run\n\n## Prompt\nCheck\n\n## Response\nAll full\n'
  assert.equal(resultFirst(saved), '# Run\n\n## Response\nAll full\n\n## Prompt\nCheck\n')
  assert.equal(
    resultFirst('# Run\n\n## Response\nAll full\n\n## Prompt\nCheck'),
    '# Run\n\n## Response\nAll full\n\n## Prompt\nCheck',
  )
  assert.equal(resultFirst('Just words'), 'Just words')
})

test('several places can be ticked, and keeping the output only stands alone', () => {
  assert.equal(pickPlace('local', 'telegram'), 'telegram')
  assert.equal(pickPlace('telegram', 'inbox'), 'telegram,inbox')
  assert.equal(pickPlace(' telegram, inbox ', 'telegram'), 'inbox')
  assert.equal(pickPlace('telegram,studio:42', 'inbox'), 'telegram,studio:42,inbox')
  assert.equal(pickPlace('inbox', 'inbox'), 'local')
  assert.equal(pickPlace('inbox,telegram', 'local'), 'local')
  assert.deepEqual(
    [
      placeTicked('local,telegram', 'local'),
      placeTicked('', 'local'),
      placeTicked('local,telegram', 'telegram'),
    ],
    [false, true, true],
  )
})

test('a run that is out shows as running, and a dismissed problem can come back', () => {
  const job = { job_id: 'shelf', enabled: true, state: 'scheduled', last_run_at: '2026-12-01T09:00:00Z' }
  assert.equal(jobRunning(job), false)
  assert.equal(
    jobRunning({ ...job, latest_run_status: 'running', latest_run_claimed_at: '2026-12-02T09:00:00Z' }),
    true,
  )
  assert.equal(
    jobRunning({ ...job, latest_run_status: 'running', latest_run_claimed_at: '2026-11-02T09:00:00Z' }),
    false,
  )
  assert.equal(jobRunning({ ...job, bot_working: true }), true)
  // A paused or finished job can be run by hand, or from another device.
  const out = { latest_run_status: 'claimed', latest_run_claimed_at: '2026-12-02T09:00:00Z' }
  for (const more of [
    { enabled: false, state: 'paused' },
    { enabled: false, state: 'completed' },
  ]) {
    assert.equal(jobRunning({ ...job, ...more, bot_working: true }), true)
    assert.equal(jobRunning({ ...job, ...more, ...out }), true)
    assert.equal(jobRunning({ ...job, ...more }), false)
  }
  // The Bot still working on the last result doesn't stop another run.
  assert.deepEqual([runOut({ ...job, bot_working: true }), runOut({ ...job, ...out })], [false, true])
  assert.equal(jobRunning({ ...job, running: true }), true)
  const failed = { ...job, last_status: 'error', last_error: 'No answer' }
  assert.equal(jobAttention(failed, 0).dismissed, false)
  assert.equal(jobAttention(failed, 0, revisionOf(failed, jobIssue(failed, 0))).dismissed, true)
  assert.equal(jobAttention(job, 0).dismissed, false)
})

test('a finished job runs again only when asked, and places without a home are named', async () => {
  const writes: HttpRequest[] = []
  const job = {
    profile: 'default',
    id: 'once',
    name: 'Send the labels',
    schedule: { run_at: '2026-12-01T09:00:00' },
    state: 'completed',
    enabled: false,
  }
  const http: GatewayHttp = async (request) => {
    if (request.method) {
      writes.push(request)
      return job
    }
    if (request.path.endsWith('/delivery-targets'))
      return {
        targets: [
          { id: 'telegram', name: 'Telegram', home_target_set: true },
          { id: 'bot-chat:ivy', name: 'Bot Chat (ivy)', home_target_set: true },
          { id: 'discord', name: 'Discord', home_target_set: false },
          { id: '../x', home_target_set: true },
        ],
      }
    return { items: [job] }
  }
  const run = (more: object = {}) =>
    remoteJob({ profile: 'default', id: 'once', action: 'run', ...more }, http)
  await assert.rejects(run(), /finished/)
  await assert.rejects(run({ again: 'yes' }), /finished/)
  assert.equal(writes.length, 0)
  await run({ again: true })
  // It is started once and its schedule is not paused.
  assert.deepEqual(
    writes.map((w) => w.path),
    ['/api/cron/jobs/once/trigger'],
  )
  const catalog = await remoteJob({ profile: 'default', action: 'catalog' }, http)
  assert.deepEqual(catalog.targets, [
    ['telegram', 'Telegram'],
    ['bot-chat:ivy', 'Bot Chat (ivy)'],
  ])
  assert.deepEqual(catalog.needsHome, [['discord', 'Discord']])
})

test('on this Mac a finished job is started again without being paused after it', () => {
  const script = `
import json, runpy
m = runpy.run_path('electron/jobs.py')
calls = []
class Store:
    def _ask_gateway_cron_checked(self, profile, home, verb, body):
        calls.append(body)
        return ((200, {'claimed': True, 'job_id': body['job_id']}), True)
    def _call_cron_for_profile(self, *args):
        raise AssertionError('A finished job has nothing to restore.')
print(json.dumps([m['run_once'](Store(), 'default', '/tmp', {'id': 'once', 'enabled': False, 'state': 'completed'}, True), calls]))
`
  const [result, calls] = JSON.parse(execFileSync('python3', ['-c', script], { encoding: 'utf8' }))
  assert.deepEqual(result, { id: 'once', dispatch: 'claimed' })
  assert.equal(calls[0].force, true)
})

test('the add-on says which results a Bot is still working on', async () => {
  let answer: unknown = {
    jobs: [
      { profile: 'ivy', id: 'shelf', status: 'running' },
      { id: 'labels' },
      { profile: '../x', id: 'a' },
      { profile: 'ivy' },
      7,
    ],
  }
  const asked: HttpRequest[] = []
  const http: GatewayHttp = async (request) => {
    asked.push(request)
    if (answer instanceof Error) throw answer
    return answer as Record<string, unknown>
  }
  assert.deepEqual(await workingJobs(http), {
    working: [
      { profile: 'ivy', id: 'shelf' },
      { profile: 'default', id: 'labels' },
    ],
  })
  assert.equal(asked[0].path, '/api/plugins/hermes-hq-push/cron/working')
  answer = { jobs: 'none' }
  assert.deepEqual(await workingJobs(http), { working: [] })
  // An add-on too old to say is not asked again. Any other trouble is.
  answer = new GatewayHttpError(404)
  assert.deepEqual(await workingJobs(http), {})
  answer = new GatewayHttpError(500)
  await assert.rejects(workingJobs(http))
})
