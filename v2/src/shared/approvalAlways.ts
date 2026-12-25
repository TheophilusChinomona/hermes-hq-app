import { string } from './identity'
import { uiText } from './localization'
import type { Question } from './types'

// Fields come from the request the person is looking at. presentQuestion
// keeps them in the review context, so the confirm names what the rule covers.
export function approvalFacts(q: Question) {
  let row: unknown
  try {
    row = JSON.parse(q.context ?? '[]')
  } catch {
    /* An older request without fields still gets the command wording. */
  }
  const at = (i: number) => (Array.isArray(row) ? string(row[i]).trim() : '')
  return {
    // A gateway-owned chat says `approval` at 1 and names the card separately.
    kind: q.approval?.kind || at(1),
    path: at(2),
    access: at(3),
    host: at(4),
    label: at(10),
    command: at(11),
    description: at(13),
  }
}
const fill = (text: string, ...values: string[]) => {
  let i = 0
  return uiText(text).replace(/%@/g, () => values[i++] ?? '')
}

export function alwaysConfirm(
  q: Question,
  name: string,
): { title: string; message: string; subject?: string } {
  const { kind, path, access, host, label, command, description } = approvalFacts(q)
  if (kind === 'access')
    return {
      title: uiText('Always Allow Folder Access?'),
      message: fill(
        access === 'read_write'
          ? '%@ will always have read and write access to this folder in its sandbox.'
          : access === 'read'
            ? '%@ will always have read-only access to this folder in its sandbox.'
            : '%@ will always have access to this folder in its sandbox.',
        name,
      ),
      subject: path || description || undefined,
    }
  if (kind === 'network') {
    const site = label || host || uiText('this website')
    return {
      title: uiText('Always Allow Website Access?'),
      message: fill('%@ will always be allowed to reach %@ from its sandbox.', name, site),
      subject: (label || host ? host !== site && host : description) || undefined,
    }
  }
  return {
    title: uiText('Always Allow This Command?'),
    message: fill(
      '%@ won’t ask again before running commands that match “%@” — in this chat or any other, from now on.',
      name,
      description || q.title,
    ),
    subject: command || undefined,
  }
}
