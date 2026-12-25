import type { Message, Thread } from './types'

export type TurnAction = 'rewind' | 'edit' | 'regenerate'

// The gateway rewinds from a stored USER message inclusively. Never infer a
// destructive boundary from presentation indices, provisional IDs or tool rows.
export function turnBoundary(thread: Thread, mid: string, action: TurnAction) {
  if (!thread.sid || thread.profile.startsWith('room:') || thread.branch) return
  const { rows } = thread
  const index = rows.findIndex((m) => m.id === mid)
  if (index < 0) return
  const selected = rows[index]
  if (selected.pending || !/^row:[1-9]\d*$/.test(mid) || selected.protectedTurn) return
  const retry = action === 'regenerate'
  if (
    retry &&
    (selected.role !== 'assistant' ||
      rows.slice(index + 1).some((m) => m.role === 'assistant' || m.role === 'user'))
  )
    return
  const target = retry ? rows.slice(0, index).findLast((m) => m.role === 'user') : selected
  if (
    !target ||
    target.role !== 'user' ||
    target.pending ||
    target.protectedTurn ||
    !/^row:[1-9]\d*$/.test(target.id)
  )
    return
  if (action !== 'rewind' && (!target.text.trim() || target.files?.length)) return
  const row = Number(target.id.slice(4))
  if (!Number.isSafeInteger(row)) return
  const start = rows.indexOf(target)
  return {
    target,
    row,
    start,
    count: rows.slice(start).filter((m) => m.role === 'assistant' || m.role === 'user').length,
  }
}

const newest = new WeakMap<Message[], string | undefined>()
/** The reply a finished chat ends on. Its rows are read once, however many bubbles ask. */
export function newestReply({ rows, running }: Pick<Thread, 'rows'> & { running?: boolean }) {
  if (running) return
  if (!newest.has(rows)) {
    const last = rows.findLast((m) => m.role === 'assistant' || m.role === 'user')
    newest.set(rows, last?.role === 'assistant' && !last.pending && !last.update ? last.id : undefined)
  }
  return newest.get(rows)
}

export function turnBlocker(thread: Thread) {
  if (thread.readonly || thread.archived) return 'This chat is read-only. Restore it or check access first.'
  if (thread.next) return 'Load the full conversation before changing history.'
  if (thread.cachedAt || thread.loading || thread.error || thread.revision === undefined)
    return 'Refresh this chat before changing history.'
  if (thread.running || thread.submitting || thread.compacting || thread.interruptedReply || thread.held || thread.prompts.length || thread.queued.length)
    return 'Wait for the current work and pending requests to finish.'
  if (thread.draft || thread.links?.length || thread.quoted || thread.files.length || thread.rows.some((row) => row.delivery))
    return 'Review unsent messages and clear the draft before changing chat history.'
}

// Count only complete, saved turns. Never silently move past a protected
// request and remove an older turn in its place.
export function slashTurn(thread: Thread, count: number) {
  if (thread.next || thread.cachedAt || !Number.isSafeInteger(count) || count < 1) return
  const target = thread.rows.filter(row => row.role === 'user').at(-count)
  if (!target || target.partialOutput || target.voiceTitle || /@(file|image):/.test(target.text)) return
  return turnBoundary(thread, target.id, 'edit')
}
