import type { PullStatus } from './pullStatus'

type Item = { state: string; number?: number; branch: string; base: string; failed: boolean }

// Only a number or a simple ref may be used in a generated Bot instruction.
// Never paste the PR body, check logs or comments into a prompt implicitly.
function ref(value: string) {
  return /^[a-zA-Z0-9][a-zA-Z0-9_.\/-]{0,199}$/.test(value) && !value.includes('..')
}
export function projectRequest(item: Item, manual: boolean) {
  if (manual || !['open', 'draft'].includes(item.state)) return {}
  const number = item.number
  const merge = number
    ? 'Merge pull request #' + number + '.'
    : ref(item.branch) && (!item.base || ref(item.base))
      ? 'Merge the branch ' + item.branch + (item.base ? ' into ' + item.base : '') + '.'
      : undefined
  const fix =
    number && item.failed ? 'The checks on pull request #' + number + ' are failing. Fix them.' : undefined
  return { merge, fix }
}

/** The same words for a listed chat, from the pull request its mark stands for. */
export function pullRequestWords(pull: PullStatus) {
  const lead =
    pull.items?.find((item) =>
      pull.number ? item.number === pull.number : !item.number && item.branch === pull.branch,
    ) ?? pull
  return projectRequest(
    {
      state: lead.state,
      number: lead.number,
      branch: lead.branch ?? '',
      base: lead.base ?? '',
      failed: lead.checks?.state === 'failed',
    },
    pull.manual,
  )
}

/** What the confirmation asks. Merging now can carry a risk, and then the title names it. */
export function mergeTitle(
  item: Pick<Item, 'state' | 'number' | 'failed'>,
  bot: string,
  working: boolean,
  words = (text: string) => text,
) {
  if (item.failed) return words('Checks are failing. Merge anyway?')
  if (item.state === 'draft')
    return words(item.number ? 'Merge draft pull request?' : 'Merge unopened branch?')
  return words(working ? '%@ is still working. Merge?' : 'Ask %@ to merge').replace('%@', () => bot)
}

export function commentWords(path: string, line: number, code: string, note: string) {
  const quoted = code.trim()
  return 'In `' + path + '` line ' + line + (quoted ? ' (`' + quoted + '`)' : '') + ':\n\n' + note.trim()
}

export function publicRepository(input: string) {
  const text = input.trim()
  const match = text.match(
    /^(?:(?:(?:https?:\/\/|ssh:\/\/git@)?github\.com\/)|git@github\.com:)([^/]+)\/([^/?#]+)(?:[/?#].*)?$/i,
  )
  return match ? match[1] + '/' + match[2].replace(/\.git$/i, '') : text
}

export function diffLines(patch: string) {
  let before = 0,
    after = 0
  return patch.split('\n').map((text) => {
    const header = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text)
    if (header) {
      before = Number(header[1])
      after = Number(header[2])
    } else if (before || after) {
      if (text.startsWith('-')) return { text, line: before++, old: true }
      if (text.startsWith('+')) return { text, line: after++, old: false }
      if (text.startsWith(' ')) {
        before++
        return { text, line: after++, old: false }
      }
    }
    return { text }
  })
}
