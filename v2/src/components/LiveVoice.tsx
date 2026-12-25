import { uiText } from '../shared/localization'
import { autoReadable, defaultEngine, engineKey, talkEngine } from '../shared/voicePreferences'
import { useEffect, useRef, useState } from 'react'
import { ChevronDown, Mic, MicOff, Minimize2, PhoneOff, Square, Volume2, VolumeX } from 'lucide-react'
import { get, interrupt, loadMain, modal, pref, selectBot, send, set, settings, toast, useHQ } from '../store'
import { errorText, keyFor } from '../shared/identity'
import type { Bot, Question, Receipt, Thread } from '../shared/types'
import {
  liveEngines,
  SpokenExchange,
  renewalHistory,
  voiceHistory,
  type LiveEvent,
  type Spoken,
  type VoiceEngine,
  type VoiceRequest,
} from '../shared/liveVoice'
import { quickReply } from '../shared/quickActions'
import { LiveCall } from '../liveCall'
import {
  ApprovalVoice,
  liveApproval,
  stillOpen,
  unconfirmed,
  waitsInChat,
  type ApprovalState,
  type ApprovalStep,
} from '../shared/voiceApproval'
import { VoiceRecordReview } from './VoiceRecordReview'
import { Prompt } from './Prompts'
import { promptReview } from '../shared/questions'
import { liveQuestion, spokenAnswers, spokenQuestion } from '../shared/voiceQuestion'
import { answerQuestion } from '../voiceAnswer'
import { saveVoiceRecord, voiceScope, type VoiceChatRef } from '../voiceSave'
import type { VoiceRecord } from '../shared/voiceRecord'
import { firstChoices, liveChoices, withLiveChoices, type LiveChoices } from '../shared/liveChoices'
import { CopyDetails, MicrophoneSettings, TalkBar, talkNotice, useCallChat, useTalkIdle } from './TalkBar'
import { AudioMenu } from './AudioMenu'
import { announceEnd, Elapsed } from './TalkDock'
import { micRefused, type TalkStop } from '../shared/talkDock'
import { followDevices } from '../audioDevices'
import { noteVoice } from '../voiceEvents'
import { playConnectedChime } from '../voiceChime'
import { useLiveTool } from '../liveTools'
import { useTypedStop } from '../typedStop'
import { stopPlayback } from '../voice'
import { watchAudioSession } from '../audioOutput'
import { Button, Dialog, Row, Select, Toggle } from './ui'
import { blockedReason, useEngineStatus } from '../engineStatus'
import { engineHints } from '../shared/engineStatus'
import { Face } from './Face'
import { BotVoiceRow, SharedVoiceRow } from './LiveVoicePicker'
import { fill } from '../liveVoiceChoice'
import { LiveAccessSettings, VoiceStarts } from './LiveAccess'
import './liveVoice.css'

type Pending = {
  id: string
  run: string
  at: number
  key: string
  profile: string
  sid: string
  call: string
  /** The provider still expects the result of this call. */
  open?: boolean
  /** That call was told the work goes on, so its result is spoken once. */
  working?: boolean
}
type Request = VoiceRequest & { question?: Question }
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
const reviewDetail =
  'Off, HQ saves the conversation to this chat when the call ends, for you and the Bot. Model charges may apply.'
const nameOf = (engine: VoiceEngine) => liveEngines[engine]

export function EngineSetting({ bot }: { bot: Bot }) {
  const prefs = useHQ((s) => s.prefs)
  const engines = prefs.talkEngine
  const fallback = defaultEngine(prefs)
  const effective = engines?.[bot.id] ?? fallback
  const live = effective === 'standard' ? undefined : effective
  const choices: [string, string][] = [
    ['standard', 'Standard'],
    ...(Object.entries(liveEngines) as [string, string][]),
  ]
  const status = useEngineStatus(bot.id)
  const blocked = (id: string) => blockedReason(id || fallback, status)
  return (
    <>
      <Row
        detail={blocked(fallback) ?? uiText(engineHints[fallback])}
        right={
          <Select
            label={uiText('Default voice engine')}
            value={fallback}
            options={choices}
            blocked={blocked}
            change={(engine) =>
              pref({
                appearance: { ...prefs.appearance, [engineKey]: engine === 'standard' ? 'chained' : engine },
              })
            }
          />
        }
      >
        {uiText('Default voice engine')}
      </Row>
      <SharedVoiceRow />
      <Row
        detail={
          blocked(engines?.[bot.id] || '') ??
          uiText(
            'Live calls use two-way audio. HQ asks once for each Bot and voice provider before the first call.',
          )
        }
        right={
          <Select
            label={uiText('Voice chat engine')}
            options={[
              ['', 'Default · ' + (fallback === 'standard' ? 'Standard' : liveEngines[fallback])],
              ...choices,
            ]}
            value={engines?.[bot.id] || ''}
            blocked={(id) => (id ? blocked(id) : undefined)}
            change={(engine) => {
              const talkEngine = { ...engines }
              if (engine) talkEngine[bot.id] = engine as VoiceEngine | 'standard'
              else delete talkEngine[bot.id]
              pref({ talkEngine })
            }}
          />
        }
      >
        Voice chat with {bot.name}
      </Row>
      <BotVoiceRow bot={bot} />
      <LiveChoicesRow bot={bot} />
      {live ? (
        <LiveAccessSettings bot={bot} engine={live} />
      ) : (
        <VoiceStarts name={uiText('Standard')} summary="starts" />
      )}
      <Row
        detail={uiText('Say a short line if a Standard voice reply takes more than a moment.')}
        right={
          <Toggle
            label={uiText('Short acknowledgement')}
            on={prefs.shortAcknowledgement !== false}
            change={(shortAcknowledgement) => pref({ shortAcknowledgement })}
          />
        }
      >
        {uiText('Short acknowledgement')}
      </Row>
    </>
  )
}

/** The answers given before the first live call. Asking again never changes the voice itself. */
function LiveChoicesRow({ bot }: { bot: Bot }) {
  const prefs = useHQ((s) => s.prefs)
  const engine = talkEngine(prefs, bot.id)
  if (engine === 'standard') return null
  const saved = liveChoices(prefs, bot.id, engine)
  if (!saved) return null
  const save = (change: Partial<LiveChoices>) =>
    pref({ liveTalk: withLiveChoices(get().prefs, bot.id, engine, { ...saved, ...change }) })
  return (
    <>
      <Row
        detail={uiText(
          'To this chat only, also while you work elsewhere. Off, each request waits for your review.',
        )}
        right={
          <Toggle
            label={uiText('Send spoken requests automatically')}
            on={saved.auto}
            change={(auto) => save({ auto })}
          />
        }
      >
        {uiText('Send spoken requests automatically')}
      </Row>
      <Row
        detail={uiText('The voice provider receives recent messages when a call starts.')}
        right={
          <Toggle label={uiText('Share recent chat')} on={saved.share} change={(share) => save({ share })} />
        }
      >
        {uiText('Share recent chat')}
      </Row>
      <Row
        detail={uiText(reviewDetail)}
        right={
          <Toggle
            label={uiText('Review transcript after call')}
            on={saved.review}
            change={(review) => save({ review })}
          />
        }
      >
        {uiText('Review transcript after call')}
      </Row>
      <Row
        detail={uiText('Show the choices again before the next live call.')}
        right={
          <button
            className="secondary"
            onClick={() => pref({ liveTalk: withLiveChoices(get().prefs, bot.id, engine) })}
          >
            {uiText('Ask again')}
          </button>
        }
      >
        {uiText('Live call choices')}
      </Row>
    </>
  )
}

export type Fallback = {
  /** Words of the live part, for the chat when the conversation ends. */
  record?: VoiceRecord
  /** Save those words without a review. */
  save?: VoiceChatRef
  /** The Bot is still working on a spoken request of this chat. */
  waiting?: boolean
  /** When the conversation began, on this window's clock. */
  since?: number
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
  standard: (from?: Fallback) => void
}) {
  const at = useCallChat()
  const key = at()
  const session = useRef(t.sid)
  // Answered before, so this call starts at once.
  const [asked] = useState(() => liveChoices(get().prefs, bot.id, engine))
  const [choices, setChoices] = useState(asked ?? firstChoices)
  const { share, auto: autoRequests, review: reviewAfter } = choices
  const handedOver = useRef(false)
  const [scope] = useState(voiceScope)
  const reviewing = useRef(reviewAfter)
  reviewing.current = reviewAfter
  const [finished, finishReview] = useState<VoiceRecord>()
  const [recent, remember] = useState<VoiceRecord>()
  const startedAt = useRef(0)
  const [stopped, hold] = useState<TalkStop>()
  const chosen = useHQ((s) => s.prefs.microphone)
  const [stage, change] = useState<Stage>('Review')
  const [silent, quiet] = useState(false)
  const [muted, mute] = useState(false)
  const [lines, show] = useState<Spoken[]>([])
  const [request, setRequest] = useState<Request>()
  const inReview = useRef(false)
  function review(next?: Request) {
    inReview.current = !!next
    setRequest(next)
  }
  const [pending, wait] = useState<Pending>()
  const working = useRef<Pending>(undefined)
  working.current = pending
  const correction =
    !request?.question && (request?.tool === 'steer_hermes' || request?.tool === 'cancel_hermes')
  const [busy, submit] = useState(false)
  const [error, fail] = useState('')
  const [keyRefused, refuseKey] = useState(false)
  const [context, attach] = useState(true)
  const [route, open] = useState<{ profile: string; sid: string }>()
  const afterReview = useRef<typeof route>(undefined)
  const active = useRef<LiveCall | undefined>(undefined)
  const exchange = useRef<SpokenExchange>(undefined)
  const microphoneMuted = useRef(false)
  const requesting = useRef(false)
  const submitting = useRef(false)
  // A request to this chat that Hermes has not confirmed yet.
  const handing = useRef(false)
  // Approvals of the running request: asked aloud once, answered by the person's own words.
  const approvals = useRef<ApprovalVoice>(undefined)
  const waitingAsks = useRef<{ event: Extract<LiveEvent, { kind: 'ask' }>; at: number }[]>([])
  const heldCalls = useRef(new Set<string>())
  const decided = useRef<{ at: number; told: boolean; outcome: Promise<string> }>(undefined)
  const stopHeard = useRef(false)
  const deliver = useRef<(event: LiveEvent) => void>(undefined)
  const [answering, expectAnswer] = useState<ApprovalState>()
  const bots = useHQ((s) => s.bots)
  const options = bots.filter((b) => !b.members && !b.hidden && !b.gatewayReadOnly)
  const destination = options.some((b) => b.id === choices.destination) ? choices.destination! : bot.id
  const selected = options.find((b) => b.id === destination)
  const compact = useHQ((s) => s.modal !== 'voice')
  const original = useHQ((s) => s.key === key && !s.workspace)
  const recording = useHQ((s) => !!s.recording)
  const current = useHQ(
    (s) =>
      (s.liveTalkKey === key || (s.key === key && s.modal === 'voice')) &&
      !s.gatewayOpen &&
      !s.host?.readOnly,
  )
  const online = useHQ((s) => s.status === 'online')
  const receiving = useHQ((s) => (pending ? s.threads[pending.key] : undefined))
  const running = stage === 'Connecting' || stage === 'Listening' || stage === 'Working'
  // A question of the Bot is asked aloud, and what is said next answers it.
  const asking = running ? liveQuestion(pending ? receiving : t) : undefined
  const question = useRef<Question>(undefined)
  question.current = asking
  const askedAloud = useRef<string>(undefined)
  const chat = (): VoiceChatRef => ({ key: at(), profile: bot.id, sid: session.current, scope })
  // False when the words still need the person.
  function keep(record: VoiceRecord) {
    return !reviewing.current && saveVoiceRecord(chat(), record)
  }
  const approval = running && pending ? liveApproval(receiving) : undefined
  const waitingInChat = !!receiving?.prompts.length && receiving.prompts[0].type !== 'clarify'
  function end() {
    const words = exchange.current
    active.current?.close()
    active.current = undefined
    exchange.current = undefined
    microphoneMuted.current = false
    requesting.current = false
    submitting.current = false
    approvals.current = decided.current = deliver.current = undefined
    waitingAsks.current = []
    heldCalls.current.clear()
    stopHeard.current = false
    expectAnswer(undefined)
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
    set({ liveTalkKey: undefined })
    if (s.modal !== 'voice') return
    modal()
    if (!next || s.gatewayOpen || s.workspace) return
    const target = Object.values(s.threads).find(
      (row) => row.profile === next.profile && row.sid === next.sid,
    )
    if (!target || target.archived || !s.bots.some((b) => b.id === next.profile && !b.hidden && !b.members)) {
      toast('The receiving chat is no longer available.')
      return
    }
    void selectBot(next.profile, next.sid)
  }
  function finish(next?: typeof route) {
    if (active.current) {
      noteVoice('conversation ended by the person')
      announceEnd(at(), startedAt.current)
    }
    const record = end() ?? recent
    afterReview.current = next
    if (record && !keep(record)) {
      finishReview(record)
      if (!get().modal) modal('voice')
    } else completeReview()
  }
  function choose(next: Partial<LiveChoices>) {
    const all = { ...choices, ...next }
    setChoices(all)
    // Before the first Start these are only suggestions.
    if (running || liveChoices(get().prefs, bot.id, engine)) agree(all)
  }
  function agree(all: LiveChoices) {
    pref({ liveTalk: withLiveChoices(get().prefs, bot.id, engine, all) })
  }
  // The microphone stays with the same conversation. Only the voice changes.
  function fallBack(reason?: string) {
    if (reason) toast(uiText(reason))
    const waiting = handing.current || working.current?.key === at()
    const since = startedAt.current
    const record = end() ?? recent
    handedOver.current = true
    standard({ record, save: reviewAfter ? undefined : chat(), waiting, since })
  }
  function pause(reason: string, kind: TalkStop['kind'] = 'paused') {
    noteVoice('conversation ' + kind + ': ' + reason)
    hold({ kind, reason })
    const record = end()
    remember(record && keep(record) ? undefined : record)
    fail(reason)
    change('Paused')
  }
  function exit() {
    const record = end()
    if (record) keep(record)
    set({ liveTalkKey: undefined })
    if (get().modal === 'voice') modal()
  }
  useLiveTool('voice', running, exit)
  const stopWords = useRef<string[]>(undefined)
  useTypedStop(
    running,
    () => stopWords.current,
    () => finish(),
  )
  // The usual phrases apply until the Bot's own are read.
  useEffect(() => {
    void window.hq
      .call('talkTiming', { profile: bot.id })
      .then(({ stopPhrases }) => {
        stopWords.current = stopPhrases
        if (exchange.current) exchange.current.stopPhrases = stopPhrases
      })
      .catch(() => {})
  }, [bot.id])
  useEffect(
    () => () => {
      const record =
        active.current && exchange.current?.record((performance.now() - startedAt.current) / 1000)
      active.current?.close()
      active.current = undefined
      if (record) keep(record)
      set({
        talkMuted: undefined,
        talkOn: undefined,
        ...(handedOver.current ? {} : { liveTalkKey: undefined }),
      })
    },
    [],
  )
  const heard = useTalkIdle(
    running,
    { muted, waiting: stage !== 'Listening' || !!pending || !!request },
    pause,
  )
  useEffect(
    () => set({ talkMuted: !!request || muted || !running, talkOn: running }),
    [muted, request, running],
  )
  useEffect(() => {
    if (!running) return
    const call = active.current
    const stop = (reason: string) => {
      if (call && active.current === call) pause(reason)
    }
    const session = watchAudioSession(stop, bot.id, true)
    // Headphones come and go. The call goes on with what is there.
    const devices = followDevices(
      () => get().prefs.microphone,
      () => {
        if (call && active.current === call) switchMicrophone(call)
      },
    )
    return () => {
      session()
      devices()
    }
  }, [running, bot.id])
  // Another microphone chosen in the call's menu.
  const used = useRef(chosen)
  useEffect(() => {
    if (used.current === chosen) return
    used.current = chosen
    if (active.current) switchMicrophone(active.current)
  }, [chosen])
  // ElevenLabs ends a session after ten minutes. The next one starts from what was said so far.
  useEffect(() => {
    if (engine !== 'elevenlabs-live' || stage === 'Connecting' || !running) return
    const timer = setTimeout(
      () =>
        active.current?.remember(
          renewalHistory(share ? voiceHistory(t.rows) : [], exchange.current?.transcript ?? []),
        ),
      1500,
    )
    return () => clearTimeout(timer)
  }, [engine, running, stage, share, lines, t.rows])
  useEffect(() => {
    session.current ??= t.sid
    if (
      !current ||
      session.current !== t.sid ||
      t.readonly ||
      t.archived ||
      bot.gatewayReadOnly ||
      t.profile !== bot.id
    ) {
      exit()
      return
    }
    if (recording && running) pause('Another recording started. The call ended.')
    else if (!online && running) pause('Reconnect before starting another call.')
    else if (
      t.prompts.length &&
      running &&
      !liveQuestion(t) &&
      !handing.current &&
      !(pending?.key === key && waitingInChat)
    )
      pause('Continue in chat to review the pending request. The microphone is off.')
  }, [
    current,
    recording,
    online,
    t.sid,
    t.readonly,
    t.archived,
    t.profile,
    bot.id,
    bot.gatewayReadOnly,
    t.prompts.length,
    running,
  ])
  useEffect(() => {
    if (!pending || !active.current || ((correction || request?.question) && busy)) return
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
      // The voice asks for an answer or an approval, or says where it waits. The call goes on.
      if (liveQuestion(receiving) || waitingInChat) return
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
      microphone(active.current, muted)
    }
    wait(undefined)
    requesting.current = false
    change('Listening')
    const text = autoReadable(row) ? row.text.trim() : 'Check the conversation for the result.'
    const prompt = receiving.rows.find((m) => m.id === pending.id && m.role === 'user')
    if (pending.key === key && prompt && autoReadable(row)) exchange.current?.heardReply(prompt.text, text)
    tell(pending, text || 'The request finished without a spoken result.', true)
  }, [pending, receiving, correction, busy])
  // A provider accepts one result for each call. Later words are only spoken.
  function tell(p: Pending, text: string, result = false) {
    if (engine === 'gpt-live' || p.open) active.current?.answer(p.call, text)
    else active.current?.say(text, result)
  }
  useEffect(() => {
    if (!running || stage === 'Connecting' || !active.current || busy) return
    const id = asking && promptReview(asking)
    if (request?.question && (!id || promptReview(request.question) !== id)) {
      active.current.answer(request.call, 'This question was already answered. Nothing was sent.', 'not_sent')
      microphone(active.current, muted)
      review(undefined)
      requesting.current = !!pending
    }
    if (id === askedAloud.current) return
    askedAloud.current = id
    if (!asking) return
    exchange.current?.discardInput(false)
    if (!pending) active.current.say(spokenQuestion(asking))
    else if (engine !== 'gpt-live' && pending.working) active.current.say(spokenQuestion(asking))
    else {
      tell(pending, spokenQuestion(asking))
      if (engine !== 'gpt-live') wait({ ...pending, open: false })
    }
  }, [asking, stage, running, busy, request])
  function start() {
    if (active.current || !original || !current || !online || get().recording || !accepting(t) || !selected)
      return
    const words = new SpokenExchange(get().prefs.wordFixes)
    words.stopPhrases = stopWords.current
    exchange.current = words
    askedAloud.current = undefined
    approvals.current = new ApprovalVoice(engine === 'gemini-live')
    startedAt.current = performance.now()
    noteVoice('conversation started: ' + liveEngines[engine])
    hold(undefined)
    remember(undefined)
    stopPlayback()
    show([])
    fail('')
    refuseKey(false)
    open(undefined)
    change('Connecting')
    const call = new LiveCall(
      bot.id,
      engine,
      (event) => {
        if (active.current !== call) return
        approvals.current?.hear(event, performance.now())
        if (event.kind === 'speech') return
        if (event.kind === 'input' && approvals.current?.talking) decided.current = undefined
        if (event.kind !== 'ask' || !holdAsk(call, event)) deliver.current?.(event)
      },
      (message, kind) => {
        if (active.current !== call) return
        const s = get()
        // The gateway said why it did not start this call, so the person reads that and chooses.
        if (call.refused) {
          refuseKey(!!call.refused.key)
          pause(message, 'stopped')
          if (!get().modal) modal('voice')
        } else if (kind === 'engine' && s.status === 'online' && !s.gatewayOpen && !s.host?.readOnly)
          fallBack(call.reason)
        // A microphone that went away only pauses. One that is refused, or an engine that failed, stops.
        else pause(message, kind === 'microphone' && !micRefused(message) ? 'paused' : 'stopped')
      },
      (message) => {
        if (active.current === call) toast(uiText(message))
      },
    )
    deliver.current = (event) => {
      if (active.current !== call) return
      if (event.kind === 'ready') {
        change('Listening')
        playConnectedChime()
      }
      if (event.kind === 'input' || event.kind === 'output') heard()
      // Until an approval is settled the running request takes no new work.
      const card = event.kind === 'ask' && event.tool !== 'cancel_hermes' ? openApproval() : undefined
      const updating =
        event.kind === 'ask' && (event.tool === 'steer_hermes' || event.tool === 'cancel_hermes')
      const answer = words.accept(
        event,
        !card &&
          !microphoneMuted.current &&
          (!requesting.current ||
            (!!question.current && !inReview.current) ||
            (!!working.current && (event.kind === 'input' || updating))),
      )
      if (event.kind === 'input' || event.kind === 'output') show(words.transcript)
      if (answer === 'finish') {
        // "Stop" can be the answer to an approval. It ends the call only when it was not.
        if (
          event.kind === 'input' &&
          approvals.current?.talking &&
          ['asking', 'ready'].includes(approvalState()!)
        )
          stopHeard.current = true
        else finish()
        return
      }
      if (answer === 'unheard') {
        const state = card && approvals.current?.state(card)
        const now = performance.now()
        // "Say yes or no" is only for a card that takes the answer, and it was just said when that answer did not count.
        if (
          event.kind === 'ask' &&
          (state === 'chat' || (state === 'ready' && !approvals.current?.told(now)))
        ) {
          if (state === 'ready') approvals.current?.tell(now)
          call.answer(event.call, uiText(state === 'ready' ? stillOpen : waitsInChat))
        } else if (event.kind === 'ask')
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
        const asked = answer.tool === 'cancel_hermes' ? undefined : question.current
        if (updating && !asked && (!working.current || working.current.key !== at())) {
          call.answer(answer.call, 'No matching spoken request is active.', 'not_sent')
          return
        }
        requesting.current = true
        microphone(call, true)
        call.interrupt()
        attach(true)
        if (!asked) open(undefined)
        review(asked ? { ...answer, question: asked } : answer)
      }
    }
    agree(choices)
    set({ liveTalkKey: key, voiceEnded: undefined, ...(get().modal === 'voice' ? { modal: undefined } : {}) })
    active.current = call
    void call.start(get().prefs.microphone, share ? voiceHistory(t.rows) : [])
  }
  useEffect(() => {
    if (asked) resume()
  }, [])
  // What stands in the way is explained in the dialog.
  function resume() {
    start()
    if (!active.current) modal('voice')
  }
  /** What was being said when the microphone goes off answers no approval, however late its words come. */
  function microphone(call: LiveCall, off: boolean) {
    call.setMuted(off)
    if (off) approvals.current?.forget()
    else approvals.current?.unmuted(performance.now())
  }
  /** Another microphone: what the old one heard answers no approval. */
  function switchMicrophone(call: LiveCall) {
    stopHeard.current = false
    approvals.current?.forget()
    if (!microphoneMuted.current && !inReview.current) approvals.current?.unmuted(performance.now())
    void call.useMicrophone(get().prefs.microphone)
  }
  function openApproval() {
    const at = working.current
    return at && !inReview.current ? liveApproval(get().threads[at.key]) : undefined
  }
  const approvalState = () => approvals.current?.state(openApproval())
  /** The engine may hand the answer to an approval over as a request. It is never both. */
  function holdAsk(call: LiveCall, event: Extract<LiveEvent, { kind: 'ask' }>) {
    if (heldCalls.current.has(event.call)) return true
    const now = performance.now()
    const recent = !approvals.current?.talking && !!decided.current && now - decided.current.at < 5000
    if (!recent && !approvals.current?.holds(openApproval(), now)) return false
    heldCalls.current.add(event.call)
    if (recent) tellDecision(call, event.call)
    else waitingAsks.current.push({ event, at: now })
    return true
  }
  function tellDecision(call: LiveCall, id: string) {
    const result = decided.current
    if (!result) return
    result.told = true
    void result.outcome.then((text) => {
      if (active.current === call) call.answer(id, text)
    })
  }
  function answerApproval(call: LiveCall, { card, value }: Extract<ApprovalStep, { kind: 'answer' }>) {
    const at = working.current
    if (!at) return
    exchange.current?.discardInput(false)
    stopHeard.current = false
    const jobs = value === 'once' ? card.q.approval?.jobs?.map((job) => job.index) : undefined
    const result = {
      at: performance.now(),
      told: false,
      outcome: answerQuestion(at.key, card.q, { value, ...(jobs ? { include: jobs } : {}) }).then(
        () => uiText(value === 'once' ? 'Allowed once.' : 'Denied.'),
        (error) => {
          const text = uiText(unconfirmed)
          if (active.current === call) {
            approvals.current?.leave(card)
            toast(error)
            if (!result.told) call.say(text)
          }
          return text
        },
      ),
    }
    decided.current = result
    for (const { event } of waitingAsks.current.splice(0)) tellDecision(call, event.call)
  }
  function watchApprovals() {
    const call = active.current
    const voice = approvals.current
    if (!call || !voice) return
    const now = performance.now()
    const card = openApproval()
    const step = voice.tick(now, call.speaking, card)
    expectAnswer(voice.state(card))
    if (step?.kind === 'answer') return answerApproval(call, step)
    // A yes for a card that is gone, or not heard yet, is not a request to the Bot either.
    if (step?.spent) exchange.current?.discardInput(false)
    if (step && stopHeard.current) return finish()
    if (step?.kind === 'say') {
      // The engine handed over what the person said to a card it has to ask again. The question is the reply.
      const [held, ...rest] = waitingAsks.current.filter(({ event }) => event.tool !== 'cancel_hermes')
      waitingAsks.current = waitingAsks.current.filter(({ event }) => event.tool === 'cancel_hermes')
      if (held) call.answer(held.event.call, step.card.speech)
      else call.say(step.card.speech)
      for (const { event } of rest)
        call.answer(event.call, 'Wait for the user to speak. No request was sent.', 'not_sent')
    }
    // Noise is not talk that ends: it holds a request back for a while only.
    const due = waitingAsks.current.filter(
      ({ at }) => step?.kind === 'other' || now - at > (voice.talking ? 12_000 : 2500),
    )
    waitingAsks.current = waitingAsks.current.filter((held) => !due.includes(held))
    for (const { event } of due) deliver.current?.(event)
  }
  const watch = useRef(watchApprovals)
  watch.current = watchApprovals
  const talking = running && stage !== 'Connecting'
  useEffect(() => {
    if (!talking) return
    const timer = setInterval(() => watch.current(), 100)
    return () => clearInterval(timer)
  }, [talking])
  function decline() {
    if (!request || !active.current || submitting.current) return
    active.current.answer(request.call, 'The user declined this request. Do not act on it.', 'not_sent')
    microphone(active.current, muted)
    review(undefined)
    requesting.current = !!pending
  }
  // The remembered grant covers only the original chat, without extra context.
  // Another destination, a changed session or a busy chat still needs review.
  const automatic = useRef(false)
  automatic.current = autoRequests && destination === bot.id && current && online && session.current === t.sid
  const tried = useRef<string>(undefined)
  const clear =
    !!request &&
    automatic.current &&
    (request.question || correction ? (!!pending || !!request.question) && !busy : accepting(t))
  useEffect(() => {
    if (!clear || !request || tried.current === request.call) return
    tried.current = request.call
    void approve(false, true)
  }, [request, clear])
  async function approve(withContext = context, unattended = false) {
    const call = active.current
    if (!call || !request || !selected || submitting.current) return
    submitting.current = true
    let sending = false
    // It goes to the chat of this call, whichever chat is in front. A review also needs its window open.
    const here = () => get().liveTalkKey === at() && (unattended || get().modal === 'voice')
    submit(true)
    fail('')
    try {
      if (request.question) {
        await answerBot(call, request, request.question, here)
        return
      }
      if (correction) {
        const chat = get().threads[key]
        if (
          !pending?.run ||
          !Number.isSafeInteger(chat?.generation) ||
          chat.generation <= 0 ||
          pending.key !== key ||
          !here() ||
          chat?.sid !== pending.sid ||
          chat.profile !== bot.id ||
          chat.turn?.id !== pending.run ||
          !chat.running ||
          chat.branch ||
          chat.submitting ||
          (chat.prompts.length && request.tool !== 'cancel_hermes') ||
          chat.held ||
          chat.queued.length ||
          chat.compacting ||
          chat.readonly ||
          chat.archived ||
          chat.cachedAt ||
          chat.error ||
          chat.loading
        )
          throw Error('This spoken request changed. Check the original chat.')
        const cancel = request.tool === 'cancel_hermes'
        if (cancel) {
          if (!(await interrupt(key))) throw Error('Could not stop the reply.')
        } else {
          const pass: { id: string; correctionGeneration: number; receipt?: Receipt } = {
            id: crypto.randomUUID(),
            correctionGeneration: chat.generation,
          }
          await send(request.request, false, undefined, key, false, pass)
          if (!pass.receipt || !['scheduled', 'steered'].includes(pass.receipt.status))
            throw Error('Check the correction in chat before trying again.')
          if (active.current === call) wait({ ...pending, id: pass.id })
        }
        if (active.current !== call) return
        call.answer(request.call, '', cancel ? 'cancelled' : 'steered')
        if (cancel) {
          tell(pending, 'The user stopped this request.')
          wait(undefined)
          requesting.current = false
        }
        review(undefined)
        microphone(call, muted)
        return
      }
      const target = destination === bot.id ? at() : keyFor(destination)
      if (target !== key) await loadMain(destination)
      if (active.current !== call || !here()) return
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
          'The user is on a live voice call. Reply concisely. HQ asks for approvals itself.',
          withContext ? request.context : '',
        ]
          .filter(Boolean)
          .join('\n'),
      }
      const since = Date.now()
      sending = true
      handing.current = target === at()
      change('Working')
      await send(request.request, true, undefined, target, false, pass)
      if (active.current !== call) return
      // The first request of a new chat gave that chat its own key.
      const receiver = handing.current ? at() : target
      const chat = get().threads[receiver]
      if (!pass.receipt || pass.receipt.status === 'unknown' || !chat?.sid || chat.sid !== pass.receipt.sid) {
        pause('Delivery is unconfirmed. Check the conversation before retrying.')
        return
      }
      if (request.tool === 'ask_hermes') call.answer(request.call, '', 'working')
      open({ profile: destination, sid: chat.sid })
      wait({
        key: receiver,
        profile: destination,
        id: pass.id,
        sid: chat.sid,
        at: since,
        run: pass.receipt.run,
        call: request.call,
        open: true,
        working: request.tool === 'ask_hermes',
      })
      review(undefined)
      microphone(call, muted)
    } catch (error) {
      if (active.current === call) {
        fail(errorText(error))
        if (sending) pause('Check the conversation before trying again.')
      }
    } finally {
      handing.current = false
      if (active.current === call) {
        submitting.current = false
        submit(false)
      }
    }
  }
  async function answerBot(call: LiveCall, request: Request, asked: Question, here: () => boolean) {
    const target = pending?.key ?? key
    const before = get().threads[target]
    if (!before?.sid || !here()) throw Error('This question changed. Answer it in chat.')
    const reply = spokenAnswers(asked, request.request)
    if (!reply) {
      call.answer(request.call, 'That was not one of the choices. ' + spokenQuestion(asked))
      review(undefined)
      microphone(call, muted)
      requesting.current = !!pending
      return
    }
    await answerQuestion(target, asked, reply)
    if (active.current !== call) return
    review(undefined)
    microphone(call, muted)
    const user = before.rows.findLast((row) => row.role === 'user')
    const run = pending?.run ?? before.turn?.id
    if (!pending && (!user || !run)) {
      call.answer(request.call, 'The answer was sent. The reply appears in chat.')
      requesting.current = false
      change('Listening')
      return
    }
    // The reply belongs to the turn that asked.
    const { tool } = request
    if (engine !== 'gpt-live' && tool)
      call.answer(request.call, '', tool === 'steer_hermes' ? 'steered' : 'working')
    const waiting = pending ?? {
      key: target,
      profile: before.profile,
      sid: before.sid,
      at: Date.now(),
      id: user!.id,
      run: run!,
    }
    wait({
      ...waiting,
      call: request.call,
      open: engine === 'gpt-live' || tool !== 'steer_hermes',
      working: tool === 'ask_hermes',
    })
    requesting.current = true
    change('Working')
  }
  function toggleMute() {
    const next = !microphoneMuted.current
    microphoneMuted.current = next
    if (next) {
      exchange.current?.discardInput()
      stopHeard.current = false
    }
    if (active.current) microphone(active.current, next)
    mute(next)
  }
  function hush(off: boolean) {
    active.current?.quiet(off)
    quiet(off)
  }
  if (finished && !compact)
    return (
      <Dialog
        label={uiText('Review voice transcript')}
        className="voice-dialog live-voice"
        onClose={completeReview}
      >
        <VoiceRecordReview
          record={finished}
          bot={bot}
          chat={key}
          session={session.current}
          ready={original && current && online && accepting(t)}
          done={completeReview}
          thenOpen={afterReview.current && bots.find((b) => b.id === afterReview.current?.profile)?.name}
        />
      </Dialog>
    )
  if (compact)
    return (
      <TalkBar
        label={uiText('Live voice chat')}
        name={bot.name}
        status={
          finished
            ? uiText('Transcript')
            : request
              ? uiText('Review request')
              : asking
                ? uiText('Question')
                : approval
                  ? uiText('Approval needed')
                  : muted
                    ? uiText('Muted')
                    : uiText(stage)
        }
        words={running && lines.at(-1)?.role === 'user' ? lines.at(-1)!.text.slice(-120) : ''}
        since={running ? startedAt.current : undefined}
        center={
          running
            ? {
                icon: Square,
                label: uiText('Interrupt voice'),
                disabled: stage === 'Connecting',
                action: () => active.current?.interrupt(),
              }
            : undefined
        }
        audio={running ? { silent, quiet: hush } : undefined}
        stopped={!finished && stage === 'Paused' && stopped ? { ...stopped, resume } : undefined}
        mute={
          running
            ? {
                on: muted,
                paused: !!request,
                disabled: !!request || stage === 'Connecting',
                toggle: toggleMute,
              }
            : undefined
        }
        end={finished ? undefined : () => finish()}
        away={!original && session.current ? { profile: bot.id, sid: session.current } : undefined}
      />
    )
  function transcript(label: string, messages: Spoken[]) {
    return (
      <details key={label}>
        <summary>
          <ChevronDown size={15} />
          {label}
        </summary>
        {messages.map((m, i) => (
          <p key={i}>
            <strong>{m.role === 'user' ? uiText('You') : bot.name}</strong> {m.text}
          </p>
        ))}
      </details>
    )
  }
  const automaticRow = (
    <Row
      detail={uiText(
        'To this chat only, also while you work elsewhere. The voice provider receives replies. Extra spoken context stays out.',
      )}
      right={
        <Toggle
          label={uiText('Send spoken requests automatically')}
          on={autoRequests}
          change={(auto) => choose({ auto })}
        />
      }
    >
      {uiText('Send spoken requests automatically')}
    </Row>
  )
  const picker = (
    <Row
      right={
        <Select
          label={uiText('Bot for voice requests')}
          options={options.map((b) => [b.id, b.name])}
          value={destination}
          change={(id) => choose({ destination: id === bot.id ? undefined : id })}
          disabled={busy || !!pending}
        />
      }
    >
      Bot for requests
    </Row>
  )
  return (
    <Dialog label={uiText('Live voice chat')} className="voice-dialog live-voice" onClose={() => finish()}>
      {running && (
        <Button
          plain
          className="call-minimize"
          icon={Minimize2}
          label={uiText('Minimize call')}
          onClick={() => modal()}
        />
      )}
      <div className="live-call-details">
        {!request && !asking && !approval?.what && (
          <Face bot={bot} size={running ? 76 : 52} working={stage === 'Working'} front />
        )}
        <h2>
          {bot.name} · {nameOf(engine)}
        </h2>
        {running && <Elapsed since={startedAt.current} />}
        {error && <p role="alert">{uiText(error)}</p>}
        {stage === 'Paused' && stopped && (
          <div className="call-answer">
            <CopyDetails notice={talkNotice(stopped, bot.name)} />
            <MicrophoneSettings stop={stopped} />
          </div>
        )}
        {error && keyRefused && !running && (
          <button
            className="secondary"
            onClick={() => {
              exit()
              settings('Vault & keys', bot.id)
            }}
          >
            {uiText('Open Vault & keys')}
          </button>
        )}
        {!running ? (
          <>
            {stage === 'Paused' && lines.length > 0 && transcript('Review recent transcript', lines)}
            {stage === 'Paused' && recent && (
              <button className="secondary" onClick={() => finishReview(recent)}>
                {uiText('Review for chat')}
              </button>
            )}
            <p>
              The microphone streams to{' '}
              {engine === 'gpt-live'
                ? 'OpenAI'
                : engine === 'elevenlabs-live'
                  ? 'ElevenLabs'
                  : engine === 'gemini-live'
                    ? 'Google'
                    : 'xAI'}
              . You can talk over the voice. Provider charges may apply.
            </p>
            {picker}
            {destination === bot.id && automaticRow}
            <Row
              right={
                <Toggle
                  label={uiText('Share recent chat')}
                  on={share}
                  change={(share) => choose({ share })}
                />
              }
            >
              Share recent chat with the voice provider
            </Row>
            {share && transcript('Review shared text', voiceHistory(t.rows))}
            <Row
              detail={uiText(reviewDetail)}
              right={
                <Toggle
                  label={uiText('Review transcript after call')}
                  on={reviewAfter}
                  change={(review) => choose({ review })}
                />
              }
            >
              {uiText('Review transcript after call')}
            </Row>
            {!asked && (
              <p>{uiText('HQ remembers these choices for this Bot and starts right away next time.')}</p>
            )}
            {!accepting(t) && (
              <p>{uiText('Finish the current turn or review pending prompts in chat first.')}</p>
            )}
            <button
              className="primary"
              disabled={!current || !original || !online || !accepting(t) || !selected}
              onClick={start}
            >
              Start {nameOf(engine)}
            </button>
            <button
              className="secondary"
              disabled={!original}
              onClick={() => {
                handedOver.current = true
                set({ liveTalkKey: key, modal: undefined })
                standard()
              }}
            >
              Use standard voice
            </button>
          </>
        ) : request ? (
          <>
            <h3>{request.question ? uiText('Review spoken answer') : uiText('Review spoken request')}</h3>
            {request.question && <p>{spokenQuestion(request.question)}</p>}
            <p>{request.request}</p>
            {request.question ? null : correction ? (
              <p>{uiText('Apply this to the active voice request in this chat.')}</p>
            ) : (
              <>
                {picker}
                <Row
                  right={
                    <Toggle
                      label={uiText('Include spoken context')}
                      on={context}
                      change={attach}
                      disabled={busy}
                    />
                  }
                >
                  Include recent spoken context
                </Row>
                {context && (
                  <details>
                    <summary>
                      <ChevronDown size={15} />
                      {uiText('Review spoken context')}
                    </summary>
                    <p>{request.context}</p>
                  </details>
                )}
                <p>
                  {destination !== bot.id
                    ? fill('Send to the main chat with %@.', selected?.name ?? '')
                    : original
                      ? uiText('Send to this chat.')
                      : fill('Send to the chat with %@ where this call started.', bot.name)}{' '}
                  {uiText('The voice provider will receive the reply. The microphone is paused.')}
                </p>
              </>
            )}
          </>
        ) : (
          <>
            <p role="status">
              {asking
                ? muted
                  ? uiText('Microphone muted')
                  : uiText('Listening for your answer…')
                : approval && answering === 'chat'
                  ? uiText('Waiting for you in the chat')
                  : answering === 'ready' && !muted
                    ? uiText('Listening for your answer…')
                    : stage === 'Working' && !(approval && muted)
                      ? 'Waiting for ' + selected?.name
                      : muted
                        ? 'Microphone muted'
                        : stage === 'Listening'
                          ? 'Listening · Speak to interrupt'
                          : uiText('Connecting…')}
            </p>
            {asking && (
              <Prompt
                onCall
                key={promptReview(asking)}
                q={asking}
                t={pending ? receiving! : t}
                chatKey={pending?.key ?? key}
              />
            )}
            {approval?.what && pending && receiving && (
              <Prompt key={approval.key} q={approval.q} t={receiving} chatKey={pending.key} />
            )}
            <div className="live-lines">
              {lines.slice(-3).map((line, i) => (
                <p key={i}>
                  <strong>{line.role === 'user' ? uiText('You') : bot.name}</strong> {line.text.slice(-340)}
                </p>
              ))}
            </div>
            {!asking && !pending && picker}
            {!asking && destination === bot.id && automaticRow}
          </>
        )}
        {route && (
          <button className="secondary" onClick={() => finish(route)}>
            {running ? 'End call and open chat' : 'Open receiving chat'}
          </button>
        )}
      </div>
      {request && (
        <div className="live-choice">
          <button className="secondary" disabled={busy} onClick={decline}>
            {uiText('Decline')}
          </button>
          <button className="primary" disabled={!selected || busy} onClick={() => void approve()}>
            {request.question
              ? uiText('Send answer')
              : correction
                ? request.tool === 'cancel_hermes'
                  ? uiText('Stop reply')
                  : uiText('Steer reply')
                : 'Send to ' + selected?.name}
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
            label={uiText('Interrupt voice')}
            disabled={stage === 'Connecting'}
            onClick={() => active.current?.interrupt()}
          />
          <Button className="hang-up" icon={PhoneOff} label={uiText('End call')} onClick={() => finish()} />
          <Button
            label={silent ? 'Turn on speaker' : 'Turn off speaker'}
            icon={silent ? VolumeX : Volume2}
            onClick={() => hush(!silent)}
          />
          <AudioMenu silent={silent} quiet={hush} />
        </div>
      )}
    </Dialog>
  )
}
