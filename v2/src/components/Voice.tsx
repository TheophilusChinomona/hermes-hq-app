import { uiText } from '../shared/localization'
import { isPolish } from '../shared/talkEndpoint'
import { autoReadable, talkEngine, talkOpening } from '../shared/voicePreferences'
import {LiveVoice} from './LiveVoice'
import { createPortal } from 'react-dom'
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { Check, Mic, MicOff, Minimize2, PhoneOff, Square, Volume2, VolumeX } from 'lucide-react'
import type { Bot, Thread } from '../shared/types'
import { errorText } from '../shared/identity'
import { Prompt } from './Prompts'
import { promptReview } from '../shared/questions'
import { stopTalk, talkQuestion } from '../shared/talk'
import { set, get, interrupt, modal, send, toast, update, useHQ } from '../store'
import { record, speak, stopSpeaking, type Recording } from '../voice'
import { watchAudioSession, watchOutput } from '../audioOutput'
import { Button, Dialog } from './ui'
import { Face } from './Face'
import { useLiveTool } from '../liveTools'

type Stage =
  | 'Connecting'
  | 'Listening'
  | 'Transcribing'
  | 'Thinking'
  | 'Speaking'
  | 'Paused'
  | 'Call paused'
  | 'Question'
type AnswerState = 'idle' | 'reading' | 'starting' | 'recording' | 'transcribing'
export function Voice({ bot, t }: { bot: Bot; t: Thread }) {
  const [engine]=useState(()=>talkEngine(get().prefs,bot.id))
  const [standard,useStandard]=useState(false)
  if(!standard&&!bot.members&&engine!=='standard')
    return <LiveVoice key={bot.id} bot={bot} t={t} engine={engine} standard={()=>useStandard(true)}/>
  return <StandardVoice bot={bot} t={t}/>
}
function StandardVoice({bot,t}:{bot:Bot;t:Thread}){
  const [stage, change] = useState<Stage>('Connecting'),
    [error, fail] = useState('')
  const [partial, showWords] = useState('')
  const [level, meter] = useState(0),
    [muted, mute] = useState(false),
    [silent, quiet] = useState(false)
  const recording = useRef<Recording>(undefined)
  const opening = useRef(false)
  const attempt = useRef(0),
    request = useRef(false)
  const [key] = useState(() => get().key)
  const [compact, minimize] = useState(false)
  const monitoring = !compact && stage !== 'Call paused'
  const [answer, answering] = useState<AnswerState>('idle')
  const session = useRef(t.sid)
  const recordingElsewhere = useHQ((s) => !!s.recording)
  const current = useHQ(
    (s) =>
      s.key === key &&
      !s.gatewayOpen &&
      !s.workspace &&
      !s.host?.readOnly &&
      (!session.current || session.current === t.sid),
  )
  const question = talkQuestion(t)
  const review =
    question && JSON.stringify([t.sid, question.frame, question.expiresAt, promptReview(question)])
  const prior = useRef<string>(undefined)
  const dictating = answer !== 'idle' && answer !== 'reading'
  const online = useHQ((s) => s.status === 'online')
  const last = useRef(t.rows.at(-1)?.id)
  const spoken = useRef<{ run: string; text: string }>(undefined)
  const acknowledgement = useRef<number>(undefined)
  const speakerOff = useRef(false)
  speakerOff.current = silent
  function play(text: string) {
    clearTimeout(acknowledgement.current)
    const id = ++attempt.current
    change('Speaking')
    void speak(text, bot.id)
      .then(() => {
        // The final message may have arrived while the opening was playing.
        if (attempt.current === id) change(spoken.current ? 'Thinking' : 'Connecting')
      })
      .catch((e) => {
        if (attempt.current === id) pause(e)
      })
  }
  function stop() {
    clearTimeout(acknowledgement.current)
    attempt.current++
    if (spoken.current) request.current = false
    spoken.current = undefined
    opening.current = false
    recording.current?.stop(true)
    recording.current = undefined
    answering('idle')
    meter(0)
    stopSpeaking()
  }
  function pause(e: unknown) {
    request.current = false
    spoken.current = undefined
    fail(errorText(e))
    change('Call paused')
    meter(0)
  }
  useLiveTool('voice', true, () => {
    stop()
    if (get().modal === 'voice') modal()
  })
  useEffect(
    () => () => {
      stop()
      set({ talkMuted: undefined })
    },
    [],
  )
  useEffect(() => set({ talkMuted: muted || compact }), [muted, compact])
  useEffect(() => {
    if (!monitoring) return
    const interruptCall = (reason: string) => {
      if (get().modal !== 'voice') return
      stop()
      pause(reason)
    }
    const session = watchAudioSession(interruptCall, bot.id)
    const output = watchOutput(() =>
      interruptCall('Audio output changed. Check your speakers before continuing.'),
    )
    return () => {
      session()
      output()
    }
  }, [bot.id, monitoring])
  useLayoutEffect(() => {
    if (compact) document.querySelector<HTMLButtonElement>('#paused-voice [data-resume]')?.focus()
  }, [compact])
  useEffect(() => {
    if (!question?.expiresAt) return
    const deadline = question.expiresAt
    const expire = () => {
      if (Date.now() < deadline) return
      stop()
      modal()
      toast('The request expired. Review it in chat.')
    }
    const timer = setTimeout(expire, Math.min(2_000_000_000, Math.max(0, deadline - Date.now() + 1)))
    return () => clearTimeout(timer)
  }, [review])
  function minimizeCall() {
    stop()
    change('Paused')
    minimize(true)
  }
  useEffect(() => {
    session.current ??= t.sid
    if (!current || bot.id !== t.profile) {
      stop()
      if (get().modal === 'voice') modal()
      return
    }
    if (t.prompts.length && !question) {
      stop()
      modal()
      toast('Review the request in chat to continue.')
      return
    }
    if (compact) return
    if (
      !online ||
      t.readonly ||
      t.error ||
      t.branch ||
      t.held ||
      t.queued.length ||
      t.loading ||
      t.cachedAt ||
      t.archived
    ) {
      stop()
      pause(online ? 'Review pending work in chat before continuing.' : 'Reconnect to continue the call.')
      return
    }
    if (stage === 'Call paused') return
    if (review !== prior.current) {
      prior.current = review
      stop()
      fail('')
      change(question ? 'Question' : 'Connecting')
      return
    }
    if (question) {
      if (stage !== 'Question') change('Question')
      return
    }
    if (spoken.current && (t.activity === 'Stopping…' || silent)) {
      stop()
      change('Connecting')
      return
    }
    if (spoken.current && stage === 'Speaking') {
      const row = t.rows.findLast(m => m.role === 'assistant' || m.role === 'error')
      if (!row || row.run !== spoken.current.run || !row.text.trimStart().startsWith(spoken.current.text) ||
          row.commentary || row.stopped || (!row.pending && !autoReadable(row))) {
        stop()
        pause('The reply changed. Review it in chat before continuing.')
        return
      }
    }
    if (stage === 'Speaking' || stage === 'Transcribing' || stage === 'Listening' || opening.current)
      return
    if (t.running || t.submitting) {
      const row = t.rows.at(-1)
      const stream = t.segmentBuffer
      if (request.current && !spoken.current && !silent && !t.submitting && !bot.members &&
          t.activity === 'Writing…' && row?.run && row.run === t.turn?.id &&
          row.id === t.streamId && stream?.id === row.id && !stream.incomplete && !stream.deferSpeech) {
        const text = talkOpening(row, stream.source)
        if (text) {
          spoken.current = { run: row.run, text }
          play(text)
          return
        }
      }
      change('Thinking')
      return
    }
    if (request.current) {
      request.current = false
      const opening = spoken.current
      spoken.current = undefined
      const message = t.rows.findLast((m) => m.role === 'assistant' || m.role === 'error')
      if (!message || message.id === last.current || t.rows.at(-1)?.delivery) {
        pause('No reply received. Check the conversation before continuing.')
        return
      }
      last.current = message.id
      if (message.role === 'error') {
        pause(message.text)
        return
      }
      if (!silent && autoReadable(message)) {
        const text = message.text.trimStart()
        if (opening && (message.run !== opening.run || !text.startsWith(opening.text))) {
          pause('The reply changed. Review it in chat before continuing.')
          return
        }
        const rest = opening ? text.slice(opening.text.length).trimStart() : text
        if (rest) {
          play(rest)
          return
        }
      }
    }
    if (muted) {
      change('Paused')
      return
    }
    const id = ++attempt.current
    opening.current = true
    const listen = async () => {
      showWords('')
      const rec = await record(
        bot.id,
        true,
        (n) => {
          if (attempt.current === id) meter(n)
        },
        (words) => { if (attempt.current === id) showWords(words) },
        () => attempt.current === id,
      )
      if (id !== attempt.current) {
        rec.stop(true)
        await rec.done
        return
      }
      opening.current = false
      recording.current = rec
      change('Listening')
      const text = await rec.done
      if (id !== attempt.current || get().key !== key || get().modal !== 'voice') return
      recording.current = undefined
      meter(0)
      if (!text.trim()) {
        change('Connecting')
        return
      }
      if (stopTalk(text)) {
        stop()
        modal()
        return
      }
      const thread = get().threads[key]
      if (
        !thread ||
        thread.profile !== bot.id ||
        thread.sid !== t.sid ||
        thread.running ||
        thread.submitting ||
        thread.error ||
        thread.loading ||
        thread.cachedAt ||
        thread.archived ||
        thread.readonly ||
        thread.held ||
        thread.branch ||
        thread.queued.length ||
        thread.prompts.length ||
        get().status !== 'online' ||
        get().gatewayOpen
      ) {
        pause('Chat is busy. Return to chat to continue.')
        return
      }
      last.current = thread.rows.findLast((m) => m.role === 'assistant' || m.role === 'error')?.id
      request.current = true
      change('Thinking')
      clearTimeout(acknowledgement.current)
      if (get().prefs.shortAcknowledgement !== false && !speakerOff.current) {
        acknowledgement.current = window.setTimeout(() => {
          const state = get()
          const head = state.threads[key]
          if (attempt.current !== id || !request.current || speakerOff.current || spoken.current ||
              state.modal !== 'voice' || state.key !== key || state.prefs.shortAcknowledgement === false ||
              !head?.running || head.sid !== thread.sid || head.prompts.length || head.activity === 'Stopping…') return
          void speak(isPolish(text) ? 'Mhm, chwilę.' : 'Mhm, one moment.', bot.id).catch(() => {})
        }, 700)
      }
      await send(text, true, undefined, key)
    }
    void listen().catch((e) => {
      if (attempt.current === id) {
        opening.current = false
        recording.current = undefined
        pause(e)
      }
    })
  }, [
    stage,
    muted,
    silent,
    online,
    current,
    compact,
    review,
    bot.id,
    t.profile,
    t.sid,
    t.readonly,
    t.loading,
    t.cachedAt,
    t.archived,
    t.error,
    t.branch,
    t.held,
    t.queued.length,
    t.running,
    t.activity,
    t.segmentBuffer,
    t.submitting,
    t.prompts.length,
  ])
  async function readQuestion() {
    if (!question || silent || answer !== 'idle') return
    const id = ++attempt.current
    answering('reading')
    fail('')
    try {
      await speak([question.detail || question.toolExplanation, question.title, ...(question.choices ?? [])].filter(Boolean).join(' '), bot.id)
    } catch (e) {
      if (id === attempt.current) fail(errorText(e))
    } finally {
      if (id === attempt.current) answering('idle')
    }
  }
  async function dictate() {
    if (!question || muted || answer !== 'idle') return
    const id = ++attempt.current
    fail('')
    answering('starting')
    try {
      const rec = await record(
        bot.id,
        true,
        (n) => {
          if (id === attempt.current) meter(n)
        },
        undefined,
        () => id === attempt.current,
      )
      if (id !== attempt.current) {
        rec.stop(true)
        await rec.done
        return
      }
      recording.current = rec
      answering('recording')
      const words = (await rec.done).trim()
      if (id !== attempt.current) return
      const s = get()
      const thread = s.threads[key]
      if (
        !thread ||
        s.modal !== 'voice' ||
        s.status !== 'online' ||
        s.gatewayOpen ||
        s.host?.readOnly ||
        s.key !== key ||
        thread.profile !== bot.id ||
        thread.sid !== t.sid ||
        talkQuestion(thread) !== question
      )
        return
      if (!words) return fail('No speech detected. Try again or type your answer.')
      if (stopTalk(words)) {
        stop()
        modal()
        return
      }
      const draft = question.draft ?? { answer: '', answers: {}, picks: {} }
      const text = [draft.answer.trimEnd(), words].filter(Boolean).join(' ')
      update(key, (old) => ({
        ...old,
        prompts: old.prompts.map((p) => (p === question ? { ...p, draft: { ...draft, answer: text } } : p)),
      }))
    } catch (e) {
      if (id === attempt.current) fail(errorText(e))
    } finally {
      if (id === attempt.current) {
        recording.current = undefined
        meter(0)
        answering('idle')
      }
    }
  }
  const slot = compact && document.getElementById('paused-voice')
  if (slot)
    return createPortal(
      <div
        role="group"
        aria-label={uiText("Paused voice chat")}
        className="paused-voice call-controls"
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            modal()
          }
        }}
      >
        <MicOff size={16} aria-hidden />
        <span className="ellipsis">{bot.name} · Call paused</span>
        <button
          className="secondary"
          data-resume
          disabled={recordingElsewhere}
          onClick={() => {
            if (get().recording) {
              toast('Finish your recording before resuming.')
              return
            }
            fail('')
            minimize(false)
            change('Connecting')
          }}
        >
          Resume call
        </button>
        <Button className="hang-up" icon={PhoneOff} label={uiText("End call")} onClick={() => modal()} />
      </div>,
      slot,
    )
  const asking = stage === 'Question' && question
  const finish = () => {
    change('Transcribing')
    recording.current?.stop()
  }
  return (
    <Dialog label={uiText("Voice chat")} className="voice-dialog">
      <Button
        plain
        className="call-minimize"
        icon={Minimize2}
        label={uiText("Pause and minimize call")}
        onClick={minimizeCall}
      />
      <div className={asking ? 'call with-question' : 'call'}>
        <h2>{bot.name}</h2>
        {!asking && (
          <div className="voice-orb" style={{ '--level': 1 + level * 0.3 } as CSSProperties}>
            <Face bot={bot} size={112} working={stage === 'Speaking' || stage === 'Thinking'} front />
          </div>
        )}
        <h3 role="status">
          {asking
            ? {
                idle: 'Review your answer',
                reading: 'Reading question…',
                starting: 'Starting microphone…',
                recording: 'Listening for your answer…',
                transcribing: 'Transcribing…',
              }[answer]
            : stage}
          {['Listening', 'Thinking', 'Connecting', 'Transcribing'].includes(stage) ? '…' : ''}
        </h3>
        {!asking && !compact && stage === 'Listening' && partial && (
          <div className="ellipsis" dir="auto">{partial}</div>
        )}
        {asking && (
          <>
            <Prompt key={review} q={asking} t={t} chatKey={key} dictating={dictating} />
            <div className="call-answer">
              {answer === 'idle' && (
                <>
                  <button className="secondary" disabled={silent} onClick={() => void readQuestion()}>
                    Hear question
                  </button>
                  <button className="secondary" disabled={muted} onClick={() => void dictate()}>
                    Dictate answer
                  </button>
                </>
              )}
              {answer === 'recording' && (
                <button
                  className="primary"
                  onClick={() => {
                    answering('transcribing')
                    recording.current?.stop()
                  }}
                >
                  Finish answer
                </button>
              )}
              {answer !== 'idle' && (
                <button className="secondary" onClick={stop}>
                  {answer === 'reading' ? uiText("Stop reading") : 'Cancel dictation'}
                </button>
              )}
            </div>
          </>
        )}
        {(!asking || error) && (
          <p>
            {error ||
              (muted
                ? 'Microphone muted'
                : stage === 'Listening'
                  ? 'Pause to send. Say “stop listening” to end the call.'
                  : 'Voice messages appear in your conversation.')}
          </p>
        )}
        {stage === 'Call paused' && (
          <button
            className="secondary"
            onClick={() => {
              stop()
              fail('')
              change('Connecting')
            }}
          >
            {uiText("Try again")}
          </button>
        )}
        <div className="call-controls">
          <Button
            data-mute
            label={muted ? 'Unmute microphone' : 'Mute microphone'}
            icon={muted ? MicOff : Mic}
            onClick={() => {
              if (!muted && dictating) stop()
              if (!muted && ['Listening', 'Connecting', 'Transcribing'].includes(stage)) {
                stop()
                change('Paused')
              }
              mute(!muted)
            }}
          />
          {stage === 'Listening' && <Button icon={Check} label={uiText("Finish speaking")} onClick={finish} />}
          {(stage === 'Thinking' || (stage === 'Speaking' && t.running)) && (
            <Button icon={Square} label={uiText("Stop response")} onClick={() => {
              request.current = false
              stop()
              change('Thinking')
              void interrupt(key)
            }} />
          )}
          <Button className="hang-up" icon={PhoneOff} label={uiText("End call")} onClick={() => modal()} />
          <Button
            label={silent ? 'Turn on speaker' : 'Turn off speaker'}
            icon={silent ? VolumeX : Volume2}
            onClick={() => {
              if (!silent && answer === 'reading') stop()
              if (!silent && stage === 'Speaking') {
                stop()
                change('Connecting')
              }
              quiet(!silent)
            }}
          />
        </div>
      </div>
    </Dialog>
  )
}
