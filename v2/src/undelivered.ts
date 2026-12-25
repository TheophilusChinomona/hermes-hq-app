import { useCallback, useEffect, useMemo } from 'react'
import { create } from 'zustand'
import { keyFor } from './shared/identity'
import { undeliveredByChat, undeliveredWords } from './shared/undelivered'
import type { RecoveryItem, Thread } from './shared/types'

const useSaved = create<{ chats: Map<string, RecoveryItem> }>(() => ({ chats: new Map() }))

/** What a chat list needs to mark a row "Not delivered". The words come back only for a chat that has one. */
export function useUndelivered(visible: boolean, threads: Record<string, Thread>, version: number) {
  const chats = useSaved((s) => s.chats)
  // Sending again, checking or deleting a message changes the journal too.
  const marked = useMemo(
    () =>
      Object.values(threads)
        .flatMap((t) =>
          t.rows.filter((m) => m.delivery === 'failed' || m.delivery === 'unknown').map((m) => m.id),
        )
        .join(),
    [threads],
  )
  useEffect(() => {
    if (!visible) return
    let live = true
    // Settings › Backup & recovery reports a journal that cannot be read. The list keeps its last marks.
    void window.hq.call('recoveryList', undefined).then(
      (items) => live && useSaved.setState({ chats: undeliveredByChat(items) }),
      () => {},
    )
    return () => {
      live = false
    }
  }, [visible, version, marked])
  return useCallback(
    (profile: string, sid: string, thread?: Thread) =>
      undeliveredWords(thread, chats.get(keyFor(profile, sid))),
    [chats],
  )
}
