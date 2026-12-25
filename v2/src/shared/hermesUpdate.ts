// How a Hermes update is followed, on any gateway. These rules match the iPhone app's
// HermesUpdateFlow: where the update's own log says it is, how status answers become steps,
// and an ending that only says "Updated" once the gateway reports a different version.
import { record, string } from './identity'

export type UpdateStepId = 'check' | 'drain' | 'install' | 'restart' | 'confirm'
export type UpdateStepState = 'waiting' | 'active' | 'done' | 'skipped' | 'failed'
export type UpdateStep = { id: UpdateStepId; state: UpdateStepState; started?: number; finished?: number }
export const updateSteps: UpdateStepId[] = ['check', 'drain', 'install', 'restart', 'confirm']
export const stepTitles: Record<UpdateStepId, string> = {
  check: 'Check',
  drain: 'Wait for Bots',
  install: 'Install',
  restart: 'Restart',
  confirm: 'Confirm',
}
export const stepPlans: Partial<Record<UpdateStepId, string>> = {
  drain: 'Bots finish the replies they’re working on first. This can take a while.',
  restart: 'Replies pause for a minute or two.',
}
export type UpdateCommit = { sha: string; summary: string }
export type UpdateReceipt = {
  outcome: string
  preSha?: string
  postSha?: string
  version?: string
  owed?: string
  /** Why Hermes stopped before it changed anything. */
  stop?: string
}
export type UpdateEnd =
  | { kind: 'updated'; version: string }
  | { kind: 'upToDate'; version?: string }
  | { kind: 'cantUpdate'; method: string; command?: string }
  | { kind: 'unchanged'; version?: string }
  | { kind: 'unconfirmed' }
  | { kind: 'cancelled' }
  | { kind: 'failed'; reason: string; checking?: boolean }
/** One update of one gateway. Kept by the main process, so it goes on when a window or sheet closes. */
export type HermesUpdateRun = {
  gateway: string
  name: string
  address: string
  /** Changes every time an update of this gateway is started over. */
  serial: number
  phase: 'checking' | 'asking' | 'working' | 'ended'
  from?: string
  to?: string
  commits: UpdateCommit[]
  steps: UpdateStep[]
  /** The Bots it is waiting for, by name, and when Hermes stops waiting. */
  drain?: { names: string[]; until?: number }
  /** A sentence with its values, so each window can show it in its own language. */
  note?: { key: string; values: string[] }
  end?: UpdateEnd
  lines: string[]
  work: string[]
  workCount: number
  /** The exact work on screen. Stopping it is refused once it changes. */
  workRevision?: string
  channel?: string
  selectable: boolean
  changing?: boolean
  error?: string
  canCancel: boolean
  canForce: boolean
  cancelling: boolean
  started?: number
}
export type GatewayVersion = {
  version?: string
  available: boolean
  target?: string
  locked?: boolean
  /** Its version could not be read. */
  problem?: string
}
export type HermesUpdateRequest =
  | { action: 'list' }
  | { action: 'versions'; gateways: string[] }
  | { action: 'check' | 'attach' | 'start' | 'cancel' | 'dismiss' | 'show' | 'hide'; gateway: string }
  | { action: 'force'; gateway: string; revision: string }
  | { action: 'channel'; gateway: string; channel: string }
export type HermesUpdateAnswer = {
  runs: HermesUpdateRun[]
  versions: Record<string, GatewayVersion>
  /** The gateway of the window that asked. */
  own?: string
}

const clean = (value: string) => value.trim()

// MARK: Versions

/** "v0.22.5", "Hermes 0.22.5" and "0.22.5" are the same version. */
export function normalVersion(version: string) {
  let text = version.trim().toLowerCase()
  if (text.startsWith('hermes ')) text = text.slice(7)
  if (text.startsWith('v')) text = text.slice(1)
  return text
}
export const sameVersion = (a: string, b: string) => normalVersion(a) === normalVersion(b)
/** "0.22.5 → 0.23.0". Either side can be missing. */
export function versionChange(from?: string, to?: string) {
  const a = from && normalVersion(from)
  const b = to && normalVersion(to)
  if (a && b && a !== b) return a + ' → ' + b
  if (a) return a
  return b ? '→ ' + b : undefined
}

// MARK: The check

/** What an install method, or a refusal's code, means. Nothing for one that updates in place. */
export function installMethod(code?: string) {
  switch ((code ?? '').toLowerCase()) {
    case 'docker':
    case 'image-marker':
    case 'image-marker-invalid':
    case 'docker_update_unsupported':
      return 'Hermes runs in a Docker container here'
    case 'apt':
    case 'apt_update_required':
      return 'Hermes was installed with the system’s package manager (APT)'
    case 'nix':
    case 'nixos':
    case 'nix_update_unsupported':
      return 'Hermes was installed with Nix'
    case 'commit-build':
    case 'desktop-app':
      return 'Hermes here is a fixed build that came with an app'
    case 'managed-runtime':
    case 'dashboard_update_managed_externally':
      return 'Hermes here is updated by whatever runs it'
    case 'update_not_in_place':
      return 'Hermes here wasn’t installed in a way it can update itself'
  }
}
export const notInPlace = 'Hermes here wasn’t installed in a way it can update itself'

/** The commits an update brings, newest first as Hermes lists them. */
export function updateCommits(value: unknown, wash: (text: string) => string = clean): UpdateCommit[] {
  if (!Array.isArray(value)) return []
  return value.slice(0, 500).flatMap((item) => {
    const row = record(item)
    const summary = wash(string(row.summary).trim())
    return summary ? [{ sha: string(row.sha).slice(0, 64), summary }] : []
  })
}

// MARK: The log's words

export type UpdateDrain = { profiles: string[]; budget: number; left?: number; units?: number; over: boolean }
/** A gateway's label in the log names its profile: "ai.hermes.gateway-otto" is otto. */
export function drainProfile(label: string) {
  const name = label.trim().replace(/\.(service|plist)$/, '')
  for (const prefix of ['ai.hermes.gateway', 'hermes-gateway']) {
    if (!name.startsWith(prefix)) continue
    const rest = name.slice(prefix.length)
    if (!rest) return 'default'
    if ('-@.'.includes(rest[0])) return rest.slice(1) || 'default'
  }
}
function drainDetailLine(line: string) {
  const text = line.trim()
  return (
    !text ||
    text.startsWith('•') ||
    text.includes('still draining') ||
    text.startsWith('waiting on ') ||
    text.startsWith('finish or kill') ||
    text.includes('draining (up to') ||
    text.includes('for in-flight turns on')
  )
}
const merge = (a: string[], b: string[]) => [...new Set([...a, ...b])]
export function updateDrain(lines: string[]): UpdateDrain | undefined {
  let drain: UpdateDrain | undefined
  let last = -1
  lines.forEach((line, index) => {
    const pause = /Waiting up to (\d+)s for in-flight turns on (.+?) to finish/.exec(line)
    const fleet = pause ? null : /→ (\S+): draining \(up to (\d+)s\)/.exec(line)
    if (pause) {
      const profiles = pause[2]
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => drainProfile(s) ?? s)
      drain = {
        profiles: merge(drain && !drain.over ? drain.profiles : [], profiles),
        budget: Number(pause[1]),
        over: false,
      }
    } else if (fleet) {
      const name = drainProfile(fleet[1]) ?? fleet[1]
      const budget = Number(fleet[2])
      drain =
        drain && !drain.over
          ? { ...drain, profiles: merge(drain.profiles, [name]), budget: Math.max(drain.budget, budget) }
          : { profiles: [name], budget, over: false }
    } else {
      const left = drain && /still draining\D+(\d+)s left/.exec(line)
      const units = drain && /waiting on (\d+) active work unit/.exec(line)
      if (left) drain!.left = Number(left[1])
      else if (units) drain!.units = Number(units[1])
      else return
    }
    last = index
  })
  if (drain && lines.slice(last + 1).some((line) => !drainDetailLine(line))) drain.over = true
  return drain
}
const installSigns = [
  '⏸ Paused',
  'Restoring local changes',
  'Preparing Node',
  'Building the',
  'Syncing bundled skills',
  'Checking configuration',
  'stale __pycache__',
  'Installing',
  'dependencies',
  'Refreshed installer',
  'Updating config format',
  'Model catalog cache',
]
const restartSigns = [
  'Restarted paused gateway',
  'Restarting gateway',
  'Restarted ',
  '⟲ Stopping',
  '=== hermes-update completed',
  'Update complete!',
  'Fleet version check',
  'Handed gateway profile',
]
const stages: UpdateStepId[] = ['check', 'drain', 'install', 'restart', 'confirm']
const further = (a: UpdateStepId, b: UpdateStepId) => (stages.indexOf(a) >= stages.indexOf(b) ? a : b)
const reached = (a: UpdateStepId, b: UpdateStepId) => stages.indexOf(a) >= stages.indexOf(b)
/** The furthest step the log shows. */
export function updateStage(lines: string[]): UpdateStepId {
  const drain = updateDrain(lines)
  let stage: UpdateStepId = drain ? (drain.over ? 'install' : 'drain') : 'check'
  for (const line of lines) {
    if (restartSigns.some((sign) => line.includes(sign))) stage = further(stage, 'restart')
    else if (installSigns.some((sign) => line.includes(sign))) stage = further(stage, 'install')
  }
  return stage
}
/** "✓ Update complete! (v0.22.2 → v0.22.5)". */
export function completedVersion(lines: string[]) {
  for (const line of [...lines].reverse()) {
    const match = /Update complete!\s*\(v?([^\s)]+)\s*→\s*v?([^\s)]+)\)/.exec(line)
    if (match) return match[2]
  }
}
/** Why it failed, in Hermes's words: its last ✗ line, else its last line. */
export function updateFailure(lines: string[]) {
  const said = lines.map((line) => line.trim()).filter((line) => line && !line.startsWith('==='))
  const cross = said.findLast((line) => /^(✗|✘|Error)/.test(line))
  return cross ? cross.replace(/^[✗✘ ]+/, '') : said.at(-1)
}

// MARK: Steps from status answers

export type UpdateStatus = {
  running: boolean
  code?: number
  lines: string[]
  receipt?: UpdateReceipt
  waiting: boolean
  remaining?: number
  canCancel: boolean
  cancelling: boolean
  cancelled: boolean
}
export type UpdateProgress = {
  stage: UpdateStepId
  drain?: UpdateDrain
  deadline?: number
  /** A read went unanswered after the install began, so the gateway went down to restart. */
  gap: boolean
  code?: number
  finished: boolean
  cancelled: boolean
  receipt?: UpdateReceipt
  lines: string[]
}
export const newProgress = (): UpdateProgress => ({
  stage: 'check',
  gap: false,
  finished: false,
  cancelled: false,
  lines: [],
})
export const receiptFailed = (receipt?: UpdateReceipt) =>
  /^(failed|interrupted)$/.test(receipt?.outcome ?? '')
const receiptSucceeded = (receipt?: UpdateReceipt) =>
  /^(success|succeeded|updated|partial)$/.test(receipt?.outcome ?? '')

export function readProgress(old: UpdateProgress, status: UpdateStatus, now = Date.now()): UpdateProgress {
  const next: UpdateProgress = { ...old, cancelled: old.cancelled || status.cancelled }
  if (status.lines.length) next.lines = status.lines
  if (status.receipt) next.receipt = status.receipt
  let stage = updateStage(next.lines)
  if (status.waiting) stage = further(stage, 'drain')
  const found = updateDrain(next.lines)
  if (found) {
    const same =
      old.drain?.budget === found.budget && old.drain.profiles.join('\n') === found.profiles.join('\n')
    if (!same) next.deadline = now + found.budget * 1000
    if (found.left !== undefined && found.left !== old.drain?.left) next.deadline = now + found.left * 1000
    next.drain = found
  }
  if (status.remaining !== undefined) next.deadline = now + Math.max(0, status.remaining) * 1000
  // Back after a gap the install had started: the restart happened.
  if (old.gap && (reached(stage, 'install') || reached(old.stage, 'install')))
    stage = further(stage, 'restart')
  const settled = !!status.receipt?.outcome && status.receipt.outcome !== 'running'
  if (!status.running && (status.code !== undefined || status.cancelled || settled)) {
    next.finished = true
    next.code = status.code ?? (status.cancelled ? 1 : receiptSucceeded(status.receipt) ? 0 : 1)
    // A failed run stays on the step it stopped on.
    if (next.code === 0 && !status.cancelled && !receiptFailed(next.receipt)) stage = 'confirm'
  }
  next.stage = further(old.stage, stage)
  return next
}
export const unanswered = (old: UpdateProgress): UpdateProgress =>
  reached(old.stage, 'install') || old.drain?.over ? { ...old, gap: true } : old

export function progressState(p: UpdateProgress, step: UpdateStepId, waiting = false): UpdateStepState {
  if (step === 'drain' && !p.drain && !waiting && reached(p.stage, 'install')) return 'skipped'
  if (step === 'confirm') return p.finished ? 'active' : 'waiting'
  if (step === 'check' || (p.stage !== step && reached(p.stage, step))) return 'done'
  return p.stage === step ? 'active' : 'waiting'
}

// MARK: Words

type Translate = (key: string) => string
export function nameList(names: string[], say: Translate = (key) => key) {
  return names.length < 2
    ? (names[0] ?? '')
    : fillWords(say('%1$@ and %2$@'), names.slice(0, -1).join(', '), names.at(-1)!)
}
/** "32 min", "1 hr 5 min", "under a minute". */
export function waitWords(seconds: number, say: Translate = (key) => key) {
  const total = Math.ceil(seconds / 60)
  if (total < 1) return say('under a minute')
  if (total < 60) return fillWords(say('%@ min'), String(total))
  const hours = Math.floor(total / 60)
  const rest = total % 60
  return rest
    ? fillWords(say('%1$@ hr %2$@ min'), String(hours), String(rest))
    : fillWords(say('%@ hr'), String(hours))
}
/** What is happening in the step under way, or what a waiting step will do. */
export function stepDetail(
  run: HermesUpdateRun,
  step: UpdateStep,
  say: (key: string) => string,
  now = Date.now(),
) {
  if (step.state === 'skipped') return say(step.id === 'drain' ? 'No Bots were busy' : 'Not needed')
  if (run.phase === 'asking')
    return step.state === 'waiting' && stepPlans[step.id] ? say(stepPlans[step.id]!) : undefined
  if (step.state !== 'active') return
  if (step.id === 'install') return say('Installing the new Hermes')
  if (step.id === 'restart') return fillWords(say('Waiting for %@ to come back'), run.name)
  if (step.id === 'confirm') return fillWords(say('Reading %@’s version'), run.name)
  if (step.id !== 'drain' || !run.drain) return
  const { names, until } = run.drain
  const line = names.length
    ? fillWords(say('Finishing replies on %@'), nameList(names, say))
    : say('Finishing replies')
  return until === undefined
    ? line
    : line + ' · ' + fillWords(say('up to %@'), waitWords(Math.max(0, until - now) / 1000, say))
}
/** Fills %@, or %1$@ and %2$@, without reading replacement patterns in a name. */
export function fillWords(text: string, ...values: string[]) {
  return text.replace(/%(?:(\d)\$)?@/g, (_, n?: string) => values[n ? Number(n) - 1 : 0] ?? '')
}
/** "4:05", and past an hour "1:15:03". */
export function elapsedWords(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000))
  const pad = (n: number) => String(n).padStart(2, '0')
  const [hours, minutes, seconds] = [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60]
  return hours ? hours + ':' + pad(minutes) + ':' + pad(seconds) : minutes + ':' + pad(seconds)
}

// MARK: Endings

/** `after` is what the gateway reports now. Only a different version counts as an update. */
export function updateEnding(q: {
  code?: number
  receipt?: UpdateReceipt
  before?: string
  after?: string
  lines: string[]
  cancelled?: boolean
}): UpdateEnd {
  const { code, receipt, before, after, lines } = q
  if (after && before && !sameVersion(after, before)) return { kind: 'updated', version: after }
  if (q.cancelled) return { kind: 'cancelled' }
  const ok = receipt?.outcome ? receiptSucceeded(receipt) : code === 0
  if (ok) {
    if (!after) return { kind: 'unconfirmed' }
    if (before) return { kind: 'unchanged', version: after }
    // With no version from before, only the receipt can say the code moved and landed on this version.
    const moved = receipt?.preSha && receipt.postSha && receipt.preSha !== receipt.postSha
    return moved && receipt.version && sameVersion(receipt.version, after)
      ? { kind: 'updated', version: after }
      : { kind: 'unconfirmed' }
  }
  const reason =
    receipt?.stop ||
    receipt?.owed ||
    updateFailure(lines) ||
    (code === undefined ? '' : 'Hermes stopped with an error (exit ' + code + ').')
  return { kind: 'failed', reason: reason || 'The update didn’t finish.' }
}
/** Give up on a version that hasn't moved early only when Hermes said the update failed. */
export const stopsReading = (attempt: number, code?: number) =>
  code !== undefined && code !== 0 && attempt >= 3

/** Whoever cancelled an update, or has its sheet in front, already knows how it ended. */
export const updateAlert = (run: HermesUpdateRun, watched: boolean) =>
  run.end?.kind !== 'cancelled' && !watched

export function updateHeadline(run: HermesUpdateRun, say: (key: string) => string) {
  const fill = (key: string, value: string) => fillWords(say(key), value)
  if (run.phase === 'checking') return fill('Checking %@…', run.name)
  if (run.phase === 'asking') return fill('Update Hermes on %@', run.name)
  const end = run.end
  if (run.phase === 'working' || !end)
    return run.steps.find((step) => step.state === 'active')?.id === 'drain'
      ? say('Waiting for Bots…')
      : fill('Updating Hermes on %@…', run.name)
  switch (end.kind) {
    case 'updated':
      return fill('Updated to %@', normalVersion(end.version))
    case 'upToDate':
      return say('Hermes Is Up to Date')
    case 'cantUpdate':
      return fill('%@ Can’t Update Itself', run.name)
    case 'unchanged':
      return end.version ? fill('Still on %@', normalVersion(end.version)) : say('Version Unchanged')
    case 'unconfirmed':
      return say('Couldn’t Confirm the Version')
    case 'cancelled':
      return say('Update cancelled')
    case 'failed':
      return say(end.checking ? 'Couldn’t Check for Updates' : 'The Update Didn’t Finish')
  }
}
export function updateVersions(run: HermesUpdateRun) {
  const end = run.end
  if (run.phase === 'checking') return
  if (end?.kind === 'updated') return versionChange(run.from, end.version)
  if (end?.kind === 'upToDate') return end.version && normalVersion(end.version)
  if (end?.kind === 'unchanged') return (end.version ?? run.from) && normalVersion((end.version ?? run.from)!)
  return versionChange(run.from, run.to)
}
export function updateLine(run: HermesUpdateRun, say: (key: string) => string) {
  const fill = (key: string, ...values: string[]) => fillWords(say(key), ...values)
  const note = run.note && fill(run.note.key, ...run.note.values)
  if (run.phase === 'checking') return
  if (run.phase === 'asking')
    return (
      note ?? say('Bots finish the replies they’re working on, then Hermes installs the update and restarts.')
    )
  const end = run.end
  if (!end) return say('You can close this. The update keeps going, and Gateways shows how it’s doing.')
  switch (end.kind) {
    case 'updated':
      return note ?? fill('%@ is back and running the new Hermes.', run.name)
    case 'upToDate':
      return fill('%@ runs the newest Hermes. Nothing to do.', run.name)
    case 'cantUpdate':
      return end.command
        ? fill('%1$@. Run this on %2$@ to update it:', say(end.method), run.name)
        : fill('%@, so it’s updated wherever it’s run from, not from here.', say(end.method))
    case 'unchanged':
      return note ?? fill('The update finished, but %@ still reports the same version.', run.name)
    case 'unconfirmed':
      return fill(
        'The update finished, but %@ didn’t answer with its version. Check Gateway maintenance in a minute.',
        run.name,
      )
    case 'cancelled':
      return fill('%@ keeps its current Hermes.', run.name)
    case 'failed': {
      const exit = /^Hermes stopped with an error \(exit (.+)\)\.$/.exec(end.reason)
      return exit ? fill('Hermes stopped with an error (exit %@).', exit[1]) : say(end.reason)
    }
  }
}
