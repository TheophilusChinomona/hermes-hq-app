import { useEffect, useState } from 'react'
import { secondsLeft } from '../shared/dictationLimit'
import { uiText } from '../shared/localization'
import { formatElapsed } from '../shared/talkDock'

/** How long this dictation runs, and a countdown before it stops by itself. */
export function DictationTime({ since, limit }: { since: number; limit: number }) {
  const elapsed = () => (performance.now() - since) / 1000
  const [now, tick] = useState(elapsed)
  useEffect(() => {
    const timer = window.setInterval(() => tick(elapsed()), 200)
    return () => window.clearInterval(timer)
  }, [since])
  const left = secondsLeft(now, limit)
  const counting = left !== undefined
  // Said once, not every second.
  const [said, say] = useState('')
  useEffect(() => {
    say(
      counting
        ? left === 1
          ? uiText('1 second left')
          : uiText('%@ seconds left').replace('%@', String(left))
        : '',
    )
  }, [counting])
  return (
    <>
      <time className={'talk-time' + (counting ? ' ending' : '')}>{formatElapsed(now)}</time>
      {counting && (
        <span className="dictation-left" aria-hidden>
          {left === 1 ? uiText('1 second left') : uiText('%@ seconds left').replace('%@', String(left))}
        </span>
      )}
      <span className="sr-only" role="alert">
        {said}
      </span>
    </>
  )
}
