import { talkHold, talkTiming } from './shared/talkEndpoint'
import { captureFrames } from './pcmCapture'
import { recordingMime, startRecorder, type RecordingMime } from './shared/recordingFormat'
import {gatewayVoiceEnabled} from './shared/voicePreferences'
import { watchAudioSession, watchInput, watchOutput } from './audioOutput'
import { listenForWords, type RecognitionTarget } from './liveWords'
import { wordsMode } from './shared/liveWords'
import { spokenParts } from './shared/spokenParts'
import { memoRate, maxMemoSeconds, wav, peaks } from './shared/voiceMemo'
import { get, useHQ } from './store'
import { fixDictation } from './shared/talk'
import { stripMarkdown } from './hq/bot-preview'
import { canUseMicrophone } from './shared/availability'

export function voiceProfile(profile: string) {
  const { voices, voice, speed } = get().prefs
  return voices[profile] ?? { voice, speed }
}
let generation = 0
let finish: undefined | (() => void)
let interrupt: ((reason?:Error)=>void)|undefined
export function stopSpeaking() {
  endSpeech()
}
function endSpeech(reason?:Error) {
  generation++
  interrupt?.(reason)
  interrupt=undefined
  finish?.()
  finish = undefined
  window.speechSynthesis?.cancel()
}
async function speakOnGateway(text: string, profile: string, ticket: number) {
  const content = stripMarkdown(text)
  const voice = voiceProfile(profile)
  const recover = !!get().prefs.recoverSpeech
  const parts = spokenParts(content, recover)
  for (const [index, part] of parts.entries()) {
    if (generation !== ticket) return
    try {
      const data = await window.hq.call('speechClip', { profile, text: part })
      if (generation !== ticket) return
      await new Promise<void>((resolve, reject) => {
        const speaker = new Audio(data)
        speaker.playbackRate = voice.speed
        const stop = (error?: Error) => {
          if (finish !== cancel) return
          finish = undefined
          speaker.onended = speaker.onerror = null
          speaker.pause()
          speaker.removeAttribute('src')
          if (error) reject(error)
          else resolve()
        }
        const cancel = () => stop()
        finish = cancel
        const failed = () =>
          stop(new Error('Could not play this gateway’s speech. Check Voice & microphone.'))
        speaker.onended = () => stop()
        speaker.onerror = failed
        void speaker.play().catch(failed)
      })
    } catch (e) {
      if (ticket !== generation) return
      if (!recover) throw e
      return speakLocally(parts.slice(index).join(''), profile, true)
    }
  }
}
export function readOnDevice(text:string,profile:string){
  if(interrupt||window.speechSynthesis?.speaking||Array.from(document.querySelectorAll<HTMLMediaElement>('audio,video')).some(m=>!m.paused))return
  const done=speak(text,profile,true)
  const ticket=generation
  return {done,cancel:()=>{if(ticket===generation&&interrupt)stopSpeaking()}}
}
export function speak(text: string, profile: string, localOnly = false) {
  stopPlayback()
  const ticket = generation
  const { key, threads, reply, prefs, host } = get()
  const sid = threads[key]?.sid
  const cancel = () => {
    if (ticket === generation) stopSpeaking()
  }
  const leave = useHQ.subscribe((next) => {
    if (
      next.key !== key ||
      next.threads[key]?.sid !== sid ||
      next.reply?.key !== reply?.key ||
      next.recording ||
      next.gatewayOpen ||
      next.noChat
    )
      cancel()
  })
  const gateway = !localOnly && gatewayVoiceEnabled(prefs) && !host?.readOnly && host?.engine !== 'openclaw'
  const session = watchAudioSession(cancel, gateway ? profile : undefined)
  const stopped = new Promise<void>((resolve, reject) => {
    interrupt = (reason) => (reason ? reject(reason) : resolve())
  })
  const release = watchOutput(() => {
    if (ticket === generation) endSpeech(Error('Audio output changed. Start playback again when ready.'))
  })
  const playback = gateway
    ? speakOnGateway(text, profile, ticket)
    : speakLocally(stripMarkdown(text), profile, localOnly)
  // Cancellation settles even during the request or when the system speech
  // engine never calls onend. A late clip cannot reclaim an old ticket.
  return Promise.race([stopped, playback]).finally(() => {
    release()
    leave()
    session()
    if (ticket === generation) interrupt = undefined
  })
}
export function stopPlayback() {
  stopSpeaking()
  document.querySelectorAll<HTMLAudioElement>('.memo-playback audio').forEach((a) => a.pause())
}
function speakLocally(text: string, profile: string, localOnly = false) {
  return new Promise<void>((resolve, reject) => {
    if (!('speechSynthesis' in window))
      return reject(new Error('Speech output is unavailable on this device.'))
    const { voice, speed } = voiceProfile(profile)
    const utterance = new SpeechSynthesisUtterance(text)
    utterance.rate = speed
    const voices = speechSynthesis.getVoices()
    const local = voices.filter((v) => v.localService)
    const choice = local.find((v) => v.voiceURI === voice) ?? local.find((v) => v.default) ?? local[0]
    if (choice) utterance.voice = choice
    else if (localOnly || voices.length)
      return reject(Error('No local speaking voice is available. Check Voice & microphone.'))
    utterance.onend = () => resolve()
    utterance.onerror = (e) =>
      e.error === 'interrupted' || e.error === 'canceled'
        ? resolve()
        : reject(new Error('Could not read this message aloud.'))
    speechSynthesis.speak(utterance)
  })
}
function target(
  profile: string,
  conversation: boolean,
  partial?: (text: string) => void,
): RecognitionTarget | undefined {
  const { prefs } = get()
  const source = wordsMode(prefs,get().host?.platform==='darwin')
  if (source !== 'gateway' && source !== 'mac') return
  return {
    profile,
    conversation,
    source,
    language: prefs.recognitionLanguage || 'system',
    partial: (text) => partial?.(fixDictation(text, prefs.wordFixes).slice(-120)),
  }
}
export type Recording = {
  review: () => boolean
  done: Promise<string>
  stop: (discard?: boolean) => void
  /** Seconds until the recording stops by itself. Absent when it has no limit. */
  left: () => number | undefined
}
export async function record(
  profile: string,
  continuous = false,
  meter?: (n: number) => void,
  partial?: (text: string) => void,
  active?: () => boolean,
  recover?: (take: Promise<MemoClip | undefined>) => void,
): Promise<Recording> {
  const { host, prefs, key, threads } = get()
  const relay = !!prefs.gatewayTranscription
  const live = target(profile, continuous, partial)
  let incomplete = false
  if (live) live.incomplete = () => { incomplete = true }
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
      state.key === key &&
      state.threads[key]?.sid === sid &&
      !state.gatewayOpen &&
      canUseMicrophone(state.host, state.prefs) &&
      (!relay || !!state.prefs.gatewayTranscription) &&
      (!active || active())
    )
  }
  stopPlayback()
  const clip = await captureAudio(
    continuous ? 'talk' : 'dictation',
    profile,
    current,
    meter,
    !continuous && partial && wordsMode(prefs, host.platform === 'darwin') === 'preview'
      ? async (data, mime) => {
          const text = await window.hq.call('transcribe', { profile, data, relay, mime })
          return fixDictation(text, prefs.wordFixes)
        }
      : undefined,
    partial,
    live,
  ).finally(unwatch)
  return {
    stop: clip.stop,
    left: clip.left,
    review: () => incomplete || !!clip.interrupted(),
    done: clip.done.then(async (data) => {
      if (!data || clip.cancelled() || !current()) return ''
      if (recover && clip.interrupted()) {
        recover(decodeTake(data).then(audio => ({ ...audio, interrupted: clip.interrupted(),
          liveText: clip.words(), onDevice: live?.source === 'mac', relay })).catch(() => undefined))
      }
      if (clip.words()) return fixDictation(clip.words(), prefs.wordFixes)
      if (live?.source === 'mac' && !(relay && prefs.gatewayFallback && get().prefs.gatewayFallback))
        throw Error('No words heard on this Mac. Check the speech model and language in Voice & microphone.')
      // The microphone is already closed. A delayed response still belongs
      // to the original connection and must never resume a cancelled turn.
      let release!: () => void
      const cancelled = new Promise<string>((resolve) => {
        release = watchAudioSession(() => resolve(''), profile, !continuous)
      })
      try {
        const mime = clip.mime()
        const text = await Promise.race([window.hq.call('transcribe', { profile, data, relay, mime }), cancelled])
        return clip.cancelled() || !current() ? '' : fixDictation(text, prefs.wordFixes)
      } finally {
        release()
      }
    }),
  }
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
  const { gatewayTranscription, gatewayFallback } = get().prefs
  const onDevice = wordsMode(get().prefs, get().host?.platform === 'darwin') === 'mac'
  const live = profile && automatic ? target(profile, false, partial) : undefined
  let incomplete = false
  if (live) live.incomplete = () => { incomplete = true }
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
        relay: !!gatewayTranscription,
        fallback: !!gatewayTranscription && !!gatewayFallback,
        interrupted: clip.interrupted() || (incomplete ? 'Transcript may be incomplete.' : undefined),
        onDevice:
          !!profile &&
          (wordsMode(get().prefs, get().host?.platform === 'darwin') === 'mac' || onDevice),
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
      void window.hq.call('talkTiming', { profile }).then(value => {
        timing = value
        hold = talkHold(transcript, timing)
      }).catch(() => {})
  }
  let limit = mode === 'memo' ? maxMemoSeconds : 120
  if (mode === 'dictation' && profile && get().host?.engine !== 'openclaw' && !profile.startsWith('room:'))
    void window.hq.call('talkTiming', { profile }).then(value => {
      if (Number.isFinite(value.dictation)) limit = value.dictation
    }).catch(() => {})
  if (document.hidden) throw Error('Return to this window to record.')
  const { prefs } = get()
  const device = prefs.microphone
  let interrupted: string | undefined
  let stopForInterruption: (() => void) | undefined
  const interrupt = (reason: string) => {
    interrupted ??= reason
    stopForInterruption?.()
  }
  // Hiding the window ends capture. Keep interrupted audio for review,
  // without leaving an invisible microphone running.
  const release = watchAudioSession(interrupt, profile)
  const stream = await navigator.mediaDevices
    .getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        ...(device ? { deviceId: { exact: device } } : {}),
      },
    })
    .catch((error: unknown) => {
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
    release()
    unwatch?.()
    for (const track of stream.getTracks()) {
      track.onended = track.onmute = null
      track.stop()
    }
    if (ctx && ctx.state !== 'closed') void ctx.close()
  }
  try {
    if (interrupted || !current()) throw Error(interrupted || 'Recording cancelled.')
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
    const inputLost = () => interrupt('Microphone interrupted. Check your input device and try again.')
    const tracks = stream.getAudioTracks()
    const unavailable = () => !tracks.length || tracks.some((t) => t.readyState === 'ended' || t.muted)
    for (const track of tracks) {
      track.onended = inputLost
      track.onmute = inputLost
    }
    unwatch = watchInput(device, inputLost)
    if (unavailable()) inputLost()
    if (!current()) throw Error('Recording cancelled.')
    if (live?.source === 'gateway' && (!get().prefs.gatewayTranscription || get().prefs.recognition !== 'gateway'))
      throw Error('Gateway recognition was turned off.')
    if (live && !interrupted) {
      const stopInput = unwatch
      const unsubscribe = useHQ.subscribe(({ prefs }) => {
        if (live.source === 'gateway' && (!prefs.gatewayTranscription || prefs.recognition !== 'gateway')) {
          listener?.cancel()
          interrupt('Gateway recognition was turned off.')
        }
      })
      unwatch = () => { unsubscribe(); stopInput() }
      listener = await listenForWords(ctx, source, live, () => (!continuous || !interrupted) && current())
    }
    if (interrupted || !current()) throw Error(interrupted || 'Recording cancelled.')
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
      pcm = await captureFrames(ctx, source, 0.2, bytes => {
        if (!discarded && size < maxMemoSeconds * memoRate * 2) {
          chunks.push(new Blob([bytes]))
          size += bytes.byteLength
        }
      }, () => failed())
      if (interrupted || !current()) {
        pcm.release()
        throw Error(interrupted || 'Recording cancelled.')
      }
    }
    const done = new Promise<ArrayBuffer | undefined>((resolve, reject) => {
      if (recorder) recorder.ondataavailable = (e) => {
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
        if (!discarded && unavailable()) inputLost()
        if (interrupted && continuous) {
          listener?.cancel()
          close()
          return reject(Error(interrupted))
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
            ? wav(Float32Array.from(new Int16Array(bytes).subarray(0, maxMemoSeconds * memoRate), n => n / 32768))
            : bytes
          if (interrupted && continuous) return reject(Error(interrupted))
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
      if (
        (continuous && ((spoke && now - last > hold) || (!spoke && now - start > 18000))) ||
        (limit > 0 && now - start > limit * 1000)
      )
        stop()
    }, 90)
    const left = () => (limit > 0 ? Math.max(0, limit - (performance.now() - start) / 1000) : undefined)
    return { done, stop, left, mime, cancelled: () => discarded, words: () => finalWords, interrupted: () => interrupted }
  } catch (e) {
    listener?.cancel()
    close()
    throw e
  }
}
