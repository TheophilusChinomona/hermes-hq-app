import { useEffect, useRef } from 'react'

// The Chats list offers its project filter to every New chat button beside it. One list is on screen at a time.
let offered: ((profile?: string) => boolean) | undefined

/** Starts the chat in the project the list is narrowed to, with `profile` when a shortcut names the Bot. False when it is not, so the usual start applies. */
export const startFiltered = (profile?: string) => offered?.(profile) ?? false

export function useFilteredStart(on: boolean, start: (profile?: string) => boolean) {
  const latest = useRef(start)
  latest.current = start
  useEffect(() => {
    if (!on) return
    const own = (profile?: string) => latest.current(profile)
    offered = own
    return () => {
      if (offered === own) offered = undefined
    }
  }, [on])
}
