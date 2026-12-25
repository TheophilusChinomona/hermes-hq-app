import { useEffect, useRef, useState } from 'react'
import { clawTaskEntry, finishedChecklist, liveChecklist } from '../shared/clawProgress'
import type { progressCard } from '../shared/chatActivity'

type Card = NonNullable<ReturnType<typeof progressCard>>
/** The OpenClaw checklist shown above the message box. Completion stays for three
 * seconds, and only when this window watched the work finish. */
export function useClawProgress(claw: boolean, card: Card | undefined) {
  const [finished, finish] = useState<string>()
  const watched = useRef<string>(undefined)
  const live = claw && liveChecklist(card)
  const id = card?.id
  const key = card?.key
  const done = claw && finishedChecklist(watched.current === id && !!id, card)
  useEffect(() => {
    if (live) watched.current = id
    else {
      watched.current = undefined
      if (done) finish(key)
    }
  }, [live, id, key])
  useEffect(() => {
    if (!finished) return
    const timer = setTimeout(() => finish(undefined), 3000)
    return () => clearTimeout(timer)
  }, [finished])
  const complete = claw && !!key && !live && (done || finished === key)
  const shown = claw && card && (live || complete) ? card : undefined
  return { shown, entry: clawTaskEntry(shown, complete) }
}
