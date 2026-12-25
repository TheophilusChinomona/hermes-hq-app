import { computerText } from '../computerText'
import { useEffect, useRef, useState } from 'react'
import { ChevronLeft } from 'lucide-react'
import { playCompletionSound } from '../completionSound'
import { awakeHoldCount } from '../keepAwake'
import { useLiveTool } from '../liveTools'
import { useReadAloud } from '../readAloud'
import { get, set, toast, useHQ, type State } from '../store'
import { canUseMicrophone, transcribesOnGateway, voiceWords } from '../shared/availability'
import { errorText } from '../shared/identity'
import { uiText } from '../shared/localization'
import {
  factRows,
  shownFact,
  testStatusText,
  voiceReport,
  type DiagnosticFacts,
  type TestStatus,
} from '../shared/voiceDiagnostics'
import { eventLine } from '../shared/voiceReport'
import { heardWords, memoRecording, speechBusy, stopPlayback, type MemoClip } from '../voice'
import { noteVoice, talkStopKind, useVoiceEvents } from '../voiceEvents'
import { Row, Section, copy } from './ui'
import './voiceDiagnostics.css'

const testKey = 'voice-diagnostics'
const testSeconds = 3
type Running = 'recording' | 'playing' | 'transcribing'
type Take = MemoClip & { input?: string }

function owner(s: State, testing?: Running) {
  if (s.liveTalkKey || s.modal === 'voice') return 'conversation'
  if (testing === 'recording') return 'diagnostics'
  if (s.recording && s.recording !== testKey) return s.modal === 'voiceMemo' ? 'voice memo' : 'dictation'
  return speechBusy() ? 'read aloud' : testing === 'playing' ? 'diagnostics' : undefined
}
const routeName = (devices: MediaDeviceInfo[], kind: MediaDeviceKind, id?: string) => {
  const rows = devices.filter((d) => d.kind === kind)
  const device =
    (id && rows.find((d) => d.deviceId === id)) || rows.find((d) => d.deviceId === 'default') || rows[0]
  return device?.label.replace(/^Default - /, '') || undefined
}
function factText(value: string) {
  const text = shownFact(value)
  const [, before, inner, after] = /^(Yes|On this device) \((.+?)( holds)?\)$/.exec(text) ?? []
  if (before === 'On this device') return computerText('On this Mac (%@)').replace('%@', () => inner)
  return after ? uiText('Yes (%@ holds)').replace('%@', () => inner) : uiText(text)
}
async function readFacts(testing?: Running): Promise<DiagnosticFacts> {
  const [access, devices] = await Promise.all([
    window.hq.call('microphoneAccess', {}).catch(() => ({ status: 'unknown' as const })),
    navigator.mediaDevices?.enumerateDevices().catch(() => []) ?? [],
  ])
  const s = get()
  const by = owner(s, testing)
  const microphone = !!s.recording || by === 'conversation'
  const words = voiceWords(s.host, s.prefs)
  const language = s.prefs.recognitionLanguage
  return {
    permission: {
      granted: 'allowed',
      denied: 'denied',
      restricted: 'denied',
      'not-determined': 'not asked',
      unknown: 'unknown',
    }[access.status],
    owner: by,
    microphone,
    paused: talkStopKind(),
    input: microphone ? routeName(devices, 'audioinput', s.prefs.microphone) : undefined,
    output: routeName(devices, 'audiooutput', by === 'conversation' ? s.prefs.speaker : undefined),
    holds: awakeHoldCount(),
    memo: by === 'voice memo',
    liveWords:
      words === 'mac'
        ? `on this device (${language && language !== 'system' ? language : navigator.language})`
        : words === 'gateway'
          ? 'from Hermes'
          : words === 'preview'
            ? 'preview every 5 seconds'
            : 'off',
  }
}

/** Record a few seconds, hear them back and read them back. The recording stays in memory and goes with the page. */
export function VoiceDiagnostics({ profile, back }: { profile: string; back: () => void }) {
  const [running, run] = useState<Running>()
  const [status, say] = useState<TestStatus>({ is: 'start' })
  const [take, keep] = useState<Take>()
  const [facts, show] = useState<DiagnosticFacts>()
  const events = useVoiceEvents()
  const reading = useReadAloud((s) => !!s.reading)
  const online = useHQ((s) => s.status === 'online')
  const allowed = useHQ((s) => canUseMicrophone(s.host, s.prefs))
  const onDevice = useHQ((s) => voiceWords(s.host, s.prefs) === 'mac')
  const busy = useHQ((s) => !!s.liveTalkKey || (!!s.recording && s.recording !== testKey))
  const test = useRef(0)
  const microphone = useRef<Awaited<ReturnType<typeof memoRecording>> | undefined>(undefined)
  const player = useRef<{ audio: HTMLAudioElement; url: string } | undefined>(undefined)
  const now = useRef(running)
  now.current = running

  const refresh = () =>
    void readFacts(now.current).then((next) =>
      show((old) => (JSON.stringify(old) === JSON.stringify(next) ? old : next)),
    )
  function silence() {
    const playing = player.current
    player.current = undefined
    if (!playing) return
    playing.audio.onended = playing.audio.onerror = null
    playing.audio.pause()
    playing.audio.removeAttribute('src')
    URL.revokeObjectURL(playing.url)
  }
  function end(note: string) {
    const was = now.current
    test.current++
    silence()
    microphone.current?.stop(true)
    microphone.current = undefined
    if (get().recording === testKey) set({ recording: undefined })
    if (!was) return
    run(undefined)
    say({ is: 'start' })
    noteVoice('diagnostics: test ended, ' + note)
  }
  const ending = useRef(end)
  ending.current = end
  useLiveTool('microphone', running === 'recording', () => end('the gateway changed'))
  useEffect(() => () => ending.current('the page was left'), [])
  useEffect(() => {
    refresh()
    const timer = window.setInterval(() => {
      if (!document.hidden) refresh()
    }, 3000)
    navigator.mediaDevices?.addEventListener('devicechange', refresh)
    return () => {
      window.clearInterval(timer)
      navigator.mediaDevices?.removeEventListener('devicechange', refresh)
    }
  }, [running, reading, busy])
  // A conversation took the microphone or the speaker.
  useEffect(() => {
    if (busy && now.current && now.current !== 'transcribing') {
      ending.current('another voice feature started')
      say({ is: 'busy' })
    }
  }, [busy])

  async function record() {
    if (running) return
    if (busy || get().recording) return say({ is: 'busy' })
    stopPlayback()
    silence()
    keep(undefined)
    const id = ++test.current
    run('recording')
    say({ is: 'recording' })
    set({ recording: testKey })
    noteVoice('diagnostics: test take began')
    const current = () => test.current === id
    try {
      const mic = await memoRecording(
        () => {},
        profile,
        onDevice,
        () => {},
        current,
      )
      if (!current()) return mic.stop(true)
      microphone.current = mic
      refresh()
      const timer = window.setTimeout(() => mic.stop(), testSeconds * 1000)
      const clip = await mic.done.finally(() => window.clearTimeout(timer))
      if (!current()) return
      if (!clip || clip.seconds < 0.15) throw Error('Nothing was recorded.')
      if (clip.interrupted && clip.seconds < testSeconds - 0.5) throw Error(clip.interrupted)
      const devices = (await navigator.mediaDevices.enumerateDevices().catch(() => [])) as MediaDeviceInfo[]
      if (!current()) return
      const input = routeName(devices, 'audioinput', get().prefs.microphone)
      keep({ ...clip, input })
      say({ is: 'recorded', bytes: clip.data.byteLength, input })
      noteVoice(
        'diagnostics: test take ended ' +
          Math.round(clip.seconds * 1000) +
          ' ms, ' +
          (Math.max(...clip.wave) > 3 ? 'sound heard' : 'no sound heard'),
      )
    } catch (error) {
      if (!current()) return
      const { status: access } = await window.hq
        .call('microphoneAccess', {})
        .catch(() => ({ status: 'unknown' as const }))
      if (!current()) return
      if (access === 'denied' || access === 'restricted') {
        say({ is: 'microphoneOff' })
        noteVoice('diagnostics: the microphone is not allowed')
      } else {
        say({ is: 'recordFailed', reason: errorText(error) })
        noteVoice('diagnostics: test take failed: ' + errorText(error))
      }
    } finally {
      if (current()) {
        microphone.current = undefined
        run(undefined)
        if (get().recording === testKey) set({ recording: undefined })
      }
    }
  }
  function play() {
    if (running || !take) return
    stopPlayback()
    silence()
    const id = ++test.current
    const url = URL.createObjectURL(new Blob([take.data], { type: 'audio/wav' }))
    const audio = new Audio(url)
    player.current = { audio, url }
    run('playing')
    noteVoice('diagnostics: playing the test take')
    const done = (ok: boolean) => {
      if (test.current !== id) return
      silence()
      run(undefined)
      say(
        ok
          ? { is: 'played', seconds: take.seconds }
          : { is: 'playFailed', reason: 'The test take can’t be played.' },
      )
      noteVoice(ok ? `diagnostics: played ${take.seconds.toFixed(1)} s` : 'diagnostics: playback failed')
    }
    audio.onended = () => done(true)
    audio.onerror = () => done(false)
    void audio.play().catch(() => done(false))
  }
  async function transcribe() {
    if (running || !take) return
    const id = ++test.current
    run('transcribing')
    noteVoice('diagnostics: transcribing the test take')
    const started = performance.now()
    let next: TestStatus
    try {
      const { host, prefs } = get()
      const words = take.onDevice
        ? heardWords(take.liveText ?? '')
        : await window.hq.call('transcribe', {
            profile,
            data: take.data,
            mime: 'audio/wav',
            relay: transcribesOnGateway(host, prefs),
          })
      next = { is: 'transcribed', words }
    } catch (error) {
      next = { is: 'transcribeFailed', reason: errorText(error) }
    }
    if (test.current !== id) return
    const ms = Math.round(performance.now() - started)
    run(undefined)
    say(next)
    noteVoice(
      next.is === 'transcribed'
        ? `diagnostics: transcription answered in ${ms} ms, ${next.words.trim() ? 'speech found' : 'no speech'}`
        : `diagnostics: transcription failed after ${ms} ms`,
    )
  }
  const shown: TestStatus = status.is === 'start' && busy ? { is: 'busy' } : status
  const deviceTest = take ? !!take.onDevice : onDevice
  const rows = facts ? factRows(facts) : []
  async function copyReport() {
    const { host } = get()
    const rows = factRows(await readFacts(now.current))
    await copy(
      voiceReport({
        version: host?.version ?? '?',
        platform: host?.platform,
        system: host?.system ?? '?',
        now: new Date(),
        rows,
        status,
        onDevice: deviceTest,
        events,
      }),
    )
  }
  return (
    <div className="voice-diagnostics">
      <button className="secondary" onClick={back}>
        <ChevronLeft size={14} />
        {uiText('Voice & microphone')}
      </button>
      <Section title={uiText('Voice Diagnostics')}>
        <div className="voice-test">
          <p>
            {uiText(
              'Record a short test and play it back. If voice misbehaves, copy the report at the end of this page.',
            )}
          </p>
          <div className="voice-tests">
            <button
              className="secondary"
              disabled={!!running || busy || !allowed}
              onClick={() => void record()}
            >
              {running === 'recording' ? uiText('Recording…') : uiText('Record 3 s')}
            </button>
            <button className="secondary" disabled={!!running || !take} onClick={play}>
              {running === 'playing' ? uiText('Playing…') : uiText('Play')}
            </button>
            <button
              className="secondary"
              disabled={!!running || !take || (!take.onDevice && !online)}
              onClick={() => void transcribe()}
            >
              {running === 'transcribing' ? uiText('Transcribing…') : uiText('Transcribe')}
            </button>
            <button
              className="secondary"
              disabled={!!running || busy}
              onClick={() => void playCompletionSound('soft').catch(toast)}
            >
              {uiText('Test Speaker')}
            </button>
          </div>
          <p className="voice-test-status" role="status">
            {testStatusText(shown, deviceTest, uiText)}
            {shown.is === 'microphoneOff' && (
              <button
                className="secondary"
                onClick={() => void window.hq.call('microphoneAccess', { open: true }).catch(toast)}
              >
                {uiText('Open System Settings')}
              </button>
            )}
          </p>
        </div>
      </Section>
      <Section title={uiText('Right Now')}>
        {rows.map((row) => (
          <Row key={row.name} right={<span className="voice-fact">{factText(row.value)}</span>}>
            {uiText(row.label)}
          </Row>
        ))}
      </Section>
      <Section title={uiText('Recent Audio Events')}>
        {events.length ? (
          <ol className="voice-events">
            {events.toReversed().map((event, i) => (
              <li key={events.length - i + ':' + event.at}>{eventLine(event)}</li>
            ))}
          </ol>
        ) : (
          <Row>{uiText('None yet.')}</Row>
        )}
      </Section>
      <p className="settings-note">
        {uiText('What was said is never kept here, and neither is your gateway’s address.')}
      </p>
      <button className="secondary" onClick={() => void copyReport().catch(toast)}>
        {uiText('Copy Report')}
      </button>
    </div>
  )
}
