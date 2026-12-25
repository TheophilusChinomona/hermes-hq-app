import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { get, set, useHQ } from '../store'
import { uiText } from '../shared/localization'
import { formatElapsed } from '../shared/talkDock'

let place: HTMLElement | undefined
const listeners = new Set<() => void>()
function offer(next: HTMLElement | undefined) {
  if (place === next) return
  place = next
  listeners.forEach((listener) => listener())
}
/** Where the conversation's bar sits in its own chat. Nothing while that chat is not in front. */
export const useTalkPlace = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    () => place,
  )

/** The bar's place above the message field, so the messages stay readable while they talk. */
export function TalkDock({ chatKey }: { chatKey: string }) {
  const live = useHQ((s) => s.liveTalkKey === chatKey)
  const slot = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const element = slot.current
    if (!live || !element) return
    // A page, the sidebar or a pane over the chat makes it inert.
    const look = () => offer(element.closest('[inert]') ? undefined : element)
    look()
    const watch = new MutationObserver(look)
    watch.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['inert'] })
    return () => {
      watch.disconnect()
      if (place === element) offer(undefined)
    }
  }, [live])
  return live ? <div ref={slot} className="talk-place" /> : null
}

export function Elapsed({ since }: { since: number }) {
  const seconds = () => (performance.now() - since) / 1000
  const [now, tick] = useState(seconds)
  useEffect(() => {
    tick(seconds())
    const timer = window.setInterval(() => tick(seconds()), 500)
    return () => window.clearInterval(timer)
  }, [since])
  const time = formatElapsed(now)
  return (
    <time className="talk-time" aria-label={uiText('Elapsed %@').replace('%@', () => time)}>
      {time}
    </time>
  )
}

/** The person ended a conversation while looking at its chat. */
export function announceEnd(key: string, since: number) {
  if (get().key === key && !get().workspace)
    set({ voiceEnded: { key, seconds: (performance.now() - since) / 1000 } })
}
export function clearVoiceEnded(key: string) {
  if (get().voiceEnded?.key === key) set({ voiceEnded: undefined })
}
export function VoiceEnded({ chatKey }: { chatKey: string }) {
  const seconds = useHQ((s) =>
    s.voiceEnded?.key === chatKey && s.liveTalkKey !== chatKey ? s.voiceEnded.seconds : undefined,
  )
  // It goes with the chat.
  useEffect(() => () => clearVoiceEnded(chatKey), [chatKey])
  return seconds === undefined ? null : (
    <p className="voice-ended" role="status">
      {uiText('Voice chat ended · %@').replace('%@', () => formatElapsed(seconds))}
    </p>
  )
}
