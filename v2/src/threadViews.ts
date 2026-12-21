import type { State } from './store'
import type { Thread } from './shared/types'

// A draft edit creates a new immutable thread for command handlers and inputs.
// Keep the same selector result for views that only care whether a draft exists.
// Any other thread change (including clearing the field) ends the edit run.
const frames = new WeakMap<Thread, Thread>()
const lists = new WeakMap<State['threads'], State['threads']>()
// Meta views (Sessions directory, Bot sidebar presence, BotFooter) do not read
// streaming text deltas, segment buffers, or mid-draft keystrokes. Preserve the
// same map reference across those updates so streaming never re-renders lists.
const metaLists = new WeakMap<State['threads'], State['threads']>()

export function editDraft(threads: State['threads'], key: string, draft: string) {
  const old = threads[key]
  if (!old || old.draft === draft) return threads
  const thread = { ...old, draft }
  const next = { ...threads, [key]: thread }
  if (old.draft && draft) {
    frames.set(thread, conversationFrame(old))
    lists.set(next, lists.get(threads) ?? threads)
    metaLists.set(next, metaLists.get(threads) ?? threads)
  }
  return next
}

export function markStream(before: State['threads'], after: State['threads']) {
  if (before === after) return
  metaLists.set(after, metaLists.get(before) ?? before)
}

export function conversationFrame(thread: Thread) {
  return frames.get(thread) ?? thread
}

export function threadList(state: State) {
  return lists.get(state.threads) ?? state.threads
}

export function threadMeta(state: State) {
  return metaLists.get(state.threads) ?? lists.get(state.threads) ?? state.threads
}

export function presenceChanged(state: State, previous: State) {
  const threads = threadMeta(state), old = threadMeta(previous)
  if (threads === old) return false
  const keys = Object.keys(threads)
  if (keys.length !== Object.keys(old).length) return true
  return keys.some(key => {
    const a = threads[key], b = old[key]
    return a !== b && (!b || a.profile !== b.profile || a.sid !== b.sid || a.projectId !== b.projectId || a.cwd !== b.cwd ||
      a.running !== b.running || !!a.prompts.length !== !!b.prompts.length ||
      !!a.groupActions?.length !== !!b.groupActions?.length)
  })
}
