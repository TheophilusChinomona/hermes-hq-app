import { uiText } from '../shared/localization'
import { errorWords } from '../shared/errorWords'
import { useEffect, useRef, useState } from 'react'
import {
  AudioLines,
  Check,
  ChevronRight,
  CirclePlay,
  CircleStop,
  Info,
  Mic,
  Settings2,
  Volume2,
} from 'lucide-react'
import { get, pref, settings, toast, useHQ } from '../store'
import type { Bot } from '../shared/types'
import { liveEngines, type VoiceEngine } from '../shared/liveVoice'
import { liveVoices, ownVoices, spokenVoice, voiceName, type BotVoice } from '../shared/liveVoices'
import { menuEngines } from '../shared/engineStatus'
import { readsAloud, defaultEngine, talkEngine } from '../shared/voicePreferences'
import { isOpenClaw, voiceWords } from '../shared/availability'
import { blockedReason, useEngineStatus } from '../engineStatus'
import { setReadReplies } from '../replyReader'
import { stopPlayback } from '../voice'
import {
  canChooseVoices,
  engineVoiceTitle,
  fill,
  notSaved,
  onVoiceChange,
  otherVoices,
  ownVoicesMessage,
  readVoice,
  sampleUrl,
  saveEveryVoice,
  saveVoice,
  sharedBot,
} from '../liveVoiceChoice'
import {
  Button,
  Dialog,
  Feedback,
  Menu,
  menuGroups,
  Row,
  Section,
  useResource,
  type Action,
  type MenuPoint,
} from './ui'
import './liveVoicePicker.css'

export function useSavedVoice(engine: VoiceEngine | undefined, profile: string | undefined) {
  const resource = useResource(
    async () => {
      if (!engine || !profile) return
      const { voice, reported } = await readVoice(engine, profile)
      return { current: spokenVoice(engine, voice ?? reported), picked: !!voice }
    },
    [engine, profile],
    true,
  )
  useEffect(() => onVoiceChange(resource.reload), [resource.reload])
  return resource
}
function useSamples(engine: VoiceEngine) {
  const [playing, mark] = useState<string>()
  const player = useRef<HTMLAudioElement>(undefined)
  function stop() {
    player.current?.pause()
    player.current = undefined
    mark(undefined)
  }
  useEffect(() => stop, [engine])
  function play(id: string) {
    stop()
    const url = sampleUrl(engine, id)
    if (!url || get().recording || get().liveTalkKey) return
    stopPlayback()
    const audio = (player.current = new Audio(url))
    const done = () => {
      if (player.current === audio) stop()
    }
    audio.onended = done
    mark(id)
    audio.play().catch(() => {
      if (player.current === audio) toast(uiText('Could not play this sample.'))
      done()
    })
  }
  return { playing, play, stop }
}

function VoiceList({
  engine,
  current,
  pick,
  disabled,
}: {
  engine: VoiceEngine
  current: string
  pick: (id: string) => void
  disabled?: boolean
}) {
  const samples = useSamples(engine)
  const voices = liveVoices[engine]
  const title = engineVoiceTitle(engine)
  return (
    <Section title={title} className="live-voices">
      {voices.map((voice) => {
        const playing = samples.playing === voice.id
        return (
          <div className="row" key={voice.id}>
            <label className="live-voice-choice">
              <input
                type="radio"
                name={'live-voice-' + engine}
                checked={current === voice.id}
                disabled={disabled}
                onChange={() => {
                  samples.play(voice.id)
                  pick(voice.id)
                }}
              />
              <span className="row-body">
                <span>{voice.name}</span>
                <small>{uiText(voice.feel)}</small>
              </span>
            </label>
            {sampleUrl(engine, voice.id) && (
              <Button
                plain
                icon={playing ? CircleStop : CirclePlay}
                label={fill(playing ? 'Stop %@' : 'Hear %@', voice.name)}
                onClick={() => (playing ? samples.stop() : samples.play(voice.id))}
              />
            )}
          </div>
        )
      })}
      {!voices.some((v) => v.id === current) && (
        <Row detail={uiText('Custom voice')} right={<Check size={16} aria-label={uiText('Selected')} />}>
          {voiceName(engine, current)}
        </Row>
      )}
    </Section>
  )
}

/** Without a bot this chooses for every bot, and asks before it takes a bot's own voice away. */
function VoiceDialog({ engine, bot, close }: { engine: VoiceEngine; bot?: Bot; close: () => void }) {
  const profile = bot?.id ?? sharedBot()?.id
  const saved = useSavedVoice(engine, profile)
  const readOnly = useHQ((s) => !!s.host?.readOnly)
  const [chosen, choose] = useState<string>()
  const [problem, report] = useState('')
  const [question, ask] = useState<{ voice: string; own: BotVoice[] }>()
  const latest = useRef<string>(undefined)
  const shared = saved.value?.current ?? spokenVoice(engine)
  const current = chosen ?? shared
  function restore() {
    latest.current = undefined
    choose(undefined)
    ask(undefined)
  }
  async function pick(voice: string) {
    if (!profile || voice === current || question) return
    latest.current = voice
    choose(voice)
    report('')
    if (bot) {
      try {
        await saveVoice(engine, bot.id, voice)
      } catch (error) {
        if (latest.current !== voice) return
        restore()
        report(uiText('Couldn’t change the voice') + '. ' + (error instanceof Error ? error.message : ''))
      }
      return
    }
    const others = await otherVoices(engine, profile)
    if (latest.current !== voice) return
    const own = ownVoices(shared, voice, others)
    if (own.length) ask({ voice, own })
    else await save(voice, [])
  }
  async function save(voice: string, keeping: string[]) {
    ask(undefined)
    const failed = await saveEveryVoice(engine, voice, keeping)
    if (latest.current === voice && failed.length) report(notSaved(failed))
  }
  return (
    <Dialog
      header
      label={bot ? fill('Voice for %@', bot.name) : engineVoiceTitle(engine)}
      className="live-voice-dialog"
      onClose={close}
    >
      <div className="dialog-body">
        {saved.value ? (
          <VoiceList
            engine={engine}
            current={current}
            pick={(id) => void pick(id)}
            disabled={readOnly || !!question}
          />
        ) : (
          <Feedback loading={saved.loading} error={saved.error} reload={saved.reload} />
        )}
        {problem && <p role="alert">{errorWords(problem)}</p>}
        <p className="settings-note">
          {readOnly
            ? uiText('This gateway is read only. Its voices cannot be changed here.')
            : bot
              ? fill('Heard the next time you talk with %@. Your other bots keep their voices.', bot.name)
              : uiText('Heard the next time you talk. A Bot can have a voice of its own in Bot Info.')}
        </p>
      </div>
      {question && (
        <Dialog label={uiText('Change Every Bot’s Voice?')} className="live-voice-question" onClose={restore}>
          <h2>{uiText('Change Every Bot’s Voice?')}</h2>
          <p>{ownVoicesMessage(engine, question.own)}</p>
          <button className="primary" data-focus onClick={() => void save(question.voice, [])}>
            {uiText('Change All Bots')}
          </button>
          <button
            className="secondary"
            onClick={() =>
              void save(
                question.voice,
                question.own.map((b) => b.id),
              )
            }
          >
            {question.own.length === 1 ? uiText('Keep Its Own Voice') : uiText('Keep Their Own Voices')}
          </button>
          <button className="secondary" onClick={restore}>
            {uiText('Cancel')}
          </button>
        </Dialog>
      )}
    </Dialog>
  )
}
function VoiceRow({ engine, bot }: { engine: VoiceEngine; bot?: Bot }) {
  const [open, show] = useState(false)
  const saved = useSavedVoice(engine, bot?.id ?? sharedBot()?.id)
  const value = saved.value && voiceName(engine, saved.value.current)
  const title = bot ? fill('%@ voice', liveEngines[engine]) : engineVoiceTitle(engine)
  return (
    <>
      <Row
        icon={bot ? Volume2 : undefined}
        label={value ? title + ', ' + value : title}
        action={() => show(true)}
        detail={
          !bot
            ? uiText('Every Bot, unless it has a voice of its own.')
            : saved.value &&
              uiText(saved.value.picked ? 'Chosen for this bot.' : 'The gateway’s default voice.')
        }
        right={
          <>
            <small>{value}</small>
            <ChevronRight className="muted" size={16} />
          </>
        }
      >
        {title}
      </Row>
      {open && <VoiceDialog engine={engine} bot={bot} close={() => show(false)} />}
    </>
  )
}
export function SharedVoiceRow() {
  const engine = useHQ((s) => defaultEngine(s.prefs))
  return engine === 'standard' ? null : <VoiceRow key={engine} engine={engine} />
}
/** Standard speaks with the Text to Speech voice, so its row opens that setting instead. */
export function BotVoiceRow({ bot, standard }: { bot: Bot; standard?: boolean }) {
  const engine = useHQ((s) => talkEngine(s.prefs, bot.id))
  const available = useHQ((s) => s.host?.engine !== 'openclaw')
  if (!available || !canChooseVoices(bot)) return null
  if (engine !== 'standard') return <VoiceRow key={engine + bot.id} engine={engine} bot={bot} />
  return standard ? (
    <Row
      icon={Volume2}
      action={() => settings('Voice & microphone', bot.id)}
      right={
        <>
          <small>{uiText('Text to Speech')}</small>
          <ChevronRight className="muted" size={16} />
        </>
      }
    >
      {uiText('Voice')}
    </Row>
  ) : null
}

/** The voice button's own menu. A choice here is for this chat's bot alone. */
export function TalkMenu({
  bot,
  at,
  close,
  start,
  dictate,
  help,
  disabled,
}: {
  bot: Bot
  at: MenuPoint
  close: () => void
  start: () => void
  /** Left out while a recording is already open. */
  dictate?: () => void
  help: () => void
  disabled?: boolean
}) {
  const claw = useHQ((s) => isOpenClaw(s.host))
  const prefs = useHQ((s) => s.prefs)
  const readOnly = useHQ((s) => !!s.host?.readOnly)
  const engine = claw ? 'standard' : talkEngine(prefs, bot.id)
  const live = engine === 'standard' ? undefined : engine
  const status = useEngineStatus(bot.id, !claw)
  const reads = readsAloud(prefs)
  // Words made on this Mac do not need the gateway's speech to text.
  const speechOff = useHQ((s) => voiceWords(s.host, s.prefs)) !== 'mac' && !claw
  const timing = useResource(
    async () => (speechOff ? window.hq.call('talkTiming', { profile: bot.id }) : undefined),
    [bot.id, speechOff],
  )
  const noWords = !!timing.value?.speechToTextOff
  const saved = useSavedVoice(live, bot.id)
  const current = live && saved.value?.current
  const voices: Action[] =
    live && current
      ? [
          ...(liveVoices[live].some((v) => v.id === current)
            ? []
            : [
                {
                  label: voiceName(live, current),
                  hint: uiText('Custom voice'),
                  choice: 'radio' as const,
                  checked: true,
                },
              ]),
          ...liveVoices[live].map((voice): Action => ({
            label: voice.name,
            hint: uiText(voice.feel),
            choice: 'radio',
            checked: voice.id === current,
            disabled: readOnly,
            action: () => {
              if (voice.id === current) return
              void saveVoice(live, bot.id, voice.id).then(
                () => toast(fill('%@ will speak as %@', bot.name, voice.name)),
                () => toast(uiText('Couldn’t change the voice')),
              )
            },
          })),
        ]
      : []
  const engines: Action[] = menuEngines(engine, status).map((id) => ({
    label: id === 'standard' ? uiText('Standard') : liveEngines[id],
    hint: blockedReason(id, status),
    choice: 'radio',
    checked: engine === id,
    disabled: !!blockedReason(id, status),
    action: () => pref({ talkEngine: { ...get().prefs.talkEngine, [bot.id]: id } }),
  }))
  return (
    <Menu
      at={at}
      close={close}
      items={menuGroups(
        [{ icon: AudioLines, label: uiText('Start voice chat'), disabled, action: start }],
        claw
          ? []
          : [
              {
                label: uiText('Voice engine'),
                hint: live ? liveEngines[live] : uiText('Standard'),
                sub: engines,
              },
              ...(live
                ? [
                    {
                      label: uiText('Voice'),
                      hint: current
                        ? voiceName(live, current)
                        : saved.error
                          ? uiText('Unavailable')
                          : uiText('Loading…'),
                      disabled: !voices.length,
                      sub: voices,
                    },
                  ]
                : []),
            ],
        [
          {
            icon: Volume2,
            label: uiText('Read Replies Aloud'),
            choice: 'checkbox',
            checked: reads,
            action: () => setReadReplies(!reads),
          },
          ...(dictate
            ? [
                {
                  icon: Mic,
                  label: uiText('Dictate with Hermes'),
                  disabled: disabled || noWords,
                  hint: noWords ? uiText('Speech to Text is off') : undefined,
                  action: dictate,
                },
              ]
            : []),
        ],
        [
          { icon: Info, label: uiText('How Voice Works'), action: help },
          {
            icon: Settings2,
            label: uiText('Voice settings…'),
            action: () => settings('Voice & microphone', bot.id),
          },
        ],
      )}
    />
  )
}
