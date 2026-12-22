import { uiText } from '../shared/localization'
import { autoReadable, defaultEngine, engineKey } from '../shared/voicePreferences'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, Mic, MicOff, Minimize2, PhoneOff, Square, Volume2, VolumeX } from 'lucide-react'
import { get, interrupt, loadMain, modal, pref, selectBot, send, set, toast, useHQ } from '../store'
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
    <Row right={<Select label={uiText("Default voice engine")} value={fallback} options={choices}
      change={engine=>pref({appearance:{...prefs.appearance,[engineKey]:engine==='standard'?'chained':engine}})}/>}>
       {uiText("Default voice engine")}
    </Row>
    <Row
      detail={uiText("Live calls use two-way audio. Review the provider, shared history and destination before starting.")}
      right={
        <Select
          label={uiText("Voice chat engine")}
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
    </Row>
    <Row detail={uiText("Say a short line if a Standard voice reply takes more than a moment.")}
      right={<Toggle label={uiText("Short acknowledgement")} on={prefs.shortAcknowledgement !== false}
        change={shortAcknowledgement => pref({shortAcknowledgement})}/>}>
      {uiText("Short acknowledgement")}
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
  const [autoRequests, allowRequests] = useState(false)
  const [reviewAfter, askAfter] = useState(true)
  const [finished, finishReview] = useState<VoiceRecord>()
  const [recent, remember] = useState<VoiceRecord>()
  const startedAt = useRef(0)
  const [stage, change] = useState<Stage>('Review')
  const [silent, quiet] = useState(false)
  const [muted, mute] = useState(false)
  const [lines, show] = useState<Spoken[]>([])
  const [request, review] = useState<VoiceRequest>()
  const [pending, wait] = useState<Pending>()
  const working = useRef<Pending>(undefined)
  working.current = pending
  const correction = request?.tool === 'steer_hermes' || request?.tool === 'cancel_hermes'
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
  const compact = useHQ(s => s.modal !== 'voice')
  const original = useHQ(s => s.key === key && !s.workspace)
  const recording = useHQ(s => !!s.recording)
  const current = useHQ(
    (s) =>
      (s.liveTalkKey === key || (s.key === key && s.modal === 'voice')) &&
      !s.gatewayOpen &&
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
    allowRequests(false)
    change('Review')
    return words?.record((performance.now() - startedAt.current) / 1000)
  }
  function completeReview() {
    const next = afterReview.current
    afterReview.current = undefined
    const s = get()
    set({liveTalkKey: undefined})
    if (s.modal !== 'voice') return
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
    if (record && reviewAfter) {
      finishReview(record)
      if (!get().modal) modal('voice')
    }
    else completeReview()
  }
  function pause(reason: string) {
    remember(end())
    fail(reason)
    change('Paused')
  }
  function exit() {
    end()
    set({liveTalkKey: undefined})
    if (get().modal === 'voice') modal()
  }
  useLiveTool('voice', running, exit)
  useEffect(
    () => () => {
      active.current?.close()
      active.current = undefined
      set({ talkMuted: undefined, liveTalkKey: undefined })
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
    const session = watchAudioSession(stop, bot.id, true)
    const output = watchOutput(() => {
      if (!call || active.current !== call) return
      call.quiet(true)
      quiet(true)
      toast('Audio output changed. Turn on the speaker to hear this call again.')
    })
    const input = watchInput(get().prefs.microphone, () => {
      if (!call || active.current !== call) return
      microphoneMuted.current = true
      exchange.current?.discardInput()
      call.setMuted(true)
      mute(true)
      toast('Microphone changed. Check the input before unmuting.')
    })
    return () => {
      session()
      output()
      input()
    }
  }, [running, bot.id, muted, silent])
  useEffect(() => {
    session.current ??= t.sid
    if (!current || session.current !== t.sid || t.readonly || t.archived || bot.gatewayReadOnly || t.profile !== bot.id) {
      exit()
      return
    }
    if (recording && running) pause('Another recording started. The call ended.')
    else if (!online && running) pause('Reconnect before starting another call.')
    else if (t.prompts.length && running)
      pause('Continue in chat to review the pending request. The microphone is off.')
  }, [current, recording, online, t.sid, t.readonly, t.archived, t.profile, bot.id, bot.gatewayReadOnly, t.prompts.length, running])
  useEffect(() => {
    if (!pending || !active.current || (correction && busy)) return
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
    if (correction && request) {
      active.current.answer(request.call, 'The original request has finished.', 'not_sent')
      review(undefined)
      active.current.setMuted(muted)
    }
    wait(undefined)
    requesting.current = false
    change('Listening')
    const text = autoReadable(row) ? row.text.trim() : 'Check the conversation for the result.'
    const prompt = receiving.rows.find(m => m.id === pending.id && m.role === 'user')
    if (pending.key === key && prompt && autoReadable(row)) exchange.current?.heardReply(prompt.text, text)
    active.current.answer(pending.call, text || 'The request finished without a spoken result.')
  }, [pending, receiving, correction, busy])
  function start() {
    if (active.current || !original || !current || !online || get().recording || !accepting(t) || !selected) return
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
        const updating = event.kind === 'ask' && (event.tool === 'steer_hermes' || event.tool === 'cancel_hermes')
        const answer = words.accept(event, !microphoneMuted.current && (!requesting.current ||
          (!!working.current && (event.kind === 'input' || updating))))
        if (event.kind === 'input' || event.kind === 'output') show(words.transcript)
        if (answer === 'finish') return finish()
        if (answer === 'unheard') {
          if (event.kind === 'ask')
            call.answer(
              event.call,
              requesting.current
                ? 'A request is already pending. No new work was sent.'
                : 'Wait for the user to speak. No request was sent.',
              'not_sent',
            )
          return
        }
        if (answer) {
          if (updating && (!working.current || working.current.key !== key || get().key !== key)) {
            call.answer(answer.call, 'No matching spoken request is active.', 'not_sent')
            return
          }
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
    set({liveTalkKey: key})
    active.current = call
    void call.start(get().prefs.microphone, share ? voiceHistory(t.rows) : [])
  }
  function decline() {
    if (!request || !active.current || submitting.current) return
    active.current.answer(request.call, 'The user declined this request. Do not act on it.', 'not_sent')
    active.current.setMuted(muted)
    review(undefined)
    requesting.current = !!pending
  }
  // A per-call grant covers only the original chat, without extra context.
  // A minimized call, another destination or a changed session needs review.
  useEffect(() => {
    if (request && !correction && autoRequests && !compact && original && current && online && destination === bot.id &&
        session.current === t.sid && !document.hidden && document.hasFocus()) {
      void approve(false)
    }
  }, [request])
  async function approve(withContext = context) {
    const call = active.current
    if (!call || !request || !selected || submitting.current) return
    submitting.current = true
    let sending = false
    submit(true)
    fail('')
    try {
      if (correction) {
        const chat = get().threads[key]
        if (!pending?.run || !Number.isSafeInteger(chat?.generation) || chat.generation <= 0 || pending.key !== key || get().key !== key || get().modal !== 'voice' ||
            chat?.sid !== pending.sid || chat.profile !== bot.id || chat.turn?.id !== pending.run ||
            !chat.running || chat.branch || chat.submitting || chat.prompts.length || chat.held || chat.queued.length || chat.compacting ||
            chat.readonly || chat.archived || chat.cachedAt || chat.error || chat.loading)
          throw Error('This spoken request changed. Check the original chat.')
        const cancel = request.tool === 'cancel_hermes'
        if (cancel) {
          if (!await interrupt(key)) throw Error('Could not stop the reply.')
        } else {
          const pass: { id: string; correctionGeneration: number; receipt?: Receipt } =
            { id: crypto.randomUUID(), correctionGeneration: chat.generation }
          await send(request.request, false, undefined, key, false, pass)
          if (!pass.receipt || !['scheduled', 'steered'].includes(pass.receipt.status))
            throw Error('Check the correction in chat before trying again.')
          if (active.current === call) wait({ ...pending, id: pass.id })
        }
        if (active.current !== call) return
        call.answer(request.call, '', cancel ? 'cancelled' : 'steered')
        if (cancel) {
          call.answer(pending.call, 'The user stopped this request.')
          wait(undefined)
          requesting.current = false
        }
        review(undefined)
        call.setMuted(muted)
        return
      }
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
          withContext ? request.context : '',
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
      if (request.tool === 'ask_hermes') call.answer(request.call, '', 'working')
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
  function toggleMute() {
    const next = !microphoneMuted.current
    microphoneMuted.current = next
    if (next) exchange.current?.discardInput()
    active.current?.setMuted(next)
    mute(next)
  }
  if (finished && !compact) return (
    <Dialog label={uiText("Review voice transcript")} className="voice-dialog live-voice" onClose={completeReview}>
      <VoiceRecordReview record={finished} bot={bot} chat={key} session={session.current}
        ready={original && current && online && accepting(t)} done={completeReview}
        thenOpen={afterReview.current && bots.find((b) => b.id === afterReview.current?.profile)?.name} />
    </Dialog>
  )
  if (compact)
    return createPortal(
      <div className="paused-voice call-controls floating-call" role="group" aria-label={uiText("Live voice chat")}>
        {running && <Button plain data-mute disabled={!!request || stage === 'Connecting'}
          label={muted ? 'Unmute microphone' : 'Mute microphone'} icon={muted || request ? MicOff : Mic} onClick={toggleMute}/>}
        <span role="status" className="ellipsis">{bot.name} · {finished ? uiText("Transcript") : request ? uiText("Review request") : muted ? uiText("Muted") : stage}</span>
        <button className="secondary" onClick={() => modal('voice')}>
          Open call
        </button>
        {!finished && <Button className="hang-up" icon={PhoneOff} label={uiText("End call")} onClick={() => finish()} />}
      </div>,
      document.body,
    )
  function transcript(label: string, messages: Spoken[]) {
    return (
      <details key={label}>
        <summary><ChevronDown size={15} />{label}</summary>
        {messages.map((m, i) => (
          <p key={i}>
            <strong>{m.role === 'user' ? uiText("You") : bot.name}</strong> {m.text}
          </p>
        ))}
      </details>
    )
  }
  const picker = (
    <Row
      right={
        <Select
          label={uiText("Bot for voice requests")}
          options={options.map((b) => [b.id, b.name])}
          value={destination}
          change={id => { allowRequests(false); choose(id) }}
          disabled={busy || !!pending}
        />
      }
    >
      Bot for requests
    </Row>
  )
  return (
    <Dialog label={uiText("Live voice chat")} className="voice-dialog live-voice" onClose={() => finish()}>
      {running && (
        <Button
          plain
          className="call-minimize"
          icon={Minimize2}
          label={uiText("Minimize call")}
          onClick={() => modal()}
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
              <button className="secondary" onClick={() => finishReview(recent)}>{uiText("Review for chat")}</button>
            )}
            <p>
              The microphone streams to {engine === 'gpt-live' ? 'OpenAI' : engine === 'elevenlabs-live' ? 'ElevenLabs' : 'xAI'}. You can talk over the
              voice. Provider charges may apply.
            </p>
            {picker}
            {destination === bot.id && <Row
              detail="For this call only, send requests to this chat without review while the call is in focus. The voice provider receives replies. Extra spoken context stays out."
              right={<Toggle label={uiText("Send spoken requests automatically")} on={autoRequests} change={allowRequests} />}>
              {uiText("Send spoken requests automatically")}
            </Row>}
            <Row right={<Toggle label={uiText("Share recent chat")} on={share} change={include} />}>
              Share recent chat with the voice provider
            </Row>
            {share && transcript('Review shared text', voiceHistory(t.rows))}
            <Row right={<Toggle label={uiText("Review transcript after call")} on={reviewAfter} change={askAfter} />}>
              {uiText("Review transcript after call")}
            </Row>
            {!accepting(t) && <p>{uiText("Finish the current turn or review pending prompts in chat first.")}</p>}
            <button
              className="primary"
              disabled={!current || !original || !online || !accepting(t) || !selected}
              onClick={start}
            >
              Start {nameOf(engine)}
            </button>
            <button className="secondary" disabled={!original} onClick={standard}>
              Use standard voice
            </button>
          </>
        ) : request ? (
          <>
            <h3>{uiText("Review spoken request")}</h3>
            {!original && <p>{uiText("Return to the original chat to send this request.")}</p>}
            <p>{request.request}</p>
            {correction ? <p>{uiText("Apply this to the active voice request in this chat.")}</p> : <>
            {picker}
            <Row
              right={<Toggle label={uiText("Include spoken context")} on={context} change={attach} disabled={busy} />}
            >
              Include recent spoken context
            </Row>
            {context && (
              <details>
                <summary><ChevronDown size={15} />{uiText("Review spoken context")}</summary>
                <p>{request.context}</p>
              </details>
            )}
            <p>
              Send to{' '}
              {destination === bot.id
                ? 'this chat'
                : 'the main chat with ' + (selected?.name || 'the selected Bot')}
              . The voice provider will receive the reply. The microphone is paused.
            </p></>}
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
                    : uiText("Connecting…")}
            </p>
            <div className="live-lines">
              {lines.slice(-3).map((line, i) => (
                <p key={i}>
                  <strong>{line.role === 'user' ? uiText("You") : bot.name}</strong> {line.text.slice(-340)}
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
            {uiText("Decline")}
          </button>
          <button className="primary" disabled={!original || !selected || busy} onClick={() => void approve()}>
            {correction ? request.tool === 'cancel_hermes' ? uiText("Stop reply") : uiText("Steer reply") : 'Send to ' + selected?.name}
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
            onClick={toggleMute}
          />
          <Button
            icon={Square}
            label={uiText("Interrupt voice")}
            disabled={stage === 'Connecting'}
            onClick={() => active.current?.interrupt()}
          />
          <Button className="hang-up" icon={PhoneOff} label={uiText("End call")} onClick={() => finish()} />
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
