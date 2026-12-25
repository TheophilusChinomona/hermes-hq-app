import { uiText } from '../shared/localization'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  AudioLines,
  Check,
  CirclePause,
  Copy,
  Maximize2,
  MessageSquare,
  Mic,
  MicOff,
  PhoneOff,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react'
import { get, modal, selectBot, toast, useHQ } from '../store'
import { talkIdle, type TalkIdle } from '../shared/talkIdle'
import { micRefused, sentence, type TalkStop } from '../shared/talkDock'
import { copyDetails } from '../shared/voiceReport'
import { noteTalkStop, voiceEvents } from '../voiceEvents'
import { windowHidden } from '../windowVisibility'
import { AudioMenu } from './AudioMenu'
import { Elapsed, useTalkPlace } from './TalkDock'
import { Button } from './ui'
import './talkBar.css'

export type TalkNotice = { title: string; message: string; detail?: string }
/** What a conversation that stopped by itself says. The words are the iPhone's. */
export function talkNotice(stop: TalkStop, name: string): TalkNotice {
  const reason = sentence(uiText(stop.reason))
  return stop.kind === 'paused'
    ? {
        title: uiText('Voice Paused'),
        message: reason + ' ' + uiText('Your chat with %@ is saved.').replace('%@', () => name),
        detail: stop.detail,
      }
    : { title: uiText('Voice Stopped'), message: reason, detail: stop.detail }
}

export function CopyDetails({ notice }: { notice: TalkNotice }) {
  const [copied, mark] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => mark(false), 2000)
    return () => clearTimeout(timer)
  }, [copied])
  return (
    <Button
      plain
      icon={copied ? Check : Copy}
      label={copied ? uiText('Copied') : uiText('Copy Details')}
      onClick={() =>
        void navigator.clipboard
          .writeText(copyDetails(notice, voiceEvents()))
          .then(() => mark(true))
          .catch(toast)
      }
    />
  )
}

/** The switch in System Settings that has to be turned on first. */
export function MicrophoneSettings({ stop }: { stop: TalkStop }) {
  return micRefused(stop.reason) ? (
    <button
      className="secondary"
      onClick={() => void window.hq.call('microphoneAccess', { open: true }).catch(toast)}
    >
      {uiText('Open System Settings')}
    </button>
  ) : null
}
/** Resume, or Try Again after a failure. */
export function ResumeTalk({
  stop,
  disabled,
  resume,
  again,
}: {
  stop: TalkStop
  disabled?: boolean
  resume: () => void
  /** The label in the dialog. */
  again?: string
}) {
  return (
    <>
      <MicrophoneSettings stop={stop} />
      <button className="secondary" data-resume disabled={disabled} onClick={resume}>
        {again ?? (stop.kind === 'paused' ? uiText('Resume') : uiText('Try Again'))}
      </button>
    </>
  )
}

/** A conversation that is not in the dialog. In its own chat it sits above the message field. Elsewhere it stays above
 * every page. */
export function TalkBar({
  label,
  name,
  status,
  words,
  since,
  level,
  mute,
  center,
  audio,
  stopped,
  end,
  away,
  children,
}: {
  label: string
  name: string
  status: ReactNode
  /** What the person is saying. */
  words?: string
  since?: number
  /** The microphone, from 0 to 1. */
  level?: number
  mute?: { on: boolean; paused?: boolean; disabled?: boolean; toggle: () => void }
  center?: { icon: LucideIcon; label: string; disabled?: boolean; action: () => void }
  audio?: { silent: boolean; quiet: (silent: boolean) => void }
  stopped?: TalkStop & { resume: () => void; disabled?: boolean }
  end?: () => void
  /** The chat it belongs to, while another one is in front. */
  away?: { profile: string; sid: string }
  children?: ReactNode
}) {
  const place = useTalkPlace()
  const notice = stopped && talkNotice(stopped, name)
  const stopKind = stopped?.kind
  useEffect(() => {
    noteTalkStop(stopKind)
    return () => noteTalkStop()
  }, [stopKind])
  const Sign = stopped?.kind === 'paused' ? CirclePause : TriangleAlert
  return createPortal(
    <div
      className={
        'paused-voice call-controls talk-bar' + (place ? '' : ' floating-call') + (notice ? ' stopped' : '')
      }
      role="group"
      aria-label={label}
    >
      {notice ? (
        <>
          <Sign className={stopped!.kind} size={18} aria-hidden />
          <span role="status">
            <strong>{place ? notice.title : name + ' · ' + notice.title}</strong>
            {place && <span>{notice.message}</span>}
            {place && notice.detail && <small>{notice.detail}</small>}
          </span>
          <CopyDetails notice={notice} />
          <ResumeTalk stop={stopped!} disabled={stopped!.disabled} resume={stopped!.resume} />
        </>
      ) : (
        <>
          {level === undefined ? (
            <AudioLines className="talk-sign" size={18} aria-hidden />
          ) : (
            <Level value={mute?.on ? 0 : level} />
          )}
          <span role="status" className="ellipsis">
            {name} · {status}
          </span>
          {since !== undefined && <Elapsed since={since} />}
          {place && (
            <span className="talk-words ellipsis" dir="auto">
              {words}
            </span>
          )}
          {children}
          {place && audio && <AudioMenu plain {...audio} />}
          {mute && (
            <Button
              plain
              data-mute
              disabled={mute.disabled}
              label={mute.on ? uiText('Unmute microphone') : uiText('Mute microphone')}
              icon={mute.on || mute.paused ? MicOff : Mic}
              onClick={mute.toggle}
            />
          )}
          {place && center && (
            <Button
              plain
              icon={center.icon}
              label={center.label}
              disabled={center.disabled}
              onClick={center.action}
            />
          )}
        </>
      )}
      {!place && away && (
        <Button
          plain
          icon={MessageSquare}
          label={uiText('Return to the conversation')}
          onClick={() => void selectBot(away.profile, away.sid).catch(toast)}
        />
      )}
      {place && !notice ? (
        <Button plain icon={Maximize2} label={uiText('Open call')} onClick={() => modal('voice')} />
      ) : (
        <button className="secondary" onClick={() => modal('voice')}>
          {uiText('Open call')}
        </button>
      )}
      {end &&
        (notice ? (
          <button className="secondary" data-end onClick={end}>
            {uiText('Done')}
          </button>
        ) : (
          <Button className="hang-up" icon={PhoneOff} label={uiText('End call')} onClick={end} />
        ))}
    </div>,
    place ?? document.body,
  )
}
const weights = [0.5, 0.78, 1, 0.78, 0.5]
function Level({ value }: { value: number }) {
  return (
    <span className="talk-level" aria-hidden>
      {weights.map((weight, i) => (
        <i key={i} style={{ transform: `scaleY(${0.25 + Math.min(0.75, value * weight)})` }} />
      ))}
    </span>
  )
}

/** The chat a conversation belongs to. A new chat gets another key with its first message, also between two renders. */
export function useCallChat() {
  useHQ((s) => s.liveTalkKey)
  const [chat] = useState(() => {
    let key = get().liveTalkKey ?? get().key
    return () => {
      const { liveTalkKey, threads } = get()
      if (liveTalkKey && liveTalkKey !== key && key.includes('::draft-') && !threads[key]) key = liveTalkKey
      return key
    }
  })
  return chat
}

/** Pause a conversation nobody is in. Returns what to call when the person was heard. */
export function useTalkIdle(
  active: boolean,
  state: { muted: boolean; waiting: boolean },
  pause: (reason: string) => void,
) {
  const idle = useRef<TalkIdle>({ heardAt: 0 })
  const latest = useRef({ ...state, pause })
  latest.current = { ...state, pause }
  useEffect(() => {
    if (!active) return
    idle.current = { heardAt: Date.now() }
    const timer = window.setInterval(() => {
      const { muted, waiting, pause } = latest.current
      const next = talkIdle(idle.current, {
        now: Date.now(),
        muted,
        waiting,
        away: windowHidden() || !document.hasFocus(),
      })
      idle.current = next
      if (next.reason === 'silence') pause(uiText('Paused after 2 minutes of silence'))
      else if (next.reason === 'muted') pause(uiText('Paused after 10 minutes with the microphone muted'))
    }, 5000)
    return () => window.clearInterval(timer)
  }, [active])
  return () => {
    idle.current = { ...idle.current, heardAt: Date.now() }
  }
}
