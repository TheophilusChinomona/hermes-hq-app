import type { Question } from './types'

const starts: [string, string][] = [
  ['which branch', 'Choose a branch'],
  ['which layout', 'Choose a layout'],
  ['which header layout', 'Choose a header layout'],
  ['which version', 'Choose a version'],
]

// Requests that run no command.
const reviews: Record<string, string> = {
  schedule: 'Review a job before it is scheduled',
  schedule_edit: 'Review a job before it changes',
  access: 'Review the folder access request',
  network: 'Review the website access request',
}

/** What a waiting chat wants, in a few plain words. The iPhone says the same. A request's own text stays in the chat. */
export function waitingPrompt(
  prompts: Question[],
  now = Date.now(),
): { text: string; count?: number } | undefined {
  const open = prompts.filter((prompt) => !prompt.expiresAt || prompt.expiresAt > now)
  const approval = open.find((prompt) => prompt.type === 'approval')
  if (approval) return { text: reviews[approval.approval?.kind ?? ''] ?? 'Review the command before it runs' }
  const secret = open.find((prompt) => prompt.type === 'secret' || prompt.type === 'sudo')
  if (secret) {
    if (secret.type === 'sudo') return { text: 'Administrator password needed' }
    return {
      text: {
        code: 'Enter your sign-in code',
        unlock: 'Unlock your password manager',
        save: 'Save a login to continue',
        password: 'Enter the requested credential',
      }[secret.protectedKind ?? 'password'],
    }
  }
  if (open.some((prompt) => prompt.type === 'device')) return { text: 'A Bot wants to use this Mac' }
  const ask = open.find((prompt) => prompt.type === 'clarify')
  if (!ask)
    return open.some((prompt) => prompt.type === 'connection')
      ? { text: 'Needs an app connected' }
      : undefined
  const next = ask.questions?.find((question) => !Object.hasOwn(ask.locked ?? {}, question.qid))
  const { question, choices, multi } = next
    ? { question: next.question, choices: next.choices, multi: next.multi_select }
    : { question: ask.title, choices: ask.questions?.length ? undefined : ask.choices, multi: ask.multi }
  if (!choices || choices.length < 2) return { text: 'Answer a question in chat' }
  if (multi) return { text: 'Select the options you want' }
  const stem = question.trim().toLowerCase()
  const known = starts.find(([start]) => stem.startsWith(start + ' ') || stem === start + '?')
  if (known) return { text: known[1] }
  return choices.length === 2
    ? { text: 'Choose between two options' }
    : { text: 'Choose from %@ options', count: choices.length }
}
