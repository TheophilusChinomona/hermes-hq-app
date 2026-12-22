import type { Preferences } from './store'

// The Mac catalog is rendered locally with the Web Audio clock. Each voice
// carries its start, frequency, length, peak gain and attack in seconds/Hz.
type Note = [
  delay: number,
  frequency: number,
  duration: number,
  peak: number,
  attack: number,
  to?: number,
  wave?: OscillatorType | 'air',
]
const presets: [string, Note[]][] = [
  [
    'Two-Note Comfort',
    [
      [0, 329.63, 0.22, 0.05, 0.03],
      [0.08, 261.63, 0.52, 0.07, 0.08],
      [0.08, 130.81, 0.46, 0.02, 0.1],
    ],
  ],
  [
    'Glass Ping',
    [
      [0, 1046.5, 0.55, 0.032, 0.002],
      [0.01, 659.25, 0.42, 0.018, 0.004],
      [0, 3200, 0.1, 0.004, 0.003, 3200, 'air'],
    ],
  ],
  [
    'Soft Marimba',
    [
      [0, 659.25, 0.14, 0.03, 0.003, 783.99],
      [0.04, 523.25, 0.74, 0.028, 0.08],
      [0.06, 392, 0.73, 0.014, 0.12],
    ],
  ],
  [
    'Tri-Tone Message',
    [
      [0, 1046.5, 0.14, 0.045, 0.004],
      [0.1, 880, 0.16, 0.04, 0.004],
      [0.2, 783.99, 0.22, 0.035, 0.006],
    ],
  ],
  [
    'Airy Whoosh',
    [
      [0, 4200, 0.28, 0.022, 0.012, 900, 'air'],
      [0.12, 880, 0.35, 0.02, 0.02],
    ],
  ],
  [
    'Discovery Cluster',
    [
      ...[-14, -5, 0, 7, 12].map((cents, i): Note => [
        i * 0.03,
        220 * 2 ** (cents / 1200),
        1.55,
        0.012,
        0.38,
      ]),
      [0.1, 330.2, 1.43, 0.008, 0.45],
    ],
  ],
  [
    'Systems Online',
    [
      [0, 523.25, 0.16, 0.04, 0.006],
      [0.09, 783.99, 0.28, 0.042, 0.008],
      [0.09, 261.63, 0.24, 0.012, 0.01],
    ],
  ],
  [
    'Retro Terminal',
    [
      [0, 987.77, 0.12, 0.038, 0.002, undefined, 'square'],
      [0.14, 659.25, 0.1, 0.028, 0.002, undefined, 'square'],
    ],
  ],
  [
    'Modem Chirp',
    [
      [0, 320, 0.16, 0.024, 0.003, 2200, 'triangle'],
      [0.1, 480, 0.12, 0.014, 0.003, 1400],
    ],
  ],
  [
    'Wind Chimes',
    [783.99, 1046.5, 659.25, 880].map((hz, i) => [i * 0.13, hz, 0.72, 0.028 - i * 0.003, 0.003]),
  ],
  [
    'Singing Bowl',
    [
      [0, 220, 2.09, 0.022, 0.58],
      [0.08, 330.39, 1.94, 0.01, 0.62],
      [0.14, 439.24, 1.81, 0.006, 0.68],
    ],
  ],
  [
    'Harp Lift',
    [
      ...[523.25, 659.25, 783.99, 1046.5].map((hz, i): Note => [
        i * 0.075,
        hz,
        0.38,
        0.034 - i * 0.004,
        0.012,
      ]),
      [0.2, 261.63, 0.94, 0.01, 0.18],
    ],
  ],
  [
    'Sonar Ping',
    [
      [0, 110, 0.95, 0.036, 0.008],
      [0.42, 220, 0.55, 0.014, 0.01],
      [0, 600, 0.2, 0.005, 0.003, 600, 'air'],
    ],
  ],
  [
    'Music Box',
    [1318.51, 1046.5, 783.99, 659.25].map((hz, i) => [
      i * 0.09,
      hz,
      0.2,
      0.02 - i * 0.002,
      0.003,
      hz * 0.998,
    ]),
  ],
]
export const completionChoices: [string, string][] = [
  ['', 'Off'],
  ['soft', 'Soft tone'],
  ['bell', 'Bell'],
  ...presets.map(([name], i): [string, string] => [String(i + 1), name]),
]
const last = new Map<string, number>()
export function shouldPlayCue(chat: string, now: number) {
  if (now - (last.get(chat) ?? -Infinity) < 2000) return false
  last.set(chat, now)
  if (last.size > 64) for (const [key, time] of last) if (now - time >= 2000) last.delete(key)
  return true
}
export const defaultCueVolume = 65
export function cueVolume(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0, Math.min(100, Math.round(value))) : defaultCueVolume
}

// Measure the mixed waveform, including overlapping voices and noise. Leave
// headroom at maximum volume and keep the original envelope of every preset.
export function cueGain(samples: Float32Array, volume: number) {
  let peak = 0
  for (const sample of samples) peak = Math.max(peak, Math.abs(sample))
  return peak > 0 ? (0.7 * cueVolume(volume)) / (100 * peak) : 0
}
async function renderCue(notes: Note[], sampleRate: number) {
  const length = Math.max(...notes.map(([start, , duration]) => start + duration))
  const context = new OfflineAudioContext(1, Math.ceil(sampleRate * length), sampleRate)
  for (const [delay, hz, duration, peak, attack, to, wave] of notes) {
    const start = delay,
      end = start + duration
    const gain = context.createGain()
    gain.gain.setValueAtTime(0, start)
    gain.gain.linearRampToValueAtTime(peak, start + attack)
    gain.gain.exponentialRampToValueAtTime(0.0001, end)
    gain.connect(context.destination)
    let source: AudioScheduledSourceNode
    if (wave === 'air') {
      const noise = context.createBufferSource(),
        filter = context.createBiquadFilter()
      const buffer = context.createBuffer(
        1,
        Math.ceil(context.sampleRate * duration),
        context.sampleRate,
      )
      const samples = buffer.getChannelData(0)
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1
      noise.buffer = buffer
      filter.type = 'bandpass'
      filter.frequency.setValueAtTime(hz, start)
      if (to) filter.frequency.exponentialRampToValueAtTime(to, end)
      noise.connect(filter).connect(gain)
      source = noise
    } else {
      const tone = context.createOscillator()
      tone.type = wave || 'sine'
      tone.frequency.setValueAtTime(hz, start)
      if (to) tone.frequency.exponentialRampToValueAtTime(to, end)
      tone.connect(gain)
      source = tone
    }
    source.start(start)
    source.stop(end)
  }
  return context.startRendering()
}

export async function playCompletionSound(sound: string, volume = defaultCueVolume) {
  const notes: Note[] | undefined =
    sound === 'bell' || sound === 'soft'
      ? [[0, sound === 'bell' ? 880 : 523, 0.34, 0.065, 0.012]]
      : presets[Number(sound) - 1]?.[1]
  if (!notes || !cueVolume(volume)) return
  // Render before opening the output device. Web Audio resamples on playback.
  const buffer = await renderCue(notes, 48000)
  const context = new AudioContext()
  try {
    await context.resume()
    const gain = context.createGain()
    gain.gain.value = cueGain(buffer.getChannelData(0), volume)
    const source = context.createBufferSource()
    source.buffer = buffer
    source.connect(gain).connect(context.destination)
    await new Promise<void>((resolve) => {
      source.onended = () => resolve()
      source.start()
    })
  } finally {
    await context.close()
  }
}

const enabledKey = 'hqn.completionSoundOn'
const variantKey = 'hqn.completionSoundVariant'
type CuePrefs = Pick<Preferences, 'completionSound' | 'appearance'>
export function completionSound(p: CuePrefs) {
  if (p.completionSound === 'soft' || p.completionSound === 'bell') return p.completionSound
  const variant = p.appearance[variantKey]
  const enabled = p.appearance[enabledKey]
  if (enabled === false) return ''
  if (typeof variant === 'number' && Number.isInteger(variant) && variant >= 1 && variant <= presets.length)
    return String(variant)
  if (enabled === true) return '1'
  return p.completionSound || ''
}

export function changeCue(p: CuePrefs, choice: string): CuePrefs {
  // HQ Bot's two extra tones stay on this Mac. Keep the v1 preset even
  // while muted so another device can switch it back on without losing it.
  if (choice === 'soft' || choice === 'bell') return { appearance: p.appearance, completionSound: choice }
  const appearance: Preferences['appearance'] = { ...p.appearance, [enabledKey]: !!choice }
  if (choice && presets[Number(choice) - 1]) appearance[variantKey] = Number(choice)
  return { appearance, completionSound: undefined }
}
