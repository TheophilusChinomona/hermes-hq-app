import { uiText } from '../shared/localization'
import { memoRecovery, memoScope } from '../memoRecovery'
import { gatewayScope } from '../sessionReads'
import { pauseOnOutputChange, watchAudioSession } from '../audioOutput'
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { Mic, Play, Pause, Square, X, LockKeyhole, AudioLines } from 'lucide-react'
import { useLiveTool } from '../liveTools'
import {wordsMode} from '../shared/liveWords'
import { memoRecording, stopPlayback, stopSpeaking, type MemoClip } from '../voice'
import { memoSpeed,memoSpeedKey } from '../shared/voicePreferences'
import { get, pref, useHQ, modal, addFiles, send, toast, set } from '../store'
import { isRemote } from '../shared/availability'
import { attachmentLimitError, maxChatFiles } from '../shared/attachmentLimit'
import { fixDictation } from '../shared/talk'
import type { Attachment, FilePreview } from '../shared/types'
import type { LinkedTarget } from '../shared/linkedBots'
import { errorText } from '../shared/identity'
import {
  canSendMemo,
  peaks,
  memoDuration,
  memoGesture,
  memoRelease,
  memoWords,
  noSpeech,
  missingWords,
  offWords,
} from '../shared/voiceMemo'
import { Button, Dialog, Spinner, Toggle } from './ui'
import { releasePreview } from './MediaPlayer'
import './voiceMemo.css'

type Phase = 'idle' | 'starting' | 'hold' | 'locked' | 'decoding' | 'review'
type Gesture = {
  x: number
  y: number
  width: number
  down: boolean
  started?: number
  intent: ReturnType<typeof memoGesture>
}
type Result = 'discard' | 'send' | 'review'
const guardTime = 10

function Wave({ wave }: { wave: number[] }) {
  return (
    <span className="memo-wave" aria-hidden>
      {wave.map((v, i) => (
        <i key={i} style={{ height: Math.max(8, v) + '%' }} />
      ))}
    </span>
  )
}
function Speed({ value, change }: { value: number; change: (n: number) => void }) {
  return (
    <button
      type="button"
      className="memo-speed"
      aria-label={'Playback speed ' + value + ' times'}
      onClick={() => change(value === 1 ? 1.5 : value === 1.5 ? 2 : value === 2 ? 0.75 : 1)}
    >
      {value}×
    </button>
  )
}
function Review({ clip, rate, speed }: { clip: MemoClip; rate: number; speed: (rate: number) => void }) {
  const player = useRef<HTMLAudioElement>(null)
  useLayoutEffect(() => {
    const audio = player.current!
    const path = URL.createObjectURL(new Blob([clip.data], { type: 'audio/wav' }))
    audio.src = path
    const release = pauseOnOutputChange(audio)
    return () => {
      release()
      audio.pause()
      audio.removeAttribute('src')
      audio.load()
      URL.revokeObjectURL(path)
    }
  }, [clip])
  useLayoutEffect(() => {
    const audio = player.current!
    audio.defaultPlaybackRate = audio.playbackRate = rate
  }, [clip, rate])
  return (
    <>
      <div className="memo-level">
        <Wave wave={clip.wave} />
        <time>{memoDuration(Math.round(clip.seconds))}</time>
        <Speed value={rate} change={speed} />
      </div>
      <audio aria-label={uiText("Review voice memo")} ref={player} controls />
    </>
  )
}

type LinkedRecorder = {
  target: LinkedTarget
  label: string
  canSend: boolean
  draftKey: string
  canTranscribe: boolean
  close: () => void
  keep: (take: MemoClip, sendNow: boolean, current: () => boolean, transcript?: string, transcribe?: boolean) => Promise<void>
}

type RecorderProps = { profile: string; linked?: never } | { linked: LinkedRecorder; profile?: never }

export function VoiceMemo({ profile, linked }: RecorderProps) {
  const [{ key, sid }] = useState(() =>
    linked ? { key: crypto.randomUUID() } : { key: get().key, sid: get().threads[get().key]?.sid },
  )
  const [owner] = useState(() => gatewayScope(get().host, get().gatewayTabs?.id))
  const [scope] = useState(() => memoScope(owner, linked?.draftKey ?? key, profile, sid))
  const [saved] = useState(() => memoRecovery.get(scope))
  const recordingProfile = profile?.startsWith('room:') ? 'default' : profile
  const close = linked ? linked.close : () => modal()
  const prefs = useHQ((s) => s.prefs)
  const remote = useHQ((s) => !linked && isRemote(s.host))
  const name = useHQ((s) => linked?.label ?? s.bots.find((b) => b.id === profile)?.name)
  const ready = useHQ(
    (s) =>
      gatewayScope(s.host, s.gatewayTabs?.id) === owner && !s.host?.readOnly &&
      (linked
        ? s.modal === 'linkedChat' && s.linkedTarget === linked.target && !s.gatewayOpen
        : s.key === key &&
          !s.threads[key]?.readonly &&
          s.threads[key]?.profile === profile &&
          s.threads[key]?.sid === sid),
  )
  const [phase, show] = useState<Phase>(saved ? 'decoding' : 'idle')
  const [rate, speed] = useState(() => saved?.rate ?? memoSpeed(prefs.appearance[memoSpeedKey]))
  const [clip, stage] = useState<MemoClip>()
  const [confirm, ask] = useState(false)
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const [seconds, time] = useState(0)
  const [wave, change] = useState<number[]>([])
  const [partial,preview]=useState('')
  const [transcript, type] = useState<string | undefined>(saved?.transcript)
  const [automatic, auto] = useState(
    !saved && !linked &&
      prefs.memoTranscription !== false &&
      (!remote || !!prefs.gatewayTranscription || wordsMode(prefs, get().host?.platform === 'darwin') === 'mac'),
  )
  const gesture = useRef<Gesture | undefined>(undefined)
  const [cancelArmed, arm] = useState(false)
  const capture = useRef<Awaited<ReturnType<typeof memoRecording>> | undefined>(undefined)
  const version = useRef(0)
  const result = useRef<Result>('review')
  const live = ['starting', 'hold', 'locked'].includes(phase)
  const hasTake = phase !== 'idle'
  const safeSend = useHQ((s) => linked?.canSend ?? canSendMemo(s.threads[key], s.status === 'online'))
  const defaultSend = !linked && prefs.memoOnRelease !== false && safeSend
  const sendOnRelease = useRef(false)
  const primary = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    if (phase === 'locked' || phase === 'review' || confirm) primary.current?.focus({ preventScroll: true })
  }, [phase, confirm])
  function cancel() {
    memoRecovery.forget(scope)
    ++version.current
    gesture.current = undefined
    capture.current?.stop(true)
    capture.current = undefined
    arm(false)
    ask(false)
    stage(undefined)
    type(undefined)
    time(0)
    change([])
    show('idle')
    fail('')
  }
  useLayoutEffect(() => {
    const id = version.current
    if (saved) void saved.clip.then(take => {
      if (id !== version.current) return
      if (take && take.seconds >= 0.15) {
        stage(take)
        show('review')
        fail(take.interrupted || '')
      } else cancel()
    })
    return () => {
      version.current++
      const mic = capture.current
      if (mic) {
        memoRecovery.remember(scope, { clip: mic.done.catch(() => undefined) })
        mic.stop()
      }
    }
  }, [])
  useLayoutEffect(() => {
    if (clip) memoRecovery.remember(scope, { clip: Promise.resolve(clip), transcript, rate })
  }, [clip, transcript, rate, scope])
  useLayoutEffect(() => {
    if (!live) return
    set({ recording: key })
    return () => {
      if (get().recording === key) set({ recording: undefined })
    }
  }, [key, live])
  useLiveTool('note', live, () => {
    finish('review')
  })
  useEffect(() => {
    if (!hasTake) return
    return watchAudioSession(() => {
      // Revoking a held gesture must also win during decoding or transcription.
      sendOnRelease.current = false
      result.current = 'review'
    }, recordingProfile)
  }, [recordingProfile, hasTake])
  useEffect(() => {
    if (!ready) {
      sendOnRelease.current = false
      if (linked || get().modal === 'voiceMemo') close()
    }
  }, [ready])
  function finish(action: Result) {
    if (action === 'discard' || !capture.current) {
      cancel()
      return
    }
    if (!gesture.current) return
    result.current = action
    gesture.current = undefined
    show('decoding')
    capture.current.stop()
  }
  function dismiss() {
    if (busy || phase === 'decoding') return
    if (confirm) {
      ask(false)
      return
    }
    if (live) {
      finish('review')
      return
    }
    if (clip) toast('Memo kept for review in this window.')
    close()
  }
  function discard() {
    if ((clip?.seconds ?? seconds) >= guardTime) {
      if (live) finish('review')
      ask(true)
    } else cancel()
  }
  function stillHere(id: number) {
    const s = get()
    if (gatewayScope(s.host, s.gatewayTabs?.id) !== owner) return false
    if (linked)
      return (
        version.current === id &&
        s.modal === 'linkedChat' &&
        s.linkedTarget === linked.target &&
        !s.host?.readOnly &&
        !s.gatewayOpen
      )
    const t = s.threads[key]
    return (
      version.current === id &&
      s.key === key &&
      s.modal === 'voiceMemo' &&
      t?.profile === profile &&
      t.sid === sid &&
      !s.host?.readOnly &&
      !t.readonly &&
      !s.workspace
    )
  }
  async function words(take: MemoClip) {
    if (!recordingProfile) throw Error('Transcription is unavailable for this recording.')
    const limit = attachmentLimitError(take.data.byteLength, get().host?.attachmentLimitMB)
    if (limit) throw Error(limit)
    if(take.liveText)return memoWords(fixDictation(take.liveText,get().prefs.wordFixes))||noSpeech
    const current = get().prefs
    const local = take.onDevice || wordsMode(current, get().host?.platform === 'darwin') === 'mac'
    if ((local && !(take.fallback && current.gatewayFallback && current.gatewayTranscription)) ||
        ((remote || take.relay) && !(take.relay && current.gatewayTranscription)))
      throw Error('No live transcript. You can type one or send the audio alone.')
    const text = await window.hq.call('transcribe', {
      profile: recordingProfile,
      data: take.data,
      mime: 'audio/wav',
      relay: take.relay,
    })
    return memoWords(fixDictation(text, get().prefs.wordFixes)) || noSpeech
  }
  async function transcribe() {
    if (!clip || busy) return
    const id = version.current
    wait(true)
    fail('')
    try {
      const text = await words(clip)
      if (stillHere(id)) type(text)
    } catch (error) {
      if (stillHere(id)) fail(errorText(error))
    } finally {
      wait(false)
    }
  }
  async function keep(take: MemoClip, action: 'draft' | 'send' | 'release', heard?: string) {
    if (busy || !stillHere(version.current)) return
    if (get().gatewayOpen) {
      fail('Return to this chat before adding your memo.')
      return
    }
    const id = version.current
    const limit = attachmentLimitError(take.data.byteLength, get().host?.attachmentLimitMB)
    if (limit) return fail(limit)
    if (linked) {
      if (action === 'release') return
      wait(true)
      fail('')
      try {
        await linked.keep(take, action === 'send', () => stillHere(id), heard, automatic)
        memoRecovery.forget(scope)
      } catch (error) {
        if (stillHere(id)) fail(errorText(error))
      } finally {
        wait(false)
      }
      return
    }
    const origin = get().threads[key]
    if (origin.files.some((f) => f.memo) || origin.files.length >= maxChatFiles) {
      fail('Make space for a voice memo in the draft.')
      return
    }
    wait(true)
    fail('')
    try {
      let text = heard
      if (text === undefined && automatic) {
        try {
          text = await words(take)
          if (stillHere(id)) type(text)
        } catch {
          text = missingWords
        }
      }
      if (!stillHere(id)) return
      if (action === 'release' && !sendOnRelease.current) {
        fail('Recording interrupted. Review the memo before continuing.')
        return
      }
      const file = await window.hq.call('stageMemo', {
        data: take.data,
        wave: take.wave,
        transcript: text ?? missingWords,
      })
      if (!stillHere(id)) return
      const now = get().threads[key]
      const clean = canSendMemo(now, get().status === 'online') && !get().gatewayOpen
      // addFiles updates synchronously. Inspect the actual result before submitting.
      await addFiles([file], key)
      if (!stillHere(id)) return
      const updated = get().threads[key]
      if (!updated.files.some((f) => f.id === file.id)) {
        fail('Review your attachments and try again.')
        return
      }
      const sendNow =
        (action === 'send' || (action === 'release' && sendOnRelease.current)) &&
        clean &&
        !get().gatewayOpen &&
        updated.files.length === 1 &&
        canSendMemo({ ...updated, files: [] }, get().status === 'online')
      memoRecovery.forget(scope)
      modal()
      if (sendNow) await send(undefined, false, undefined, key)
      else toast('Voice memo added to the draft.')
    } catch (error) {
      if (stillHere(id)) fail(errorText(error))
    } finally {
      wait(false)
    }
  }
  // Only an authenticated Record Voice Memo intent can arm a hands-free
  // take. A normal menu action still opens the idle recorder.
  useEffect(() => {
    if (linked) return
    const request = get().shortcutMemo
    if (request?.key !== key) return
    const timer = window.setTimeout(() => {
      if (get().shortcutMemo !== request || get().modal !== 'voiceMemo' || get().key !== key) return
      set({ shortcutMemo: undefined })
      if (!saved && !document.hidden && document.hasFocus() && stillHere(version.current)) void begin()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [])
  async function begin(event?: PointerEvent<HTMLButtonElement>) {
    if (phase !== 'idle' || !ready || get().recording || busy || gesture.current || get().gatewayOpen) return
    if (event && (!event.isPrimary || event.button !== 0)) return
    stopPlayback()
    sendOnRelease.current = defaultSend
    const id = ++version.current
    event?.currentTarget.setPointerCapture(event.pointerId)
    const point: Gesture = {
      x: event?.clientX ?? 0,
      y: event?.clientY ?? 0,
      width: event?.currentTarget.parentElement?.clientWidth ?? 360,
      down: !!event,
      intent: 'hold',
    }
    gesture.current = point
    result.current = 'review'
    show('starting')
    fail('')
    change(Array(48).fill(0))
    time(0)
    preview('')
    try {
      const mic = await memoRecording(
        (n) => {
          if (version.current !== id) return
          change((old) => [...old.slice(-47), Math.round(n * 100)])
          if (point.started) time((performance.now() - point.started) / 1000)
        },
        recordingProfile,
        automatic,
        (text) => {
          if (version.current === id) preview(text)
        },
        () => stillHere(id),
      )
      if (!stillHere(id)) {
        mic.stop(true)
        await mic.done
        return
      }
      capture.current = mic
      point.started = performance.now()
      show(!point.down || point.intent === 'lock' ? 'locked' : 'hold')
      const data = await mic.done
      if (!stillHere(id)) return
      capture.current = undefined
      gesture.current = undefined
      arm(false)
      if (!data || data.seconds < 0.15) {
        cancel()
        fail('Hold the button a little longer or tap to record hands-free.')
        return
      }
      stage(data)
      show('review')
      if (data.interrupted) fail(data.interrupted + ' Review the recording before continuing.')
      else if ((result.current as Result) === 'send') await keep(data, 'release')
    } catch (error) {
      if (version.current === id) {
        cancel()
        fail(errorText(error))
      }
    }
  }
  function move(e: PointerEvent<HTMLButtonElement>) {
    const p = gesture.current
    if (!p?.down || p.intent === 'lock') return
    p.intent = memoGesture(p.width, e.clientX - p.x, e.clientY - p.y)
    arm(p.intent === 'cancel')
    if (p.intent === 'lock' && p.started) show('locked')
  }
  function up() {
    const p = gesture.current
    if (!p?.down) return
    p.down = false
    arm(false)
    const outcome = memoRelease(
      p.intent,
      p.started ? performance.now() - p.started : 0,
      sendOnRelease.current && defaultSend,
    )
    if (outcome === 'locked') {
      if (p.started) show('locked')
    } else if (outcome === 'discard') discard()
    else finish(outcome)
  }
  return (
    <Dialog
      label={uiText("Voice memo")}
      header
      className="memo-sheet"
      onClose={dismiss}
      footer={
        confirm ? (
          <>
            <button ref={primary} className="secondary" onClick={() => ask(false)}>
              Keep memo
            </button>
            <button
              className="danger"
              onClick={() => {
                cancel()
                close()
              }}
            >
              Discard memo
            </button>
          </>
        ) : (
          <>
            <button
              className="secondary"
              disabled={busy || phase === 'decoding'}
              onClick={() => {
                if (clip || live) discard()
                else close()
              }}
            >
              {clip || live ? uiText("Discard") : uiText("Cancel")}
            </button>
            {clip && (
              <button
                ref={primary}
                className={safeSend ? 'secondary' : 'primary'}
                disabled={busy}
                onClick={() => void keep(clip, 'draft', transcript)}
              >
                {uiText("Add to draft")}
              </button>
            )}
            {clip && safeSend && (
              <button className="primary" disabled={busy} onClick={() => void keep(clip, 'send', transcript)}>
                Send memo
              </button>
            )}
          </>
        )
      }
    >
      <div className="dialog-body">
        <strong className="ellipsis">{name}</strong>
        {confirm && <p role="alert">{uiText("Discard this recording?")}</p>}
        {phase === 'decoding' && <Spinner />}
        {!clip && phase !== 'decoding' && (
          <>
            <p>
              {defaultSend ? 'Hold for a second and release to send.' : 'Hold and release to review.'} Slide
              left to cancel or up to lock. Tap once for hands-free recording.
            </p>
            <div className="memo-level">
              {phase === 'locked' && <LockKeyhole size={17} />}
              <Wave wave={wave} />
              <time>{memoDuration(seconds)}</time>
              {phase !== 'locked' && (
                <button
                  type="button"
                  className={'memo-mic' + (live ? ' live' : '')}
                  aria-label={uiText("Record voice memo")}
                  data-focus
                  onPointerDown={(e) => void begin(e)}
                  onPointerMove={move}
                  onPointerUp={up}
                  onPointerCancel={() => {
                    if (gesture.current?.down) finish('review')
                  }}
                  onLostPointerCapture={() => {
                    if (gesture.current?.down && gesture.current.intent !== 'lock') finish('review')
                  }}
                  onClick={(e) => {
                    if (!e.detail && phase === 'idle') void begin()
                  }}
                >
                  <Mic size={21} />
                </button>
              )}
              {phase === 'locked' && (
                <button
                  type="button"
                  className="memo-mic live"
                  ref={primary}
                  aria-label={uiText("Stop recording")}
                  onClick={() => finish('review')}
                >
                  <Square size={18} fill="currentColor" />
                </button>
              )}
            </div>
            <span role="status" aria-label={uiText("Microphone state")}>
              {phase === 'starting'
                ? 'Starting microphone…'
                : cancelArmed
                  ? 'Release to cancel'
                  : phase === 'hold'
                    ? 'Recording…'
                    : phase === 'locked'
                      ? 'Recording hands-free'
                      : ''}
            </span>
          </>
        )}
        {live && partial && <p aria-live="polite" className="ellipsis">{partial}</p>}
        {clip && !confirm && (
          <>
            <Review clip={clip} rate={rate} speed={speed} />
            {linked && !linked.canTranscribe ? null : transcript !== undefined ? (
              <label>
                {uiText("Transcript")}
                <textarea
                  autoFocus
                  className="field"
                  value={transcript}
                  onChange={(e) => type(e.target.value)}
                  disabled={busy}
                  maxLength={40000}
                />
              </label>
            ) : (
              <div className="memo-actions">
                {!linked && <button className="secondary" disabled={busy} onClick={() => void transcribe()}>
                  Transcribe memo
                </button>}
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={() => {
                    fail('')
                    type('')
                  }}
                >
                  Type transcript
                </button>
              </div>
            )}
          </>
        )}
        {busy && <Spinner />}
        {(!linked || linked.canTranscribe) && !confirm && transcript === undefined && (
          <div className="memo-option">
            {uiText("Include transcript")}
            <Toggle label={uiText("Include transcript")} on={automatic} change={auto} disabled={busy || live} />
          </div>
        )}
        {!confirm && (
          <small>
            {linked
              ? automatic && transcript === undefined ? 'Adding or sending this memo sends audio to the linked gateway for transcription. ' : 'Audio stays here until you send. '
              : transcript === undefined && automatic
                ? wordsMode(prefs, get().host?.platform === 'darwin') === 'mac'
                  ? prefs.gatewayFallback && prefs.gatewayTranscription
                    ? 'If this Mac hears no words, the gateway transcribes the recording. '
                    : 'This Mac transcribes while you record. '
                  : remote
                    ? 'Transcription sends audio to this gateway’s speech service. '
                    : 'Hermes uses this Bot’s speech service for transcripts. '
                : ''}
            {safeSend ? 'Add to draft to include a caption.' : 'Review your draft before sending.'}
          </small>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  )
}

type MemoPlayerProps =
  | { file: Attachment; chatKey?: string; open: () => void; remove?: () => void }
  | { take: MemoClip; remove?: () => void }

export function MemoPlayer(props: MemoPlayerProps) {
  const { file, chatKey, open } = 'file' in props ? props : {}
  const take = 'take' in props ? props.take : undefined
  const { remove } = props
  const audio = useRef<HTMLAudioElement>(null)
  const clip = useRef<FilePreview | undefined>(undefined)
  const epoch = useRef(0)
  const [playing, play] = useState(false)
  const [busy, wait] = useState(false)
  const [localSpeed, changeSpeed] = useState(1)
  const speed = useHQ((s) => (take ? localSpeed : memoSpeed(s.prefs.appearance[memoSpeedKey])))
  useEffect(()=>{if(audio.current)audio.current.playbackRate=speed},[speed])
  const [progress, update] = useState(0)
  const [length, duration] = useState(take?.seconds ?? file?.memo?.seconds ?? 0)
  const [wave, change] = useState(take?.wave ?? file?.memo?.wave)
  const text = file?.memo?.transcript
  const active = useHQ((s) => (chatKey ? s.key === chatKey || s.reply?.key === chatKey : true))
  useEffect(() => {
    if (!active) return
    const element = audio.current
    const release = element && pauseOnOutputChange(element)
    // A linked draft can only play the in-memory take. It has no path,
    // preview ticket or permission to inspect files in this window.
    const url = take && URL.createObjectURL(new Blob([take.data], { type: 'audio/wav' }))
    if (element && url) element.src = url
    return () => {
      release?.()
      ++epoch.current
      if (element) {
        element.pause()
        element.removeAttribute('src')
        element.load()
      }
      play(false)
      wait(false)
      if (url) URL.revokeObjectURL(url)
      releasePreview(clip.current)
      clip.current = undefined
    }
  }, [active, file?.path, take])
  async function listen() {
    const player = audio.current
    if (!player || busy || (!take && !file?.path) || !active) return
    if (!player.paused) {
      player.pause()
      return
    }
    const id = epoch.current
    wait(true)
    try {
      if (file?.path && !clip.current) {
        const { host, threads } = get(),
          t = threads[chatKey ?? get().key]
        const remote = isRemote(host) && file.id.startsWith('path:')
        if (remote && !t?.sid) throw Error('Reopen this memo in its original chat.')
        const result = remote
          ? await window.hq.call('remotePreview', { profile: t.profile, sid: t.sid!, path: file.path })
          : await window.hq.call('inspect', { path: file.path })
        if (id !== epoch.current) {
          releasePreview(result)
          return
        }
        if (result.type !== 'audio' || !result.data) {
          releasePreview(result)
          throw Error('This memo is no longer available.')
        }
        clip.current = result
        if (result.ticket) player.crossOrigin = 'anonymous'
        player.src = result.data
        if (!wave && result.size <= 24 * 1024 * 1024)
          void waveform(result)
            .then((samples) => {
              if (id === epoch.current && samples) change(samples)
            })
            .catch(() => {})
      }
      stopSpeaking()
      player.playbackRate = speed
      document.querySelectorAll<HTMLAudioElement>('.memo-playback audio').forEach((a) => {
        if (a !== player) a.pause()
      })
      await player.play()
    } catch (e) {
      if (id === epoch.current) toast(e)
    } finally {
      if (id === epoch.current) wait(false)
    }
  }
  return (
    <div className="memo-playback" data-keep-history={busy || playing || progress > 0 || undefined}>
      <audio
        ref={audio}
        onPlay={() => play(true)}
        onPause={() => play(false)}
        onEnded={() => {
          play(false)
          update(0)
        }}
        onTimeUpdate={(e) => update(e.currentTarget.currentTime)}
        onDurationChange={(e) => {
          if (Number.isFinite(e.currentTarget.duration)) duration(e.currentTarget.duration)
        }}
      />
      <div className="memo-level">
        <Button
          label={playing ? uiText("Pause voice memo") : uiText("Play voice memo")}
          icon={playing ? Pause : Play}
          disabled={busy || file?.cached || !active}
          onClick={() => void listen()}
        />
        <div className="memo-scrub">
          {wave?.length ? <Wave wave={wave} /> : <AudioLines aria-hidden size={18} />}
          <input
            aria-label={uiText("Seek in voice memo")}
            type="range"
            min={0}
            step={0.1}
            max={length || 0}
            disabled={(!take && !clip.current) || !length}
            value={progress}
            onChange={(e) => {
              if (audio.current) audio.current.currentTime = Number(e.target.value)
            }}
          />
        </div>
        <time>{length || progress ? memoDuration(Math.round(Math.max(0, length - progress))) : '—'}</time>
        <Speed
          value={speed}
          change={(v) => {
            if (take) changeSpeed(v)
            else pref({appearance:{...get().prefs.appearance,[memoSpeedKey]:v}})
            if (audio.current) audio.current.playbackRate = v
          }}
        />
        {remove && <Button icon={X} plain label={uiText("Remove voice memo")} onClick={remove} />}
      </div>
      {open ? (
        <button
          className="memo-title"
          disabled={file?.cached}
          onClick={() => {
            audio.current?.pause()
            open()
          }}
        >
          {uiText("Voice memo")}
        </button>
      ) : (
        <span>{uiText("Voice memo")}</span>
      )}
      {text && (
        <details>
          <summary>{uiText("Transcript")}</summary>
          <p>
            {text === missingWords
              ? uiText("No transcript")
              : text === offWords
                ? uiText("Speech-to-text is off on this gateway.")
                : text}
          </p>
        </details>
      )}
    </div>
  )
}

async function waveform(preview: FilePreview) {
  const bytes = preview.ticket ? await window.hq.call('memoAudio', { ticket: preview.ticket }) : undefined
  if (!bytes) return
  const decoded = await new OfflineAudioContext(1, 1, 8000).decodeAudioData(bytes)
  return peaks(decoded.getChannelData(0))
}
