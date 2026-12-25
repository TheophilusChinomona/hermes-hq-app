import { useEffect, useState } from 'react'
import { sentHistoryWarning } from '../shared/sentHistory'
import { uiText } from '../shared/localization'

/** A successful receipt is never relabelled as a failed send. Once the history
 * deadline passes, keep a clearly labelled local copy with the normal Copy
 * action; do not silently discard it or invite a duplicate submission. */
export function SentHistoryStatus({ until }: { until: number }) {
  const [, tick] = useState(0)
  useEffect(() => {
    const delay = until - Date.now()
    if (delay <= 0) return
    const timer = setTimeout(() => tick(n => n + 1), delay)
    return () => clearTimeout(timer)
  }, [until])
  return Date.now() >= until ? <div className="delivery" role="status">{uiText(sentHistoryWarning)}</div> : null
}
