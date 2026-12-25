import { useEffect, useState } from 'react'
import { isRemote } from '../shared/availability'
import { uiText } from '../shared/localization'
import { secondsLeft, useNextTry } from '../nextTry'
import { useHQ } from '../store'

/** "Trying Again in 12 s" beside Offline. Read aloud once, without the number. */
export function ReconnectCountdown() {
  const due = useNextTry((s) => s.due)
  const remote = useHQ((s) => isRemote(s.host))
  const connecting = useHQ((s) => s.status === 'connecting')
  const [now, tick] = useState(Date.now)
  const [network, change] = useState(navigator.onLine)
  useEffect(() => {
    if (!due) return
    tick(Date.now())
    const timer = setInterval(() => tick(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [due])
  useEffect(() => {
    const read = () => change(navigator.onLine)
    window.addEventListener('online', read)
    window.addEventListener('offline', read)
    return () => {
      window.removeEventListener('online', read)
      window.removeEventListener('offline', read)
    }
  }, [])
  if (connecting) return null
  const waiting = remote && !network
  if (!waiting && !due) return null
  const trying = !waiting && due! <= now
  return (
    <span className="offline-next" role="status">
      {waiting ? (
        uiText('Waiting for a connection…')
      ) : trying ? (
        uiText('Connecting…')
      ) : (
        <>
          <span className="sr-only">{uiText('Trying again automatically')}</span>
          <span aria-hidden="true">
            {uiText('Trying Again in %@ s').replace('%@', String(secondsLeft(due!, now)))}
          </span>
        </>
      )}
    </span>
  )
}
