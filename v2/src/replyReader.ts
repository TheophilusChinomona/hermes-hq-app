import { get, set, toast, useHQ, type State } from './store'
import { isForeground, isMuted } from './shared/notifications'
import { autoReadable, autoReadKey } from './shared/voicePreferences'
import { readOnDevice } from './voice'
import { maskSecrets } from './shared/maskSecrets'

type Request = NonNullable<State['readingReply']>

function eligible(request: Request, state: State) {
  const thread = state.threads[request.key]
  if (
    !thread ||
    state.key !== request.key ||
    state.status !== 'online' ||
    state.gatewayOpen ||
    state.recording ||
    state.reply ||
    state.browserOpen ||
    state.prefs.appearance[autoReadKey] !== true ||
    !isForeground(request.key, state, document.hasFocus() && document.visibilityState === 'visible') ||
    thread.loading ||
    thread.cachedAt ||
    thread.prompts.length ||
    thread.error ||
    thread.profile.startsWith('room:') ||
    isMuted(state.prefs, thread.profile)
  )
    return
  const row = thread.rows.findLast((message) => message.id === request.id)
  if (row && autoReadable(row)) return { text: row.text, profile: thread.profile }
}

// Only newly completed foreground turns enqueue requests. A reloaded
// transcript, a preference change or switching a tab can never enqueue one.
export function startReplyReader() {
  let stop: (() => void) | undefined
  const recent = new Set<string>()
  const finish = () => {
    const cancel = stop
    stop = undefined
    cancel?.()
    if (get().readingReply) set({ readingReply: undefined })
  }
  const listen = useHQ.subscribe((state, before) => {
    const request = state.readingReply
    if (!request) {
      if (before.readingReply) finish()
      return
    }
    const target = eligible(request, state)
    if (!target) return finish()
    if (request === before.readingReply) return
    stop?.()
    const key = JSON.stringify([request.key, request.run || request.id])
    if (recent.has(key)) return finish()
    recent.add(key)
    if (recent.size > 128) recent.delete(recent.values().next().value!)
    const reading = readOnDevice(maskSecrets(target.text), target.profile)
    if (!reading) return finish()
    stop = reading.cancel
    void reading.done
      .catch((e) => {
        if (get().readingReply === request) toast(e)
      })
      .finally(() => {
        if (get().readingReply === request) finish()
      })
  })
  const visibility = () => {
    if (document.visibilityState !== 'visible') finish()
  }
  window.addEventListener('blur', finish)
  document.addEventListener('visibilitychange', visibility)
  return () => {
    listen()
    window.removeEventListener('blur', finish)
    document.removeEventListener('visibilitychange', visibility)
    finish()
  }
}
