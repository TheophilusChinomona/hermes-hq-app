import { create } from 'zustand'
import { keyFor } from './shared/identity'
import type { SessionRow } from './sessionActions'
import type { Ops } from './shared/types'

// Separate from chat threads so the Undo window outlives either sessions panel.
type Deletion = Ops['sessionAction'][1] & { profile: string; sid: string; name: string }
export const useSessionChanges = create<{
  pending: Deletion[]
  busy: string[]
  version: number
  localRevision?: number
  // Saved projects changed in this window.
  projects?: number
  // `snoozed` names the chat when Undo wakes it instead of restoring it. `done` was marked on a project's page.
  restore?: {
    profile: string
    sid: string
    row: SessionRow
    snoozed?: string
    done?: boolean
    scope?: string
  }
}>(() => ({ pending: [], busy: [], version: 0 }))

export function lockedSession(profile: string, sid: string) {
  const { pending, busy } = useSessionChanges.getState()
  return busy.includes(keyFor(profile, sid)) || pending.some((x) => x.profile === profile && x.sid === sid)
}
