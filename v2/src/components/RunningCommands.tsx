import { useEffect, useRef, useState } from 'react'
import { uiText } from '../shared/localization'
import { workRows } from '../shared/chatActivity'
import type { Thread } from '../shared/types'
import { useHQ } from '../store'
import { unsupported, watchActivity } from './activityReads'
import { Section } from './ui'
import { Background } from './WorkShelf'

/** The chat's running commands while Chat info is open, asked every few seconds as on iPhone. */
export function RunningCommands({ thread }: { thread: Thread }) {
  const { profile, sid } = thread
  const on =
    useHQ((s) => s.status === 'online' && s.host?.engine !== 'openclaw') &&
    !!sid &&
    !thread.cachedAt &&
    !thread.error &&
    !profile.startsWith('room:')
  const [jobs, show] = useState<ReturnType<typeof workRows>>([])
  const [stale, fail] = useState(false)
  const refresh = useRef<() => void>(undefined)
  useEffect(() => {
    show([])
    fail(false)
    if (!on || !sid) return
    const reads = watchActivity(
      () => true,
      () => window.hq.rpc(profile, 'process.list', { session_id: sid }),
      ({ processes }) => {
        show(workRows(processes))
        fail(false)
        return 3000
      },
      (error) => {
        if (unsupported(error)) return false
        fail(true)
        return true
      },
    )
    refresh.current = reads.refresh
    return reads.stop
  }, [on, profile, sid])
  if (!sid || !jobs.length) return null
  return (
    <Section title={uiText('Running commands')} className="running-commands">
      <Background jobs={jobs} stale={stale} refresh={() => refresh.current?.()} t={thread} sid={sid} />
    </Section>
  )
}
