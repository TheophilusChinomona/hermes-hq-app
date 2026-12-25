import { windowHidden, onVisibilityChange, offVisibilityChange } from './windowVisibility'
import { get, pref, set, toast, useHQ, type State } from './store'
import { isForeground } from './shared/notifications'
import { autoReadable, autoReadKey, readsAloud } from './shared/voicePreferences'
import { onSpeechEnd, readAutomatically, speechBusy } from './voice'
import { maskSecrets } from './shared/maskSecrets'
import { uiText } from './shared/localization'
import { ReplyTurns, type ReplyRequest } from './shared/replyReading'

const turns = new ReplyTurns()
/** The person chose another reply to hear, so the one that waited is dropped. */
export const dropWaitingReply = () => turns.clear()

export function setReadReplies(on: boolean) {
  pref({ appearance: { ...get().prefs.appearance, [autoReadKey]: on } })
  toast(on ? uiText('Read Replies Aloud is on') : uiText('Read Replies Aloud is off'))
}

const inCall = (state: State) => !!state.liveTalkKey || state.modal === 'voice'
/** The chat is still on screen and open to a reading. Another app in front does not end it. */
function onScreen(request: ReplyRequest, state: State) {
  const thread = state.threads[request.key]
  return (
    !!thread &&
    state.key === request.key &&
    state.status === 'online' &&
    !state.gatewayOpen &&
    !inCall(state) &&
    readsAloud(state.prefs) &&
    isForeground(request.key, state, !windowHidden()) &&
    !thread.loading &&
    !thread.cachedAt &&
    !thread.submitting &&
    !thread.prompts.length &&
    !thread.error &&
    !thread.profile.startsWith('room:')
  )
}
function readable(request: ReplyRequest, state: State) {
  if (state.recording || !onScreen(request, state)) return
  const thread = state.threads[request.key]
  const row = thread.rows.findLast((message) => message.id === request.id)
  if (row && autoReadable(row)) return { text: row.text, profile: thread.profile }
}

// Only a reply that just finished on screen is offered. A reloaded transcript,
// a preference change or switching a tab can never offer one.
export function startReplyReader() {
  let stop: (() => void) | undefined
  const finish = () => {
    const cancel = stop
    stop = undefined
    cancel?.()
    if (get().readingReply) set({ readingReply: undefined })
  }
  const start = (request: ReplyRequest) => {
    const state = get()
    const target = readable(request, state)
    // Only the newest reply is worth hearing after a wait.
    const newest = state.threads[request.key]?.rows.findLast(autoReadable)
    if (!target || newest?.id !== request.id) return
    const reading = readAutomatically(maskSecrets(target.text), target.profile, request)
    if (!reading) return
    stop = reading.cancel
    set({ readingReply: request })
    void reading.done
      .catch((e) => {
        if (get().readingReply === request) toast(e)
      })
      .finally(() => {
        if (get().readingReply === request) finish()
      })
  }
  const next = () => {
    if (speechBusy() || get().recording) return
    const request = turns.ended()
    if (request) start(request)
  }
  const listen = useHQ.subscribe((state, before) => {
    const { readingReply: request, replyToRead: offered } = state
    if (before.readingReply && !request) finish()
    else if (request && !readable(request, state)) finish()
    if (offered && offered !== before.replyToRead) {
      set({ replyToRead: undefined })
      if (!onScreen(offered, state)) return
      const now = turns.offer(offered, speechBusy() || !!state.recording)
      if (now) start(now)
      return
    }
    if (!turns.waiting()) return
    const thread = state.threads[state.key]
    if (state.key !== before.key || inCall(state) || thread?.submitting || !readsAloud(state.prefs))
      turns.clear()
    else if (before.recording && !state.recording) next()
  })
  const speech = onSpeechEnd(next)
  const visibility = () => {
    if (!windowHidden()) return
    turns.clear()
    finish()
  }
  onVisibilityChange(visibility)
  return () => {
    listen()
    speech()
    offVisibilityChange(visibility)
    finish()
  }
}
