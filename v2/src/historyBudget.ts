import { shelfEntries, waitingForFiles } from './continuity'
import { hasReadingPosition } from './components/transcriptScroll'
import { sessionListMarks } from './sessionMetadata'
import type { State } from './store'
import type { Thread } from './shared/types'

// A soft limit on retained transcript rows. Never remove a session, its
// subscription, its last preview or anything the gateway cannot reproduce.
const rowTarget = 3600
const keepTail = 24
function recoverable(t: Thread) {
  if (!t.sid || t.profile.startsWith('room:') || t.branch || t.loading || t.error ||
      t.running || t.submitting || t.held || t.prompts.length || t.queued.length ||
      t.draft || t.quoted || t.files.length || t.links?.length || t.unread || t.attention?.length ||
      t.returning || t.busyThread || t.openingRows || t.streamId || t.segmentBuffer || t.promptDisconnected) return false
  return t.rows.every(m => (m.role === 'user' || m.role === 'assistant') &&
    !m.files?.length && !m.pending && !m.delivery && !m.sent && !m.update && !m.recovery && !m.callId &&
    !m.decision && !m.plugin && !m.replyContext && !m.questionDismissed && !m.dismissedCall &&
    !m.imagePath && !m.screenCapture && !m.protectedTurn)
}

export function trimHistory(state: State, busy: (key: string) => boolean, now = Date.now()) {
  if (state.status !== 'online') return
  const entries = Object.entries(state.threads)
  let rows = entries.reduce((n, [, t]) => n + t.rows.length, 0)
  if (rows <= rowTarget || entries.length <= 24) return
  const protectedKeys = new Set(shelfEntries(state).map(([key]) => key))
  const {host, prefs} = state
  const pinned = new Set([...prefs.pinned, ...state.bots.filter(b => b.pinned).map(b => b.id)])
  let threads: State['threads'] | undefined
  entries.sort(([,a],[,b]) => (a.rows.at(-1)?.time ?? 0) - (b.rows.at(-1)?.time ?? 0))
  for (const [key, thread] of entries) {
    if (rows <= rowTarget) break
    if (key === state.key || state.reply?.key === key || protectedKeys.has(key) ||
        !thread.sid || thread.rows.length <= keepTail || busy(key) || waitingForFiles(state, key) ||
        prefs.unread.includes(thread.profile) || (!thread.requested && pinned.has(thread.profile)) ||
        state.windowTabs.some(tab => tab.pinned && tab.profile === thread.profile &&
          (tab.sid === thread.sid || (!tab.sid && !thread.requested))) ||
        hasReadingPosition(host?.gatewayId, host?.favoriteAccountDigest, key, thread.sid) ||
        !recoverable(thread)) continue
    const mark = sessionListMarks(thread.profile)[thread.sid]
    if (mark?.pinned || mark?.unread) continue
    threads ??= { ...state.threads }
    rows -= thread.rows.length - keepTail
    // Retain a read-only offline tail. Reopening obtains a fresh first page
    // and cursor before allowing actions or loads of earlier messages.
    threads[key] = { ...thread, rows: thread.rows.slice(-keepTail), next: undefined,
      historyToken: undefined, cachedAt: thread.cachedAt ?? now }
  }
  return threads
}
