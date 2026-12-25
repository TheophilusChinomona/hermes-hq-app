import { shortcutKey, shortcutTarget, type ShortcutChoice, type ShortcutRequest } from './shared/macShortcuts'
import { canOpenAgent, canOpenWork, isOpenClaw } from './shared/availability'
import { uiText } from './shared/localization'
import { get } from './store'
import { millis } from './shared/identity'

// The same profile-specific scheduler supplies the picker and the trigger.
// Only the opaque revision enters Shortcuts, never the prompt or script.
async function jobs(profile: string) {
  return (await window.hq.call('jobDetails', { action: 'choices', profile })).choices ?? []
}
function jobKey(q: ShortcutRequest, profile: string, job: { id: string; revision: string }) {
  return shortcutKey(q, 'job', profile, JSON.stringify([job.id, job.revision]))
}
export async function jobChoices(
  q: ShortcutRequest,
  profile: string,
  detail: string,
): Promise<ShortcutChoice[]> {
  if (!canOpenWork(get().host, 'jobs')) return []
  return (await jobs(profile)).map((job) => ({ id: jobKey(q, profile, job), name: job.name, detail }))
}

/** OpenClaw lists every agent's jobs at once, and runs one without touching its schedule. */
export async function clawJobChoices(
  q: ShortcutRequest,
  bots: { id: string; name: string }[],
  gateway: string,
): Promise<ShortcutChoice[]> {
  if (!bots.length || !canOpenAgent(get().host, 'system', 'jobs')) return []
  const { choices = [] } = await window.hq.call('clawJob', { action: 'choices', profile: bots[0].id })
  return choices.flatMap(({ id, profile, name }) => {
    const bot = bots.find((row) => row.id === profile)
    return bot ? [{ id: shortcutKey(q, 'job', profile, id), name, detail: gateway + ' · ' + bot.name }] : []
  })
}
const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal.addEventListener('abort', done, { once: true })
  })
async function runClawJob(q: ShortcutRequest, check: (profile?: string) => void, signal: AbortSignal) {
  const { profile, id } = shortcutTarget(q, 'job', q.args.job)
  check(profile)
  const wait = q.args.wait === true
  const run = await window.hq.call('clawJob', { action: 'run', profile, id, wait })
  if (!wait) return {}
  const later = Error(
    uiText('“{name}” started. Check Run History in HQ for the result.').replace(
      '{name}',
      () => run.name || id,
    ),
  )
  const started = run.started ?? Date.now()
  const end = Math.min(q.expires - 3500, Date.now() + 110000)
  while (run.readable && Date.now() < end) {
    check(profile)
    const { runs } = await window.hq.call('clawJob', { action: 'runs', profile, id }).catch(() => {
      throw later
    })
    // Never return an unrelated result when two runs overlap.
    const fresh = (runs ?? []).filter((row) =>
      run.runId ? row.runId === run.runId : !run.seen?.includes(row.key) && row.started >= started - 2000,
    )
    if (fresh.length > 1) throw later
    if (fresh[0] && !fresh[0].active) {
      check(profile)
      return { text: fresh[0].text }
    }
    await pause(2500, signal)
  }
  throw later
}

export async function runShortcutJob(
  q: ShortcutRequest,
  check: (profile?: string) => void,
  signal: AbortSignal,
) {
  if (isOpenClaw(get().host)) return runClawJob(q, check, signal)
  const { profile } = shortcutTarget(q, 'job', q.args.job)
  check(profile)
  if (!canOpenWork(get().host, 'jobs')) throw Error('Open the gateway that owns this job.')
  const selected = (await jobs(profile)).filter((job) => jobKey(q, profile, job) === q.args.job)
  if (selected.length !== 1) throw Error('This schedule changed. Choose the job again.')
  const { id, revision: expected } = selected[0]
  const runs = async () => (await window.hq.call('jobDetails', { profile, id, action: 'runs' })).runs ?? []
  const wait = q.args.wait === true
  const seen = new Set(wait ? (await runs()).map((r) => r.id) : [])
  check(profile)
  const started = Date.now()
  await window.hq.call('jobDetails', { profile, id, action: 'run', expected })
  if (!wait) return {}
  const end = Math.min(q.expires - 3500, started + 110000)
  while (Date.now() < end) {
    check(profile)
    const latest = await runs().catch(() => {
      throw Error('The run was queued. Open Jobs to check its result.')
    })
    const newRuns = latest.filter((r) => !seen.has(r.id) && millis(r.started) >= started - 2000)
    // Never return an unrelated result when two executions overlap.
    if (newRuns.length > 1) throw Error('Several runs started. Check the results in Jobs.')
    const run = newRuns[0]
    if (run && run.state.toLowerCase() !== 'running') {
      check(profile)
      if (run.output) {
        const { output } = await window.hq.call('jobDetails', { action: 'output', id, profile, run: run.id })
        check(profile)
        if (output) return { text: output }
      }
      if (run.session) {
        const result = await window.hq
          .call('history', { profile, sid: run.id, cursor: '' })
          .catch(() => undefined)
        const answer = result?.rows.findLast((row) => row.role === 'assistant' && row.text.trim())
        check(profile)
        if (answer) return { text: answer.text }
      }
      return { text: run.preview || run.state }
    }
    await pause(2500, signal)
  }
  return {}
}
