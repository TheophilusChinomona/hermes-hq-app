import { useEffect, useState } from 'react'
import { uiText } from '../shared/localization'
import type { Message } from '../shared/types'
import { useHQ } from '../store'
import { canWithdraw, withdraw } from '../withdrawSend'

// Most messages are accepted at once. Offer this only when one is taking a while.
const slow = 1500
export function WithdrawSend({ m, chatKey }: { m: Message; chatKey: string }) {
  const [busy, working] = useState(false)
  const waited = m.delivery === 'unknown' ? 0 : slow - (Date.now() - (m.time ?? 0))
  const [ready, show] = useState(waited <= 0)
  const allowed = useHQ(s => canWithdraw(s.threads[chatKey], m))
  useEffect(() => {
    if (ready) return
    const timer = setTimeout(() => show(true), Math.max(0, waited))
    return () => clearTimeout(timer)
  }, [ready])
  if (!ready || !allowed) return null
  return (
    <button disabled={busy} onClick={() => {
      working(true)
      void withdraw(m.id, chatKey).finally(() => working(false))
    }}>
      {busy ? uiText("Cancelling…") : uiText("Don’t send")}
    </button>
  )
}
