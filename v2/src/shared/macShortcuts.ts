import type { Attachment } from './types'

export const choiceCommands = ['bots', 'jobs', 'projects'] as const
export const navigationCommands = ['favorites', 'newChat', 'open', 'memo', 'talk'] as const
export const shortcutCommands = [
  ...choiceCommands,
  ...navigationCommands,
  'ask',
  'addTask',
  'getTasks',
  'taskLists',
  'taskDetails',
  'completeTask',
  'runJob',
] as const
export type ShortcutCommand = (typeof shortcutCommands)[number]
export type ShortcutChoice = { id: string; name: string; detail: string }
/** A task as a reminder, for Siri. */
export type ShortcutTask = { id: string; title: string; notes: string; tags: string[]; due?: string; created?: string; finished?: string; done: boolean; flagged: boolean }
export type ShortcutResult = { preferred?: string; text?: string; values?: string[]; choices?: ShortcutChoice[]; tasks?: ShortcutTask[] }
export type ShortcutRequest = {
  ticket: string
  expires: number
  command: ShortcutCommand
  scope: string
  generations: Record<string, string>
  args: Record<string, unknown>
  files?: Attachment[]
}
export type ShortcutOps = {
  macShortcut: [
    { action: 'ready' } | { action: 'reply'; ticket: string; result?: ShortcutResult; error?: string },
    void,
  ]
}
export type ShortcutEvent =
  { kind: 'macShortcut'; request: ShortcutRequest } | { kind: 'shortcutCancelled'; ticket: string }

export function shortcutWrites(command: ShortcutCommand) {
  return !['favorites', 'open', 'getTasks', 'taskLists', 'taskDetails', 'bots', 'jobs', 'projects'].includes(command)
}

// IDs appear in Shortcuts and therefore contain no credential, path, or
// database key. A recreated account or profile no longer has the same ID.
export function shortcutKey(
  request: Pick<ShortcutRequest, 'scope' | 'generations'>,
  kind: 'bot' | 'project' | 'job',
  profile: string,
  id = '',
) {
  return JSON.stringify([request.scope, kind, profile, request.generations[profile] ?? '', id])
}
export function shortcutTarget(q: ShortcutRequest, kind: 'bot' | 'project' | 'job', ref: unknown) {
  if (typeof ref === 'string' && ref.length <= 4096) {
    try {
      const [, , profile, , id] = JSON.parse(ref)
      if (
        typeof profile === 'string' &&
        profile &&
        typeof id === 'string' &&
        Object.hasOwn(q.generations, profile) &&
        (kind === 'bot' ? !id : !!id) &&
        ref === shortcutKey(q, kind, profile, id)
      )
        return { profile, id }
    } catch {
      /* Discard saved entities from incompatible app versions. */
    }
  }
  throw Error('This shortcut belongs to another gateway or an older selection. Choose it again.')
}
