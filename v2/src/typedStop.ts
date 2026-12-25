import { useEffect, useRef } from 'react'
import { stopTalk } from './shared/talk'

let conversation: { phrases: () => string[] | undefined; end: () => void } | undefined

/** While a conversation is live, a bare stop phrase typed in any chat ends it. */
export function useTypedStop(active: boolean, phrases: () => string[] | undefined, end: () => void) {
  const latest = useRef({ phrases, end })
  latest.current = { phrases, end }
  useEffect(() => {
    if (active)
      return listenForTypedStop(
        () => latest.current.phrases(),
        () => latest.current.end(),
      )
  }, [active])
}
export function listenForTypedStop(phrases: () => string[] | undefined, end: () => void) {
  const mine = (conversation = { phrases, end })
  return () => {
    if (conversation === mine) conversation = undefined
  }
}
/** True when the words ended a conversation. They must not be sent then. */
export function typedStop(text: string, attachments = 0) {
  const current = conversation
  if (!current || attachments || !stopTalk(text, current.phrases())) return false
  current.end()
  return true
}
