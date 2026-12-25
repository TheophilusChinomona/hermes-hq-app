import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowDown, PhoneOff } from 'lucide-react'
import { uiText } from '../shared/localization'
import { callTimer } from '../shared/phoneCards'
import type { PhoneCall } from '../shared/phone'

/** Counts from the answer, or from the dial while the phone rings. It stands still once the call is ending. */
export function CallTimer({ call }: { call: PhoneCall }) {
  const [now, tick] = useState(() => Date.now())
  const running = call.state !== 'ending' && call.state !== 'uncertain'
  useEffect(() => {
    if (!running) return
    tick(Date.now())
    const timer = window.setInterval(() => tick(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [running])
  return (
    <time className="phone-timer">
      {callTimer(call.answered ?? call.created, running ? now : (call.ended ?? now))}
    </time>
  )
}

const settle = 450
/** A call that somebody answered ends only after a second, separate click. Keep Call takes the red button's place, so a
 * click that keeps landing there never ends the call. While it rings, or to end it again, one click is enough. */
export function EndCall({ call, disabled, end }: { call: PhoneCall; disabled: boolean; end: () => void }) {
  const [asking, ask] = useState<'pointer' | 'keyboard'>()
  const [ready, settled] = useState(false)
  const keep = useRef<HTMLButtonElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const live = call.state === 'talking'
  useEffect(() => {
    if (!live) ask(undefined)
  }, [live])
  useEffect(() => {
    if (!asking) return
    settled(false)
    const ready = window.setTimeout(() => settled(true), settle)
    // Left alone, the question goes away. Somebody using the keyboard gets longer.
    const over = window.setTimeout(() => ask(undefined), asking === 'pointer' ? 4000 : 20000)
    return () => {
      window.clearTimeout(ready)
      window.clearTimeout(over)
    }
  }, [asking])
  useEffect(() => {
    if (ready) keep.current?.focus()
  }, [ready])
  const back = () => {
    ask(undefined)
    requestAnimationFrame(() => button.current?.focus())
  }
  if (asking && live)
    return (
      <div
        className="phone-end"
        role="group"
        aria-label={uiText('End This Call?')}
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return
          e.preventDefault()
          e.stopPropagation()
          back()
        }}
      >
        <span role="alert">{uiText('End This Call?')}</span>
        <button
          className="secondary danger"
          disabled={!ready || disabled}
          onClick={() => {
            ask(undefined)
            end()
          }}
        >
          {uiText('End Call')}
        </button>
        <button className="secondary" ref={keep} disabled={!ready} onClick={back}>
          {uiText('Keep Call')}
        </button>
      </div>
    )
  const ringing = call.state === 'dialing' || call.state === 'ringing'
  return (
    <button
      className="secondary danger"
      ref={button}
      disabled={disabled}
      onClick={(e) => (live ? ask(e.detail ? 'pointer' : 'keyboard') : end())}
    >
      <PhoneOff size={14} />
      {ringing ? uiText('Cancel Call') : uiText('End call')}
    </button>
  )
}

const nearEnd = 32
export function CallTranscript({ call, active }: { call: PhoneCall; active: boolean }) {
  const box = useRef<HTMLDivElement>(null)
  const [following, follow] = useState(true)
  const newest = () => box.current?.scrollTo({ top: box.current.scrollHeight })
  useLayoutEffect(() => {
    if (active && following) newest()
  }, [call.transcript, active, following])
  return (
    <div className="phone-transcript-frame">
      <div
        className="phone-transcript"
        ref={box}
        tabIndex={0}
        onScroll={(e) => {
          const { scrollHeight, scrollTop, clientHeight } = e.currentTarget
          follow(scrollHeight - scrollTop - clientHeight <= nearEnd)
        }}
      >
        {call.truncated && <p className="hint">{uiText('Showing the last 300 lines.')}</p>}
        {call.transcript.map((line, i) => (
          <p key={i}>
            {line.question && (
              <>
                <strong>{uiText('Assistant asked')}</strong> {line.question}
                <br />
              </>
            )}
            <strong>{line.speaker}</strong> {line.text}
          </p>
        ))}
      </div>
      {active && !following && (
        <button
          className="secondary phone-newest"
          onClick={() => {
            follow(true)
            newest()
            box.current?.focus({ preventScroll: true })
          }}
        >
          <ArrowDown size={14} />
          {uiText('Jump to Newest')}
        </button>
      )}
    </div>
  )
}
