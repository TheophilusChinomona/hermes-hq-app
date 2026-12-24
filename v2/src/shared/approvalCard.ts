import { record, string } from './identity'
import { uiText } from './localization'

// What a Hermes 1.1 approval says besides its command and description. Older
// gateways send none of it, and their cards stay exactly as they were.
export type ApprovalJob = { index: number; name: string; summary: string }
export type ApprovalEffect = {
  /** `other` is an action this version of HQ does not know. It is shown as unread. */
  action: 'send' | 'draft' | 'delete' | 'other'
  recipients: string[]
  account?: string
  reversible?: boolean
  unreadable: string[]
}
export type ApprovalPlace = {
  name: string
  device: boolean
  availability: string
  files: string
  network: string
}
export type ApprovalCard = {
  kind?: string
  jobs?: ApprovalJob[]
  /** HQ cannot show all of this request, so it can only be denied here. */
  unclear?: boolean
  effect?: ApprovalEffect
  why?: string
  place?: ApprovalPlace
  /** Pattern keys Hermes offers to save if this request expires unanswered. */
  rule?: string[]
}

const kinds = ['command', 'access', 'network', 'schedule', 'schedule_edit']
export const isSchedule = (kind?: string) => kind === 'schedule' || kind === 'schedule_edit'

// Names come from tool arguments. Hidden and direction characters could make
// one address read as another. Long values keep their end marked as cut.
function plainText(value: unknown, limit = 400) {
  const text = string(value).replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, ' ').replace(/\s+/g, ' ').trim()
  return text.length > limit ? text.slice(0, limit) + '…' : text
}
const list = (value: unknown) =>
  Array.isArray(value) ? value.map((item) => plainText(item)).filter(Boolean) : []

/** `undefined` when the prompt lists no jobs, `null` when its list cannot be trusted. */
function readJobs(raw: unknown): ApprovalJob[] | null | undefined {
  if (raw == null || (Array.isArray(raw) && !raw.length)) return
  if (!Array.isArray(raw) || raw.length > 200) return null
  const jobs: ApprovalJob[] = []
  for (const item of raw) {
    const { index, name, summary } = record(item)
    const job = { index: index as number, name: plainText(name), summary: string(summary).trim() }
    if (!Number.isSafeInteger(index) || job.index < 1 || jobs.some((j) => j.index === index) ||
        (!job.name && !job.summary)) return null
    jobs.push(job)
  }
  return jobs
}
function readEffect(raw: unknown): ApprovalEffect | undefined {
  if (raw == null) return
  const row = record(raw)
  const action = string(row.action)
  return {
    action: action === 'send' || action === 'draft' || action === 'delete' ? action : 'other',
    recipients: list(row.recipients),
    account: plainText(row.account) || undefined,
    reversible: typeof row.reversible === 'boolean' ? row.reversible : undefined,
    unreadable: list(row.unreadable),
  }
}
function readPlace(p: Record<string, unknown>): ApprovalPlace | undefined {
  const name = plainText(p.runs_on, 80)
  if (!name) return
  const boundary = record(p.boundary), mounts = record(boundary.mounts), network = record(boundary.network)
  const availability = string(boundary.availability)
  // The Bot's own computer is where commands have always run.
  if (name === 'local' && boundary.host !== 'device' && availability !== 'unavailable') return
  // A fact is only as good as its source. Never let a configured one read as checked.
  const sourced = (text: string, source: unknown) =>
    source === 'verified' ? uiText('%@ (verified)').replace('%@', () => text)
      : source === 'configured' ? uiText('%@ (configured)').replace('%@', () => text) : text
  const paths = list(mounts.paths)
  const files = mounts.scope === 'host' ? uiText('That entire host')
    : mounts.scope === 'device' ? uiText('Your whole computer')
      : mounts.scope === 'listed' && Array.isArray(mounts.paths)
        ? paths.length ? paths.join(', ') : uiText('No folders mounted')
        : ''
  const policy = network.policy === 'unrestricted' ? uiText('No sandbox limit')
    : network.policy === 'on' ? uiText('On') : network.policy === 'off' ? uiText('Off') : ''
  return {
    name,
    device: name === 'device' || boundary.host === 'device',
    availability,
    files: files
      ? sourced(files, mounts.source) + (mounts.host_access === true ? ' · ' + uiText('Host access is on') : '')
      : uiText('Not reported'),
    network: policy ? sourced(policy, network.source) : uiText('Not reported'),
  }
}

export function approvalKind(p: Record<string, unknown>) {
  // A gateway-owned chat uses `kind` for approval or question and names the card separately.
  return string(p.approval_kind) || (p.kind === 'approval' ? '' : string(p.kind)) || undefined
}
export function approvalCard(p: Record<string, unknown>): ApprovalCard {
  const kind = approvalKind(p)
  const jobs = readJobs(p.jobs)
  const why = string(p.why).trim()
  const rule = record(p.rule_proposal)
  const keys = Array.isArray(rule.pattern_keys) ? rule.pattern_keys : []
  return {
    kind,
    jobs: jobs || undefined,
    unclear: jobs === null || (!!kind && !kinds.includes(kind)) ||
      (isSchedule(kind) && !jobs && !string(p.description).trim()) || undefined,
    effect: readEffect(p.effect),
    // Schedule cards already end their description with it.
    why: why && !string(p.description).includes(why) ? why : undefined,
    place: readPlace(p),
    rule: rule.kind === 'command_patterns' && rule.scope === 'profile' && keys.length &&
      keys.every((key) => typeof key === 'string' && key.trim()) ? keys as string[] : undefined,
  }
}
/** What this card may offer, out of what Hermes offered. */
export function cardChoices(card: ApprovalCard, offered: unknown[]) {
  const known = card.unclear ? ['deny'] : card.kind === 'schedule_edit' ? ['once', 'deny']
    : card.kind === 'access' || card.kind === 'network' ? ['once', 'always', 'deny']
      : ['once', 'session', 'always', 'deny']
  return [...new Set(offered.filter((c): c is string => typeof c === 'string' && known.includes(c)))]
}
export function scheduleTitle(card?: ApprovalCard) {
  if (card?.kind === 'schedule_edit') return 'Change this job?'
  if (card?.kind === 'schedule') return (card.jobs?.length ?? 0) > 1 ? 'Schedule these jobs?' : 'Schedule this job?'
}

/**
 * The jobs an answer keeps. Hermes reads a missing list as every job on one of
 * its connections, so an Allow without the person's own choice is never sent.
 */
export function jobsToKeep(card: ApprovalCard | undefined, value: string, include: unknown): number[] | undefined {
  const jobs = card?.jobs
  if (value === 'deny' || !jobs?.length) {
    if (include !== undefined) throw Error('This request does not support choosing jobs.')
    return
  }
  if (!Array.isArray(include) || !include.length) throw Error('Select at least one job to allow.')
  if (new Set(include).size !== include.length || include.some((i) => !jobs.some((job) => job.index === i)))
    throw Error('Review the listed jobs before responding.')
  return [...include as number[]].sort((a, b) => a - b)
}

export type ApprovalLine = { label?: string; text: string; warn?: boolean }
export function effectLines(effect?: ApprovalEffect): ApprovalLine[] {
  if (!effect) return []
  if (effect.action === 'other')
    return [{ text: uiText('HQ can’t read what this action does. Check the details.'), warn: true }]
  const { action, recipients, account, reversible, unreadable } = effect
  return [
    { label: uiText(action === 'send' ? 'Sends to' : action === 'draft' ? 'Draft for' : 'Deletes in'),
      text: recipients.join(', ') || uiText('Recipients not read by Hermes'), warn: !recipients.length },
    { label: uiText('Acts as'), text: account || uiText('The signed-in account. Hermes doesn’t know which one yet.') },
    ...(unreadable.length ? [{ label: uiText('Not read by Hermes'), text: unreadable.join(', '), warn: true }] : []),
    { text: uiText(reversible === true ? 'Can be undone.' : reversible === false ? 'Can’t be undone.'
      : 'Hermes can’t tell whether this can be undone.') },
  ]
}
const sandboxes = ['modal', 'managed_modal', 'daytona', 'vercel_sandbox']
export function placeLines(place?: ApprovalPlace): { line: ApprovalLine; facts: ApprovalLine[] } | undefined {
  if (!place) return
  const { name, device, availability } = place
  const where = device ? uiText('Runs on your computer')
    : name === 'local' ? uiText('Runs on the Bot’s computer')
      : name === 'ssh' ? uiText('Runs on the Bot’s SSH host')
        : name === 'docker' ? uiText('Runs in the Bot’s Docker container')
          : sandboxes.includes(name) ? uiText('Runs in the Bot’s cloud sandbox')
            : uiText('Runs in the Bot’s %@ environment').replace('%@', () => name)
  const state = availability === 'unavailable' ? uiText('Unavailable right now, so this will not run.')
    : availability === 'verified' ? '' : availability === 'configured' ? uiText('Configured, not checked yet') : ''
  return {
    line: { text: state ? where + ' · ' + state : where, warn: device || availability === 'unavailable' || availability === 'configured' },
    facts: [
      { label: uiText('Files'), text: place.files },
      { label: uiText('Network'), text: place.network },
    ],
  }
}
/** The same lines as text, for a view that only carries a detail block. */
export function approvalNotes(card?: ApprovalCard) {
  const place = placeLines(card?.place)
  return [...effectLines(card?.effect), ...(place ? [place.line, ...place.facts] : []),
    ...(card?.why ? [{ label: uiText('Why'), text: card.why }] : [])]
    .map(({ label, text }) => (label ? label + ': ' : '') + text).join('\n')
}
