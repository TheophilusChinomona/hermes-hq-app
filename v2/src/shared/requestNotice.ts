import { approvalFacts } from './approvalAlways'
import { scheduleTitle } from './approvalCard'
import { uiText } from './localization'
import { notificationPreview, redactPrivate } from './notificationPreview'
import type { Question } from './types'

const fill = (key: string, value: string) => uiText(key).replace('%@', () => value)
const text = (value: unknown) => (typeof value === 'string' ? notificationPreview(value) : '')

/** The first line of a command, masked and clipped. A trailing mark says more lines follow. */
export function commandSummary(command: string, max = 120) {
  const lines = command
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  if (!lines.length) return ''
  const line = redactPrivate(lines[0]).replace(/\s+/g, ' ')
  const shown = line.length > max ? line.slice(0, max - 1).trimEnd() + '…' : line
  return lines.length > 1 && !shown.endsWith('…') ? shown + ' …' : shown
}

function approval(q: Question) {
  const facts = approvalFacts(q)
  if (!q.approval && !Object.values(facts).some(Boolean)) {
    // OpenClaw sends no fields. Use the visible request.
    const command = commandSummary(q.detail ?? '')
    return command ? fill('Wants to run: %@', command) : text(q.title)
  }
  const { kind, path, host, label, command, description } = facts
  // A schedule's command is only Hermes's placeholder. Its description is the job.
  const schedule = scheduleTitle(q.approval)
  if (schedule) {
    const { jobs } = q.approval!
    const job = text(jobs?.length === 1 && jobs[0].name) || text(description.split(/\r?\n/)[0])
    return [uiText(schedule), job].filter(Boolean).join(' ')
  }
  if (kind === 'access') {
    const folder = text(path)
    return folder ? fill('Folder access needed: %@', folder) : uiText('Folder access needed')
  }
  if (kind === 'network') {
    const site = text(label) || text(host)
    return site ? fill('Website access needed: %@', site) : uiText('Website access needed')
  }
  if (q.approval?.unclear) return text(description)
  const summary = commandSummary(command)
  return summary ? fill('Wants to run: %@', summary) : text(description)
}

/** What a request asks for, in the words the iPhone alert uses. Only the public
 * side of a request is read. An answer, a password or a code is never in it. */
export function requestDetail(q: Question): string {
  const site = text(q.site)
  if (q.type === 'approval') return approval(q) || uiText('Needs your approval')
  if (q.type === 'clarify')
    return text(q.questions?.[0]?.question) || text(q.title) || uiText('Waiting for your answer')
  if (q.type === 'connection') return text(q.title) || uiText('An app needs to be connected')
  if (q.type === 'sudo') return uiText('Your administrator password is needed')
  switch (q.protectedKind) {
    case 'unlock':
      return fill('Unlock %@ to continue', site || uiText('your password manager'))
    case 'save':
      return site ? fill('Save your %@ login?', site) : uiText('Save a login?')
    case 'code':
      return site
        ? fill('A verification code for %@ is needed', site)
        : uiText('A verification code is needed')
    default:
      return text(q.title) || uiText('A password or secret is needed')
  }
}
