import type { Ops } from './types'

type Review = Ops['projectReview'][1]
type Item = NonNullable<Review['items']>[number]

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
