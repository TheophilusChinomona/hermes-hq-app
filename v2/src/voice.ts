import { uiText } from './shared/localization'
import { computerWords } from './computerText'
import { talkHold, talkTiming } from './shared/talkEndpoint'
import { captureFrames } from './pcmCapture'
import { watchForSpeech } from './bargeIn'
import type { BargeSettings } from './shared/bargeIn'
import { recordingMime, startRecorder, type RecordingMime } from './shared/recordingFormat'
import { gatewayVoiceEnabled } from './shared/voicePreferences'
import { activeRoute, watchAudioSession, watchInput, watchOutput } from './audioOutput'
import { conversationSpeaker, microphoneMoved, onConversationSpeaker, openMicrophone } from './audioDevices'
import { defaultDictationSeconds } from './shared/dictationLimit'
import { noteVoice } from './voiceEvents'
import { listenForWords, type RecognitionTarget } from './liveWords'
import { spokenParts } from './shared/spokenParts'
import { memoRate, maxMemoSeconds, wav, peaks } from './shared/voiceMemo'
import { get, useHQ } from './store'
import { fixDictation } from './shared/talk'
import { tidyWords } from './shared/wordTidy'
import { manyLanguages, voiceFor } from './shared/localVoices'
import { beginReading, endReading, readingStarted, type ReadingMark } from './readAloud'
import { gatewayVoiceFailed, gatewayVoiceFailing } from './voiceFallback'
import { stripMarkdown } from './hq/bot-preview'
import { canUseMicrophone, transcribesOnGateway, voiceWords } from './shared/availability'

export function voiceProfile(profile: string) {
  const { voices, voice, speed } = get().prefs
  return voices[profile] ?? { voice, speed }
}
let generation = 0
let finish: undefined | (() => void)
let interrupt: ((reason?: Error) => void) | undefined
// Whether a reply is audible, for telling a person's voice from the Bot's own.
let sounding = false
let reading: SpeechSynthesisUtterance | undefined
export const isSounding = () => sounding
export function stopSpeaking() {
  endSpeech()
}
function endSpeech(reason?: Error) {
  generation++
  interrupt?.(reason)
  interrupt = undefined
  finish?.()
  finish = undefined
  sounding = false
  endReading()
  window.speechSynthesis?.cancel()
}
/** Words the live recognizer heard, with the person's fixes and every Bot's name written right. */
export const heardWords = (text: string) =>
  tidyWords(
    text,
    get().prefs.wordFixes,
    get().bots.map((bot) => bot.name),
  )
/** The gateway sent something that is no sound this Mac can play. */
class UnplayableClip extends Error {}
/** Play one clip to its end, or until something else is read. */
function playClip(source: string, speed: number, conversation: boolean, message: string) {
  return new Promise<void>((resolve, reject) => {
    const speaker = new Audio(source)
    speaker.playbackRate = speed
    const output = conversation ? onConversationSpeaker(speaker) : undefined
    const stop = (error?: Error) => {
      if (finish !== cancel) return
      finish = undefined
      sounding = false
      output?.release()
      speaker.onended = speaker.onerror = null
      speaker.pause()
      speaker.removeAttribute('src')
      if (error) reject(error)
      else resolve()
    }
    const cancel = () => stop()
    finish = cancel
    const failed = () => stop(speaker.error?.code === 4 ? new UnplayableClip(message) : new Error(message))
    speaker.onended = () => stop()
    speaker.onerror = failed
    sounding = true
    const play = () => {
      if (finish === cancel)
        void speaker.play().then(() => {
          if (finish === cancel) readingStarted()
        }, failed)
    }
    if (output && get().prefs.speaker) void output.ready.then(play)
    else play()
  })
}
/** A gateway that says nothing this long counts as failed, so the Mac's voice gets its turn. */
const silenceLimit = 20_000
function soon<T>(work: Promise<T>) {
  let timer = 0
  return Promise.race([
    work,
    new Promise<never>((_, reject) => {
      timer = window.setTimeout(() => reject(Error('The voice didn’t answer in time.')), silenceLimit)
    }),
  ]).finally(() => window.clearTimeout(timer))
}
async function speakOnGateway(text: string, profile: string, ticket: number, conversation = false) {
  const content = stripMarkdown(text)
  const voice = voiceProfile(profile)
  const recover = get().prefs.recoverSpeech !== false
  // It failed a moment ago. Ask it again later instead of making every reply wait for it.
  if (recover && gatewayVoiceFailing(profile)) return speakOnMac(content, profile, true, conversation)
  const parts = spokenParts(content, recover)
  for (const [index, part] of parts.entries()) {
    if (generation !== ticket) return
    // Slow is not broken, and neither is a clip this Mac could not start: the next reply asks the gateway first again.
    let broken = false
    try {
      const clip = window.hq.call('speechClip', { profile, text: part }).catch((error) => {
        broken = true
        throw error
      })
      const data = await (recover ? soon(clip) : clip)
      if (generation !== ticket) return
      await playClip(
        data,
        voice.speed,
        conversation,
        'Could not play this gateway’s speech. Check Voice & microphone.',
      )
    } catch (e) {
      if (ticket !== generation) return
      if (!recover) throw e
      gatewayVoiceFailed(profile, e, broken || e instanceof UnplayableClip)
      return speakOnMac(parts.slice(index).join(''), profile, true, conversation)
    }
  }
}
const ended = new Set<() => void>()
/** Anything still being read, asked for or automatic. */
export const speechBusy = () => !!interrupt
export function onSpeechEnd(listener: () => void) {
  ended.add(listener)
  return () => {
    ended.delete(listener)
  }
}
/** Read Replies Aloud uses the voice Read aloud does. It never cuts off something already playing. */
export function readAutomatically(text: string, profile: string, mark?: ReadingMark) {
  if (
    interrupt ||
    window.speechSynthesis?.speaking ||
    Array.from(document.querySelectorAll<HTMLMediaElement>('audio,video')).some((m) => !m.paused)
  )
    return
  const done = speak(text, profile, false, undefined, mark)
  const ticket = generation
  return {
    done,
    cancel: () => {
      if (ticket === generation && interrupt) stopSpeaking()
    },
  }
}
/** A conversation belongs to one chat and goes on while another chat or window is in front. */
export function speak(
  text: string,
  profile: string,
  localOnly = false,
  conversation?: string,
  mark?: ReadingMark,
) {
  stopPlayback()
  beginReading(mark)
  const ticket = generation
  const { threads, reply, prefs, host, key: visible } = get()
  const key = conversation ?? visible
  const sid = threads[key]?.sid
  const cancel = () => {
    if (ticket === generation) stopSpeaking()
  }
  const leave = useHQ.subscribe((next) => {
    if (
      (!conversation && (next.key !== key || next.reply?.key !== reply?.key || next.noChat)) ||
      next.threads[key]?.sid !== sid ||
      next.recording ||
      next.gatewayOpen
    )
      cancel()
  })
  const gateway = !localOnly && gatewayVoiceEnabled(prefs) && !host?.readOnly && host?.engine !== 'openclaw'
  const session = watchAudioSession(cancel, gateway ? profile : undefined, !!conversation)
  const stopped = new Promise<void>((resolve, reject) => {
    interrupt = (reason) => (reason ? reject(reason) : resolve())
  })
  // A conversation moves to the new output by itself.
  const release = conversation
    ? () => {}
    : watchOutput(() => {
        if (ticket === generation) endSpeech(Error('Audio output changed. Start playback again when ready.'))
      })
  const playback = gateway
    ? speakOnGateway(text, profile, ticket, !!conversation)
    : speakOnMac(stripMarkdown(text), profile, localOnly, !!conversation)
  // Cancellation settles even during the request or when the system speech
  // engine never calls onend. A late clip cannot reclaim an old ticket.
  return Promise.race([stopped, playback]).finally(() => {
    release()
    leave()
    session()
    if (ticket === generation) {
      interrupt = undefined
      endReading()
    }
    for (const listener of ended) listener()
  })
}
export function stopPlayback() {
  stopSpeaking()
  document
    .querySelectorAll<HTMLAudioElement>('.memo-playback audio, .audio-player audio')
    .forEach((a) => a.pause())
}
/** The Mac's voices always use the Mac's output. On another speaker their words are played as a clip. */
async function speakOnMac(text: string, profile: string, localOnly: boolean, conversation: boolean) {
  const ticket = generation
  const voice = await replyVoice(text, profile)
  if (ticket !== generation) return
  if (conversation && get().prefs.speaker && (await conversationSpeaker())) {
    if (ticket !== generation) return
    const { speed } = voiceProfile(profile)
    const clip =
      voice && (await window.hq.call('macSpeech', { text, voice: voice.name, speed }).catch(() => undefined))
    if (ticket !== generation) return
    if (clip) {
      const url = URL.createObjectURL(new Blob([clip], { type: 'audio/wav' }))
      return playClip(url, 1, true, 'Could not read this message aloud.').finally(() =>
        URL.revokeObjectURL(url),
      )
    }
    noteVoice('speaker: this Mac voice plays on the Mac’s own output')
  }
  if (ticket !== generation) return
  return speakLocally(text, profile, localOnly, voice)
}
/** The voice for this reply: the chosen one, or one that speaks the language it is written in. */
async function replyVoice(text: string, profile: string) {
  const voices = window.speechSynthesis?.getVoices() ?? []
  const language = manyLanguages(voices)
    ? await window.hq.call('textLanguage', { text: text.slice(0, 1200) }).catch(() => undefined)
    : undefined
  return voiceFor(voices, voiceProfile(profile).voice, language || undefined, navigator.languages)
}
function speakLocally(text: string, profile: string, localOnly: boolean, choice?: SpeechSynthesisVoice) {
  return new Promise<void>((resolve, reject) => {
    if (!('speechSynthesis' in window))
      return reject(new Error('Speech output is unavailable on this device.'))
    const { speed } = voiceProfile(profile)
    const utterance = new SpeechSynthesisUtterance(text)
    utterance.rate = speed
    const voices = speechSynthesis.getVoices()
    if (choice) utterance.voice = choice
    else if (localOnly || voices.length)
      return reject(Error('No local speaking voice is available. Check Voice & microphone.'))
    reading = utterance
    // A cancelled voice can report its end after the next one started.
    const over = () => {
      if (reading === utterance) sounding = false
    }
    utterance.onstart = () => {
      if (reading === utterance) readingStarted()
    }
    utterance.onend = () => {
      over()
      resolve()
    }
    utterance.onerror = (e) => {
      over()
      if (e.error === 'interrupted' || e.error === 'canceled') resolve()
      else reject(new Error('Could not read this message aloud.'))
    }
    sounding = true
    speechSynthesis.speak(utterance)
  })
}
function target(
  profile: string,
  conversation: boolean,
  partial?: (text: string) => void,
): RecognitionTarget | undefined {
  const { prefs } = get()
  const source = voiceWords(get().host, prefs)
  if (source !== 'gateway' && source !== 'mac') return
  return {
    profile,
    conversation,
    source,
    language: prefs.recognitionLanguage || 'system',
    partial: (text) => partial?.(heardWords(text).slice(-120)),
  }
}
/** The microphone went away under a conversation. With another one there it listens again. */
export class MicrophoneChanged extends Error {
  constructor(readonly moved: boolean) {
    super(moved ? 'The microphone changed. Say that again.' : 'The headset or microphone disconnected.')
  }
}
export type DictationLimits = {
  /** How many seconds this gateway allows, once it is known. */
  length?: (seconds: number) => void
  /** The limit was reached. The recording ends right after this. */
  reached?: () => void
}
export type Recording = { review: () => boolean; done: Promise<string>; stop: (discard?: boolean) => void }
export async function record(
  profile: string,
  continuous = false,
  meter?: (n: number) => void,
  partial?: (text: string) => void,
  active?: () => boolean,
  recover?: (take: Promise<MemoClip | undefined>) => void,
  conversation?: string,
  limits?: DictationLimits,
): Promise<Recording> {
  const { host, prefs, threads, key: visible } = get()
  const key = conversation ?? visible
  const relay = transcribesOnGateway(host, prefs)
  const live = target(profile, continuous, partial)
  let incomplete = false
  if (live)
    live.incomplete = () => {
      incomplete = true
    }
  if (!host || !canUseMicrophone(host, prefs))
    throw Error('Enable gateway transcription in Voice & microphone first.')
  const sid = threads[key]?.sid
  // Composer can discard its recording before the permission promise settles.
  // Remember that transition even if another recording opens in the same chat.
  let abandoned = false
  const unwatch = useHQ.subscribe((state, before) => {
    if (before.recording && before.recording !== state.recording) abandoned = true
  })
  const current = () => {
    const state = get()
    return (
      !abandoned &&
      (!!conversation || state.key === key) &&
      state.threads[key]?.sid === sid &&
      !state.gatewayOpen &&
      canUseMicrophone(state.host, state.prefs) &&
      (!relay || !!state.prefs.gatewayTranscription) &&
      (!active || active())
    )
  }
  if (host.platform === 'win32' && live?.source === 'mac' && !(relay && prefs.gatewayFallback)) {
    // HQ downloads the model here, so say it before the person talks, not after.
    const model = await window.hq.call('languageModel', { language: live.language }).catch(() => undefined)
    if (model && model.state !== 'installed') {
      unwatch()
      throw Error(uiText('Download the speech model in Voice & microphone first.'))
    }
  }
  stopPlayback()
  const clip = await captureAudio(
    continuous ? 'talk' : 'dictation',
    profile,
    current,
    meter,
    !continuous && partial && voiceWords(host, prefs) === 'preview'
      ? async (data, mime) => {
          const text = await window.hq.call('transcribe', { profile, data, relay, mime })
          return fixDictation(text, prefs.wordFixes)
        }
      : undefined,
    partial,
    live,
    !!conversation,
    limits,
  ).finally(unwatch)
  return {
    stop: clip.stop,
    review: () => incomplete || !!clip.interrupted(),
    done: clip.done.then(async (data) => {
      if (!data || clip.cancelled() || !current()) return ''
      if (recover && clip.interrupted()) {
        recover(
          decodeTake(data)
            .then((audio) => ({
              ...audio,
              interrupted: clip.interrupted(),
              liveText: clip.words(),
              onDevice: live?.source === 'mac',
              relay,
            }))
            .catch(() => undefined),
        )
      }
      if (clip.words()) return heardWords(clip.words())
      if (live?.source === 'mac' && !(relay && prefs.gatewayFallback && get().prefs.gatewayFallback))
        throw Error(computerWords('No words heard on this Mac. Check the speech model and language in Voice & microphone.'))
      // The microphone is already closed. A delayed response still belongs
      // to the original connection and must never resume a cancelled turn.
      let release!: () => void
      const cancelled = new Promise<string>((resolve) => {
        release = watchAudioSession(() => resolve(''), profile, !continuous || !!conversation)
      })
      try {
        const mime = clip.mime()
        const text = await Promise.race([
          window.hq.call('transcribe', { profile, data, relay, mime }),
          cancelled,
        ])
        return clip.cancelled() || !current() ? '' : fixDictation(text, prefs.wordFixes)
      } finally {
        release()
      }
    }),
  }
}
/** Hear the person talk over the Bot in a Standard conversation. `heard` runs once, when they start.
 * The words are empty if the recording was cancelled or held no speech. */
export async function hearInterruption(
  profile: string,
  conversation: () => string,
  options: {
    settings: BargeSettings
    heard: () => void
    /** The person stopped talking. Their words follow. */
    ended: () => void
    meter: (level: number) => void
    partial: (text: string) => void
    active: () => boolean
  },
) {
  const { host, prefs, threads } = get()
  const relay = transcribesOnGateway(host, prefs)
  const sid = threads[conversation()]?.sid
  const active = () => {
    const now = get()
    return (
      options.active() &&
      !now.recording &&
      !now.gatewayOpen &&
      (!sid || now.threads[conversation()]?.sid === sid) &&
      canUseMicrophone(now.host, now.prefs) &&
      (!relay || !!now.prefs.gatewayTranscription)
    )
  }
  const live = target(profile, true, options.partial)
  const watch = await watchForSpeech({
    ...options,
    active,
    device: prefs.microphone,
    audible: isSounding,
    recognize: live && ((ctx, node) => listenForWords(ctx, node, live, active)),
  })
  return (
    watch && {
      ...watch,
      done: watch.done.then(async (take) => {
        if (!take || !active()) return ''
        options.ended()
        if (take.words) return heardWords(take.words)
        if (live?.source === 'mac' && !(relay && get().prefs.gatewayFallback)) return ''
        const text = await window.hq.call('transcribe', {
          profile,
          data: take.sound,
          relay,
          mime: 'audio/wav',
        })
        return active() ? fixDictation(text, prefs.wordFixes) : ''
      }),
    }
  )
}
export type MemoClip = {
  data: ArrayBuffer
  wave: number[]
  seconds: number
  liveText?: string
  onDevice?: boolean
  relay?: boolean
  fallback?: boolean
  interrupted?: string
}
async function decodeTake(bytes: ArrayBuffer) {
  const context = new OfflineAudioContext(1, 1, memoRate)
  const audio = await context.decodeAudioData(bytes.slice(0))
  const samples = audio.getChannelData(0).subarray(0, maxMemoSeconds * memoRate)
  return { data: wav(samples), seconds: samples.length / memoRate, wave: peaks(samples) }
}
export async function memoRecording(
  meter: (n: number) => void,
  profile: string | undefined,
  automatic: boolean,
  partial: (text: string) => void,
  current: () => boolean,
) {
  // A linked take has no speech profile in this window, even if live
  // recognition is enabled for the foreground account.
  const { gatewayFallback } = get().prefs
  const relay = transcribesOnGateway(get().host, get().prefs)
  const onDevice = voiceWords(get().host, get().prefs) === 'mac'
  const live = profile && automatic ? target(profile, false, partial) : undefined
  let incomplete = false
  if (live)
    live.incomplete = () => {
      incomplete = true
    }
  const clip = await captureAudio('memo', profile, current, meter, undefined, undefined, live)
  return {
    stop: clip.stop,
    done: clip.done.then(async (bytes) => {
      if (!bytes || clip.cancelled()) {
        if (clip.interrupted()) throw Error(clip.interrupted())
        return
      }
      const decoded = await decodeTake(bytes)
      if (clip.cancelled()) return
      return {
        liveText: clip.words(),
        relay,
        fallback: relay && !!gatewayFallback,
        interrupted: clip.interrupted() || (incomplete ? 'Transcript may be incomplete.' : undefined),
        onDevice: !!profile && (voiceWords(get().host, get().prefs) === 'mac' || onDevice),
        ...decoded,
      }
    }),
  }
}
// The gateway takes 25 MB. Leave room for the frames recorded while stopping.
const maxDictationBytes = 24 * 1024 * 1024
async function captureAudio(
  mode: 'dictation' | 'talk' | 'memo',
  profile: string | undefined,
  current: () => boolean,
  meter?: (v: number) => void,
  transcribe?: (data: ArrayBuffer, mime: RecordingMime) => Promise<string>,
  partial?: (text: string) => void,
  live?: RecognitionTarget,
  away = false,
  limits?: DictationLimits,
) {
  const continuous = mode === 'talk'
  let hold = 1250
  if (continuous && live && profile) {
    let timing = talkTiming({})
    let transcript = ''
    const display = live.partial
    live.partial = (text) => {
      transcript = text
      hold = talkHold(text, timing)
      display?.(text)
    }
    if (get().host?.engine !== 'openclaw' && !profile.startsWith('room:'))
      void window.hq
        .call('talkTiming', { profile })
        .then((value) => {
          timing = value
          hold = talkHold(transcript, timing)
        })
        .catch(() => {})
  }
  let limit = mode === 'memo' ? maxMemoSeconds : defaultDictationSeconds
  let over = false
  if (mode === 'dictation' && profile && get().host?.engine !== 'openclaw' && !profile.startsWith('room:'))
    void window.hq
      .call('talkTiming', { profile })
      .then(({ dictation }) => {
        if (over || !Number.isFinite(dictation)) return
        // 0 means this gateway has no limit.
        limit = dictation
        limits?.length?.(limit)
      })
      .catch(() => {})
  if (document.hidden && !away) throw Error('Return to this window to record.')
  const { prefs } = get()
  const device = prefs.microphone
  let interrupted: string | undefined
  const moved = 'moved',
    lost = 'lost'
  let stopForInterruption: (() => void) | undefined
  const interrupt = (reason: string) => {
    interrupted ??= reason
    stopForInterruption?.()
  }
  // Hiding the window ends a voice memo and keeps it for review. A voice conversation and dictation
  // go on: the person is speaking into them, and both are reported in the Dock while they record.
  const release = watchAudioSession(interrupt, profile, away || mode === 'dictation')
  const before = away ? activeRoute(navigator.mediaDevices, 'audioinput', device || undefined) : undefined
  const processing = { echoCancellation: true, noiseSuppression: true }
  const stream = await (
    away
      ? openMicrophone(processing, device)
      : navigator.mediaDevices.getUserMedia({
          audio: { ...processing, ...(device ? { deviceId: { exact: device } } : {}) },
        })
  ).catch((error: unknown) => {
    release()
    if (error instanceof DOMException && error.name === 'NotAllowedError')
      throw Error('Microphone access is off. Check microphone access in System Settings and try again.')
    throw error
  })
  let listener: Awaited<ReturnType<typeof listenForWords>> | undefined
  let unwatch: (() => void) | undefined
  let finalWords = ''
  let ctx: AudioContext | undefined
  const close = () => {
    over = true
    release()
    unwatch?.()
    for (const track of stream.getTracks()) {
      track.onended = track.onmute = null
      track.stop()
    }
    if (ctx && ctx.state !== 'closed') void ctx.close()
  }
  const failure = () =>
    interrupted === moved || interrupted === lost
      ? new MicrophoneChanged(interrupted === moved)
      : Error(interrupted || 'Recording cancelled.')
  try {
    // Recording does not start behind the person's back.
    if (document.hidden && mode === 'dictation') interrupt('Return to this window to record.')
    if (interrupted || !current()) throw failure()
    let recorder: MediaRecorder | undefined
    let pcm: Awaited<ReturnType<typeof captureFrames>> | undefined
    let recording = true
    const mime = () => recordingMime(chunks[0]?.type || recorder?.mimeType || 'audio/webm')
    const chunks: Blob[] = []
    let recorded = 0
    let discarded = false,
      tick = 0
    let spoke = false
    const start = performance.now()
    let last = start
    let previewAt = start + 5000,
      previewing = false
    async function preview() {
      if (!transcribe || previewing || discarded || !spoke || !recording || !recorder) return
      previewing = true
      try {
        const bytes = await new Blob(chunks, { type: recorder.mimeType }).arrayBuffer()
        if (discarded || !current() || !recording || !recorder) return
        const text = await transcribe(bytes, mime())
        if (!discarded && current() && recording && text) partial?.(text.slice(-100))
      } catch {
        /* Only the completed recording determines the draft. */
      } finally {
        previewAt = performance.now() + 5000
        previewing = false
      }
    }
    const stop = (discard = false) => {
      discarded = discarded || discard
      if (discarded) listener?.cancel()
      if (!recording) return
      recording = false
      if (recorder && recorder.state !== 'inactive') recorder.stop()
      if (pcm) void pcm.flush().then(finish)
      clearInterval(tick)
    }
    ctx = new AudioContext(live || mode === 'memo' ? { sampleRate: 16000 } : undefined)
    const analyser = ctx.createAnalyser()
    analyser.fftSize = 1024
    const source = ctx.createMediaStreamSource(stream)
    source.connect(analyser)
    let losing: Promise<void> | undefined
    const inputLost = () => {
      if (!before) return interrupt('Microphone interrupted. Check your input device and try again.')
      // A conversation moves to the next microphone. Without one it pauses.
      losing ??= microphoneMoved(before, device).then((yes) => {
        interrupted ??= yes ? moved : lost
      })
      stop(true)
      return losing
    }
    const tracks = stream.getAudioTracks()
    const unavailable = () => !tracks.length || tracks.some((t) => t.readyState === 'ended' || t.muted)
    for (const track of tracks) {
      track.onended = inputLost
      track.onmute = inputLost
    }
    // While a conversation's microphone still works, its current turn ends on it.
    unwatch = away ? undefined : watchInput(device, () => void inputLost())
    if (unavailable()) await inputLost()
    if (!current()) throw Error('Recording cancelled.')
    if (
      live?.source === 'gateway' &&
      (!get().prefs.gatewayTranscription || get().prefs.recognition !== 'gateway')
    )
      throw Error('Gateway recognition was turned off.')
    if (live && !interrupted) {
      const stopInput = unwatch
      const unsubscribe = useHQ.subscribe(({ prefs }) => {
        if (live.source === 'gateway' && (!prefs.gatewayTranscription || prefs.recognition !== 'gateway')) {
          listener?.cancel()
          interrupt('Gateway recognition was turned off.')
        }
      })
      unwatch = () => {
        unsubscribe()
        stopInput?.()
      }
      listener = await listenForWords(ctx, source, live, () => (!continuous || !interrupted) && current())
    }
    if (losing) await losing
    if (interrupted || !current()) throw failure()
    const data = new Float32Array(analyser.fftSize)
    stopForInterruption = () => {
      stop(continuous)
    }
    recorder = startRecorder(stream)
    let finish!: () => Promise<void>
    let failed!: () => void
    if (!recorder) {
      if (mode !== 'memo') throw Error('No supported audio recorder is available.')
      // The worklet delivers bounded mono PCM at memoRate. Keep the same WAV
      // attachment, waveform and review path when the encoder is unavailable.
      let size = 0
      pcm = await captureFrames(
        ctx,
        source,
        0.2,
        (bytes) => {
          if (!discarded && size < maxMemoSeconds * memoRate * 2) {
            chunks.push(new Blob([bytes]))
            size += bytes.byteLength
          }
        },
        () => failed(),
      )
      if (interrupted || !current()) {
        pcm.release()
        throw Error(interrupted || 'Recording cancelled.')
      }
    }
    const done = new Promise<ArrayBuffer | undefined>((resolve, reject) => {
      if (recorder)
        recorder.ondataavailable = (e) => {
          if (e.data.size) chunks.push(e.data)
          // Without a time limit the upload limit still ends a recording that can be transcribed.
          recorded += e.data.size
          if (mode === 'dictation' && recorded > maxDictationBytes) stop()
          if (transcribe && performance.now() >= previewAt) void preview()
        }
      finish = async () => {
        recording = false
        clearInterval(tick)
        unwatch?.()
        // Chromium can finish the recorder before delivering the track event.
        if (!discarded && unavailable()) void inputLost()
        if (losing) {
          for (const track of stream.getTracks()) track.stop()
          await losing
        }
        if (interrupted && continuous) {
          listener?.cancel()
          close()
          return reject(failure())
        }
        if (discarded || !chunks.length || (continuous && !spoke)) {
          listener?.cancel()
          close()
          return resolve(undefined)
        }
        for (const track of stream.getTracks()) track.stop()
        finalWords = (await listener?.finish().catch(() => '')) || ''
        try {
          const bytes = await new Blob(chunks).arrayBuffer()
          const data = pcm
            ? wav(
                Float32Array.from(
                  new Int16Array(bytes).subarray(0, maxMemoSeconds * memoRate),
                  (n) => n / 32768,
                ),
              )
            : bytes
          if (interrupted && continuous) return reject(failure())
          resolve(discarded ? undefined : data)
        } catch (e) {
          reject(e)
        } finally {
          close()
        }
      }
      failed = () => {
        discarded = true
        listener?.cancel()
        close()
        clearInterval(tick)
        reject(new Error('Recording failed. Check your microphone.'))
      }
    })
    if (recorder) {
      recorder.onstop = finish
      recorder.onerror = failed
    }
    tick = window.setInterval(() => {
      analyser.getFloatTimeDomainData(data)
      const volume = Math.sqrt(data.reduce((sum, value) => sum + value * value, 0) / data.length)
      const now = performance.now()
      meter?.(Math.min(1, volume * 8))
      if (volume > 0.021) {
        spoke = true
        last = now
      }
      const full = limit > 0 && now - start > limit * 1000
      if (full) limits?.reached?.()
      if ((continuous && ((spoke && now - last > hold) || (!spoke && now - start > 18000))) || full) stop()
    }, 90)
    return {
      done,
      stop,
      mime,
      cancelled: () => discarded,
      words: () => finalWords,
      interrupted: () => interrupted,
    }
  } catch (e) {
    listener?.cancel()
    close()
    throw e
  }
}
