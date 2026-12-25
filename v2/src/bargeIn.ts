import { captureFrames } from './pcmCapture'
import { openMicrophone } from './audioDevices'
import { BargeMonitor, talkLevel, type BargeSettings } from './shared/bargeIn'
import { memoRate, wav } from './shared/voiceMemo'

const frameSeconds = 0.04
const preRollSeconds = 1

export type Interruption = { sound: ArrayBuffer; words: string }
export type SpeechWatch = {
  /** What the person said after `heard`, or nothing if it was cancelled. */
  done: Promise<Interruption | undefined>
  finish: () => void
  cancel: () => void
}
type Words = { finish: () => Promise<string>; cancel: () => void }

/** Listen while the Bot works or speaks. Audio before the person starts talking is kept for
 * one second only, and nothing leaves this window until they do. */
export async function watchForSpeech(options: {
  device: string
  settings: BargeSettings
  /** Whether the Bot's voice is leaving the speaker right now. */
  audible: () => boolean
  active: () => boolean
  heard: () => void
  meter: (level: number) => void
  /** Recognize words on the way, from a node that lags by the pre-roll. */
  recognize?: (ctx: AudioContext, node: AudioNode) => Promise<Words>
}): Promise<SpeechWatch | undefined> {
  const { device, settings, audible, active, heard, meter, recognize } = options
  const stream = await openMicrophone(
    {
      // “all” also removes what the Mac's own voices play, where the browser supports it.
      echoCancellation: 'all' as unknown as boolean,
      noiseSuppression: true,
    },
    device,
  )
  const stopTracks = () => {
    for (const track of stream.getTracks()) {
      track.onended = null
      track.stop()
    }
  }
  if (!active()) {
    stopTracks()
    return
  }
  const ctx = new AudioContext({ sampleRate: memoRate })
  const source = ctx.createMediaStreamSource(stream)
  const monitor = new BargeMonitor(settings.multiplier, settings.silenceMs)
  const keep = Math.round(preRollSeconds / frameSeconds)
  let frames: Int16Array[] = []
  let elapsed = 0
  let words: Promise<Words | undefined> | undefined
  let delay: DelayNode | undefined
  let over = false
  let grab: Awaited<ReturnType<typeof captureFrames>> | undefined
  let resolve!: (value: Interruption | undefined) => void
  const done = new Promise<Interruption | undefined>((settle) => (resolve = settle))
  function close() {
    over = true
    grab?.release()
    stopTracks()
    meter(0)
  }
  const release = () => {
    if (ctx.state !== 'closed') void ctx.close().catch(() => {})
  }
  function cancel() {
    if (over) return
    close()
    void words?.then((w) => w?.cancel())
    release()
    resolve(undefined)
  }
  async function finish() {
    if (over) return
    if (!monitor.tripped) return cancel()
    close()
    const samples = Float32Array.from(
      frames.flatMap((f) => [...f]),
      (n) => n / 32768,
    )
    let text = ''
    const listener = await words
    if (listener) {
      // The delayed copy still holds the last second of speech.
      await new Promise((next) => window.setTimeout(next, preRollSeconds * 1000))
      text = await listener.finish().catch(() => '')
    }
    release()
    resolve(samples.length ? { sound: wav(samples), words: text } : undefined)
  }
  for (const track of stream.getAudioTracks()) track.onended = () => cancel()
  try {
    if (recognize) {
      delay = ctx.createDelay(preRollSeconds + 1)
      delay.delayTime.value = preRollSeconds
      source.connect(delay)
    }
    grab = await captureFrames(
      ctx,
      source,
      frameSeconds,
      (bytes) => {
        if (over) return
        if (!active()) return cancel()
        const samples = new Int16Array(bytes)
        const level = talkLevel(samples)
        elapsed += frameSeconds * 1000
        frames.push(samples)
        if (!monitor.tripped && frames.length > keep) frames.shift()
        if (monitor.tripped) meter(level)
        const event = monitor.feed(level, elapsed, audible())
        if (event === 'ended') void finish()
        else if (event === 'speech') {
          if (recognize && delay) words = recognize(ctx, delay).catch(() => undefined)
          heard()
        }
      },
      cancel,
    )
    if (over) grab.release()
  } catch (error) {
    cancel()
    throw error
  }
  return { done, finish: () => void finish(), cancel }
}
