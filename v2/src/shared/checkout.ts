import { record, string } from './identity'

// Git facts about a project's working folder. Chats share this folder, so its branch never
// belongs to one of them. The iPhone reads the same answers by the same rules.
export type Checkout = {
  branch: string
  detached?: boolean
  sha?: string
  conflicted?: number
  changed?: number
  ahead?: number
  behind?: number
}

const count = (value: unknown) =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined

export function readCheckout(value: unknown): Checkout | undefined {
  const status = record(value)
  const detached = status.detached === true
  const branch = detached ? 'Detached HEAD' : string(status.branch)
  if (!branch || branch.length > 512 || /\p{Cc}/u.test(branch)) return undefined
  const facts = Object.fromEntries(
    (['conflicted', 'changed', 'ahead', 'behind'] as const).flatMap((key) => {
      const number = count(status[key])
      return number === undefined ? [] : [[key, number]]
    }),
  )
  return { branch, ...(detached && { detached }), ...facts }
}
/** A commit id, or nothing for a folder without one yet. */
export function commitId(value: unknown) {
  const sha = string(value)
  return /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(sha) && /[^0]/.test(sha) ? sha : undefined
}

/** `details` in full words. `brief` is the one fact with room beside the branch. */
export function checkoutWords(
  { conflicted, changed, ahead, behind }: Checkout,
  words = (text: string) => text,
) {
  const details: string[] = []
  let brief: string | undefined
  if (conflicted)
    brief = details[details.push(`${conflicted} ${words(conflicted === 1 ? 'conflict' : 'conflicts')}`) - 1]
  if (changed !== undefined) {
    details.push(
      changed ? `${changed} ${words(changed === 1 ? 'changed file' : 'changed files')}` : words('Clean'),
    )
    brief ??= changed ? `${changed} ${words('changed')}` : words('Clean')
  }
  if (ahead) details.push(words('%@ ahead').replace('%@', String(ahead)))
  if (behind) details.push(words('%@ behind').replace('%@', String(behind)))
  return { details, brief }
}
