import { uiText } from './localization'

export type PullRequestState = 'none' | 'draft' | 'open' | 'merged' | 'closed' | 'unknown'
export type PullRequestLead = { state: string; number?: number }
export type PullRequestStatus = { lead: PullRequestLead; manual?: boolean; items?: PullRequestLead[] }
const names: Partial<Record<string, string>> = {
  draft: 'Draft',
  open: 'Open (PR)',
  merged: 'Merged',
  closed: 'Closed',
}
const waits = ({ state }: PullRequestLead) => state === 'draft' || state === 'open'

/** "Open #12", "Merged", "No PR yet". */
export function pullRequestLabel({ state, number }: PullRequestLead) {
  if (state === 'none') return uiText('No PR yet')
  const name = Object.hasOwn(names, state) ? names[state] : undefined
  if (!name) return uiText('PR status unknown')
  return uiText(name).replace(' (PR)', '') + (number ? ' #' + number : '')
}
/** The one answer, and how many more are waiting: "Open #12, 1 more not merged". */
export function pullRequestSummary({ lead, manual, items }: PullRequestStatus) {
  const label = pullRequestLabel(lead)
  const waiting = items?.length ? items.filter(waits).length : Number(waits(lead))
  if (waits(lead) && !manual)
    return waiting > 1 ? label + uiText(', %d more not merged').replace('%d', String(waiting - 1)) : label
  return waiting ? label + uiText(', %d not merged').replace('%d', String(waiting)) : label
}
/** The chat's rows in Chat info: each pull request and branch when there are several. */
export function pullRequestRows(status: PullRequestStatus) {
  const { lead, manual, items = [] } = status
  if (items.length < 2 && !(manual && items.length))
    return [{ title: 'Pull request', state: lead.state, label: pullRequestSummary(status) }]
  const rows = items.map((item) => ({
    title: item.number ? 'Pull request' : 'Branch',
    state: item.state,
    label: pullRequestLabel(item),
  }))
  return manual
    ? [{ title: 'Code changes', state: lead.state, label: uiText('Closed, marked by you') }, ...rows]
    : rows
}
/** The header shows an answer, never a question mark or an empty place. */
export const showsMark = (status?: PullRequestStatus) => !!status && Object.hasOwn(names, status.lead.state)
