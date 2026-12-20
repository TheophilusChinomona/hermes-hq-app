import { autoReadable, defaultEngine, engineKey } from '../shared/voicePreferences'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, Mic, MicOff, Minimize2, PhoneOff, Square, Volume2, VolumeX } from 'lucide-react'
import { get, loadMain, modal, pref, selectBot, send, set, toast, useHQ } from '../store'
import { errorText, keyFor } from '../shared/identity'
import type { Bot, Receipt, Thread } from '../shared/types'
import {
  liveEngines,
  SpokenExchange,
  voiceHistory,
  type Spoken,
  type VoiceEngine,
  type VoiceRequest,
} from '../shared/liveVoice'
import { quickReply } from '../shared/quickActions'
import { LiveCall } from '../liveCall'
import { VoiceRecordReview } from './VoiceRecordReview'
import type { VoiceRecord } from '../shared/voiceRecord'
import { useLiveTool } from '../liveTools'
import { stopPlayback } from '../voice'
import { watchAudioSession, watchInput, watchOutput } from '../audioOutput'
import { Button, Dialog, Row, Select, Toggle } from './ui'
import { Face } from './Face'
import './liveVoice.css'

type Pending = {
  id: string
  run: string
  at: number
  key: string
  profile: string
  sid: string
  call: string
}
type Stage = 'Review' | 'Connecting' | 'Listening' | 'Working' | 'Paused'
const accepting = (t?: Thread) =>
  !!t &&
  !t.loading &&
  !t.running &&
  !t.queued.length &&
  !t.cachedAt &&
  !t.submitting &&
  !t.readonly &&
  !t.archived &&
  !t.error &&
  !t.held &&
  !t.branch &&
  !t.prompts.length
const nameOf = (engine: VoiceEngine) => liveEngines[engine]

export function EngineSetting({ bot }: { bot: Bot }) {
  const prefs=useHQ(s=>s.prefs)
  const engines = prefs.talkEngine
  const fallback=defaultEngine(prefs)
  const choices:[string,string][]=[['standard','Standard'],...(Object.entries(liveEngines) as [string,string][])]
  return (<>
    <Row right={<Select label="Default voice engine" value={fallback} options={choices}
      change={engine=>pref({appearance:{...prefs.appearance,[engineKey]:engine==='standard'?'chained':engine}})}/>}>
       Default voice engine
    </Row>
    <Row
      detail="Live calls use two-way audio. Review the provider, shared history and destination before starting."
      right={
        <Select
          label="Voice chat engine"
          options={[['','Default · '+(fallback==='standard'?'Standard':liveEngines[fallback])],...choices]}
          value={engines?.[bot.id] || ''}
          change={engine=>{
            const talkEngine={...engines}
            if(engine)talkEngine[bot.id]=engine as VoiceEngine|'standard'
            else delete talkEngine[bot.id]
            pref({talkEngine})
          }}
        />
      }
    >
      Voice chat with {bot.name}
    </Row></>
  )
}

export function LiveVoice({
  bot,
  t,
  engine,
  standard,
}: {
  bot: Bot
  t: Thread
  engine: VoiceEngine
  standard: () => void
}) {
  const [key] = useState(() => get().key)
  const session = useRef(t.sid)
  const [share, include] = useState(false)
  const [reviewAfter, askAfter] = useState(false)
  const [finished, finishReview] = useState<VoiceRecord>()
  const [recent, remember] = useState<VoiceRecord>()
  const startedAt = useRef(0)
  const [stage, change] = useState<Stage>('Review')
  const [silent, quiet] = useState(false)
  const [muted, mute] = useState(false)
  const [lines, show] = useState<Spoken[]>([])
  const [request, review] = useState<VoiceRequest>()
  const [pending, wait] = useState<Pending>()
  const [busy, submit] = useState(false)
  const [error, fail] = useState('')
  const [destination, choose] = useState(bot.id)
  const [context, attach] = useState(true)
  const [route, open] = useState<{ profile: string; sid: string }>()
  const afterReview = useRef<typeof route>(undefined)
  const active = useRef<LiveCall | undefined>(undefined)
  const exchange = useRef<SpokenExchange>(undefined)
  const microphoneMuted = useRef(false)
  const requesting = useRef(false)
  const submitting = useRef(false)
  const bots = useHQ((s) => s.bots)
  const options = bots.filter((b) => !b.members && !b.hidden && !b.gatewayReadOnly)
  const selected = options.find((b) => b.id === destination)
  const [compact, minimize] = useState(false)
  const current = useHQ(
    (s) =>
      s.key === key &&
      s.modal === 'voice' &&
      !s.gatewayOpen &&
      !s.workspace &&
      !s.host?.readOnly,
  )
  const online = useHQ((s) => s.status === 'online')
  const receiving = useHQ((s) => (pending ? s.threads[pending.key] : undefined))
  const running = stage === 'Connecting' || stage === 'Listening' || stage === 'Working'
  function end() {
    const words = exchange.current
    active.current?.close()
    active.current = undefined
    exchange.current = undefined
    microphoneMuted.current = false
    requesting.current = false
    submitting.current = false
    submit(false)
    review(undefined)
    wait(undefined)
    mute(false)
    quiet(false)
    change('Review')
    return words?.record((performance.now() - startedAt.current) / 1000)
  }
  function completeReview() {
    const next = afterReview.current
    afterReview.current = undefined
    const s = get()
    if (s.modal !== 'voice' || s.key !== key) return
    modal()
    if (!next || s.gatewayOpen || s.workspace) return
    const target = Object.values(s.threads).find((row) => row.profile === next.profile && row.sid === next.sid)
    if (!target || target.archived || !s.bots.some((b) => b.id === next.profile && !b.hidden && !b.members)) {
      toast('The receiving chat is no longer available.')
      return
    }
    void selectBot(next.profile, next.sid)
  }
  function finish(next?: typeof route) {
    const record = end() ?? recent
    afterReview.current = next
    if (record && reviewAfter) finishReview(record)
    else completeReview()
  }
  function pause(reason: string) {
    remember(end())
    fail(reason)
    change('Paused')
  }
  function exit() {
    end()
    modal()
  }
  useLiveTool('voice', running, exit)
  useEffect(
    () => () => {
      active.current?.close()
      active.current = undefined
      set({ talkMuted: undefined })
    },
    [],
  )
  useEffect(() => set({ talkMuted: !!request || muted || !running }), [muted, request, running])
  useEffect(() => {
    if (!running) return
    const call = active.current
    const stop = (reason: string) => {
      if (call && active.current === call) pause(reason)
    }
    const session = watchAudioSession(stop, bot.id)
    const output = watchOutput(() => stop('Audio output changed. Check your speakers before starting again.'))
    const input = watchInput(get().prefs.microphone, () =>
      stop('Microphone changed. Check your input before starting again.'),
    )
    return () => {
      session()
      output()
      input()
    }
  }, [running, bot.id])
  useEffect(() => {
    session.current ??= t.sid
    if (!current || session.current !== t.sid || t.readonly || t.profile !== bot.id) {
      active.current?.close()
      if (get().modal === 'voice') modal()
      return
    }
    if (!online && running) pause('Reconnect before starting another call.')
    else if (t.prompts.length && running)
      pause('Continue in chat to review the pending request. The microphone is off.')
  }, [current, online, t.sid, t.readonly, t.profile, bot.id, t.prompts.length, running])
  useEffect(() => {
    if (!pending || !active.current) return
    if (
      !receiving ||
      receiving.sid !== pending.sid ||
      receiving.profile !== pending.profile ||
      receiving.error ||
      receiving.cachedAt
    ) {
      pause('The receiving conversation changed. Check it before continuing.')
      return
    }
    if (receiving.prompts.length) {
      open({ profile: pending.profile, sid: pending.sid })
      pause('The Bot needs your review in chat. The microphone is off.')
      return
    }
    if (receiving.submitting || receiving.running || receiving.queued.length || receiving.loading) return
    const row = quickReply(receiving.rows, pending)
    if (!row || row.commentary || row.pending) return
    wait(undefined)
    requesting.current = false
    change('Listening')
    const text = autoReadable(row) ? row.text.trim() : 'Check the conversation for the result.'
    active.current.answer(pending.call, text || 'The request finished without a spoken result.')
  }, [pending, receiving])
  function start() {
    if (active.current || !current || !online || get().recording || !accepting(t) || !selected) return
    const words = new SpokenExchange(get().prefs.wordFixes)
    exchange.current = words
    startedAt.current = performance.now()
    remember(undefined)
    stopPlayback()
    show([])
    fail('')
    open(undefined)
    change('Connecting')
    const call = new LiveCall(
      bot.id,
      engine,
      (event) => {
        if (active.current !== call) return
        if (event.kind === 'ready') change('Listening')
        const answer = words.accept(event, !requesting.current && !microphoneMuted.current)
        if (event.kind === 'input' || event.kind === 'output') show(words.transcript)
        if (answer === 'finish') return finish()
        if (answer === 'unheard') {
          if (event.kind === 'ask')
            call.answer(
              event.call,
              requesting.current
                ? 'A request is already pending. No new work was sent.'
                : 'Wait for the user to speak. No request was sent.',
            )
          return
        }
        if (answer) {
          requesting.current = true
          call.setMuted(true)
          call.interrupt()
          attach(true)
          open(undefined)
          review(answer)
        }
      },
      (message) => {
        if (active.current === call) pause(message)
      },
      (message) => {
        if (active.current === call) toast(message)
      },
    )
    active.current = call
    void call.start(get().prefs.microphone, share ? voiceHistory(t.rows) : [])
  }
  function decline() {
    if (!request || !active.current || submitting.current) return
    active.current.answer(request.call, 'The user declined this request. Do not act on it.')
    active.current.setMuted(muted)
    review(undefined)
    requesting.current = false
  }
  async function approve() {
    const call = active.current
    if (!call || !request || !selected || submitting.current) return
    submitting.current = true
    let sending = false
    submit(true)
    fail('')
    try {
      const target = destination === bot.id ? key : keyFor(destination)
      if (target !== key) await loadMain(destination)
      if (active.current !== call || get().key !== key || get().modal !== 'voice') return
      const thread = get().threads[target]
      if (
        !accepting(thread) ||
        thread.profile !== destination ||
        get().status !== 'online' ||
        get().gatewayOpen
      )
        throw Error('Finish the pending action in the receiving chat first.')
      const pass: { id: string; receipt?: Receipt; voiceContext: string } = {
        id: crypto.randomUUID(),
        voiceContext: [
          'The user is on a live voice call. Reply concisely. Keep approvals in chat.',
          context ? request.context : '',
        ]
          .filter(Boolean)
          .join('\n'),
      }
      const at = Date.now()
      sending = true
      change('Working')
      await send(request.request, true, undefined, target, false, pass)
      if (active.current !== call) return
      const chat = get().threads[target]
      if (!pass.receipt || pass.receipt.status === 'unknown' || !chat?.sid || chat.sid !== pass.receipt.sid) {
        pause('Delivery is unconfirmed. Check the conversation before retrying.')
        return
      }
      open({ profile: destination, sid: chat.sid })
      wait({
        key: target,
        profile: destination,
        id: pass.id,
        sid: chat.sid,
        at,
        run: pass.receipt.run,
        call: request.call,
      })
      review(undefined)
      call.setMuted(muted)
    } catch (error) {
      if (active.current === call) {
        fail(errorText(error))
        if (sending) pause('Check the conversation before trying again.')
      }
    } finally {
      if (active.current === call) {
        submitting.current = false
        submit(false)
      }
    }
  }
  if (finished) return (
    <Dialog label="Review voice transcript" className="voice-dialog live-voice" onClose={completeReview}>
      <VoiceRecordReview record={finished} bot={bot} chat={key} session={session.current}
        ready={current && online && accepting(t)} done={completeReview}
        thenOpen={afterReview.current && bots.find((b) => b.id === afterReview.current?.profile)?.name} />
    </Dialog>
  )
  const slot = compact && document.getElementById('paused-voice')
  if (slot)
    return createPortal(
      <div className="paused-voice call-controls" role="group" aria-label="Paused voice chat">
        <MicOff size={16} />
        <span className="ellipsis">{bot.name} · Call paused</span>
        <button data-resume className="secondary" onClick={() => minimize(false)}>
          Resume call
        </button>
        <Button className="hang-up" icon={PhoneOff} label="End call" onClick={() => finish()} />
      </div>,
      slot,
    )
  function transcript(label: string, messages: Spoken[]) {
    return (
      <details key={label}>
        <summary><ChevronDown size={15} />{label}</summary>
        {messages.map((m, i) => (
          <p key={i}>
            <strong>{m.role === 'user' ? 'You' : bot.name}</strong> {m.text}
          </p>
        ))}
      </details>
    )
  }
  const picker = (
    <Row
      right={
        <Select
          label="Bot for voice requests"
          options={options.map((b) => [b.id, b.name])}
          value={destination}
          change={choose}
          disabled={busy || !!pending}
        />
      }
    >
      Bot for requests
    </Row>
  )
  return (
    <Dialog label="Live voice chat" className="voice-dialog live-voice" onClose={() => finish()}>
      {running && (
        <Button
          plain
          className="call-minimize"
          icon={Minimize2}
          label="Pause and minimize call"
          onClick={() => {
            pause('The previous connection ended. Start a new call to resume.')
            minimize(true)
          }}
        />
      )}
      <div className="live-call-details">
        {!request && <Face bot={bot} size={running ? 76 : 52} working={stage === 'Working'} front />}
        <h2>
          {bot.name} · {nameOf(engine)}
        </h2>
        {error && <p role="alert">{error}</p>}
        {!running ? (
          <>
            {stage === 'Paused' && lines.length > 0 && transcript('Review recent transcript', lines)}
            {stage === 'Paused' && recent && (
              <button className="secondary" onClick={() => finishReview(recent)}>Review for chat</button>
            )}
            <p>
              The microphone streams to {engine === 'gpt-live' ? 'OpenAI' : 'xAI'}. You can talk over the
              voice. Provider charges may apply. Review each request before a Bot receives it.
            </p>
            {picker}
            <Row right={<Toggle label="Share recent chat" on={share} change={include} />}>
              Share recent chat with the voice provider
            </Row>
            {share && transcript('Review shared text', voiceHistory(t.rows))}
            <Row right={<Toggle label="Review transcript after call" on={reviewAfter} change={askAfter} />}>
              Review transcript after call
            </Row>
            {!accepting(t) && <p>Finish the current turn or review pending prompts in chat first.</p>}
            <button
              className="primary"
              disabled={!current || !online || !accepting(t) || !selected}
              onClick={start}
            >
              Start {nameOf(engine)}
            </button>
            <button className="secondary" onClick={standard}>
              Use standard voice
            </button>
          </>
        ) : request ? (
          <>
            <h3>Review spoken request</h3>
            <p>{request.request}</p>
            {picker}
            <Row
              right={<Toggle label="Include spoken context" on={context} change={attach} disabled={busy} />}
            >
              Include recent spoken context
            </Row>
            {context && (
              <details>
                <summary><ChevronDown size={15} />Review spoken context</summary>
                <p>{request.context}</p>
              </details>
            )}
            <p>
              Send to{' '}
              {destination === bot.id
                ? 'this chat'
                : 'the main chat with ' + (selected?.name || 'the selected Bot')}
              . The voice provider will receive the reply. The microphone is paused.
            </p>
          </>
        ) : (
          <>
            <p role="status">
              {stage === 'Working'
                ? 'Waiting for ' + selected?.name
                : muted
                  ? 'Microphone muted'
                  : stage === 'Listening'
                    ? 'Listening · Speak to interrupt'
                    : 'Connecting…'}
            </p>
            <div className="live-lines">
              {lines.slice(-3).map((line, i) => (
                <p key={i}>
                  <strong>{line.role === 'user' ? 'You' : bot.name}</strong> {line.text.slice(-340)}
                </p>
              ))}
            </div>
            {!pending && picker}
          </>
        )}
        {route && (
          <button
            className="secondary"
            onClick={() => finish(route)}
          >
            {running ? 'End call and open chat' : 'Open receiving chat'}
          </button>
        )}
      </div>
      {request && (
        <div className="live-choice">
          <button className="secondary" disabled={busy} onClick={decline}>
            Decline
          </button>
          <button className="primary" disabled={!selected || busy} onClick={() => void approve()}>
            Send to {selected?.name}
          </button>
        </div>
      )}
      {running && (
        <div className="call-controls">
          <Button
            data-mute
            label={muted ? 'Unmute microphone' : 'Mute microphone'}
            disabled={!!request || stage === 'Connecting'}
            icon={muted ? MicOff : Mic}
            onClick={() => {
              const next = !microphoneMuted.current
              microphoneMuted.current = next
              if (next) exchange.current?.discardInput()
              active.current?.setMuted(next)
              mute(next)
            }}
          />
          <Button
            icon={Square}
            label="Interrupt voice"
            disabled={stage === 'Connecting'}
            onClick={() => active.current?.interrupt()}
          />
          <Button className="hang-up" icon={PhoneOff} label="End call" onClick={() => finish()} />
          <Button
            label={silent ? 'Turn on speaker' : 'Turn off speaker'}
            icon={silent ? VolumeX : Volume2}
            onClick={() => {
              active.current?.quiet(!silent)
              quiet(!silent)
            }}
          />
        </div>
      )}
    </Dialog>
  )
}
