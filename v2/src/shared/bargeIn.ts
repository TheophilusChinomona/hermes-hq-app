// Hears the person start talking while the Bot works or speaks, then finds the end of what
// they said. Keep the numbers and order of checks aligned with TalkVAD.swift and TalkEcho.swift.
export type BargeSettings = { on: boolean; multiplier?: number; silenceMs: number }

export function bargeSettings(voice: Record<string, unknown>): BargeSettings {
  const positive = (value: unknown) =>
    typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
  const seconds = positive(voice.silence_duration)
  return {
    on: voice.barge_in !== false,
    multiplier: positive(voice.barge_in_threshold_multiplier),
    // Three seconds is Hermes' own default, not a choice.
    silenceMs: seconds && seconds !== 3 ? Math.min(seconds, 60) * 1000 : 1250,
  }
}

const speechLevel = 0.075
/** The meter's scale: about −32 dBFS reads 0.075. */
export function talkLevel(samples: Int16Array) {
  let sum = 0
  for (const sample of samples) sum += (sample / 32768) ** 2
  return samples.length ? Math.min(1, (Math.sqrt(sum / samples.length) * 128) / 42) : 0
}

export class BargeMonitor {
  private floor: number[] = []
  private quietFloor = 0
  private calibratedSince?: number
  private floorLocked = false
  private recent: { above: boolean; at: number }[] = []
  private wasPlaying = false
  private playbackSeen = false
  private lastPlayingAt = 0
  private graceUntil = 0
  private trippedAt = 0
  private quietSince?: number
  private scale: number
  tripped = false
  constructor(
    multiplier?: number,
    private silenceMs = 1250,
  ) {
    this.scale = multiplier && multiplier > 0 && Number.isFinite(multiplier) ? multiplier / 3 : 1
  }
  /** The level that counts as the person speaking right now. */
  trigger(playing: boolean) {
    const trigger = Math.max(speechLevel, this.quietFloor * 3.5 * this.scale)
    return playing ? Math.min(Math.max(trigger, 0.14 * this.scale), 0.37) : trigger
  }
  private pushFloor(level: number) {
    this.floor.push(level)
    if (this.floor.length > 200) this.floor.shift()
    this.quietFloor = [...this.floor].sort((a, b) => a - b)[this.floor.length >> 1]
  }
  /** `now` is in milliseconds; `playing` is whether the Bot's voice is leaving the speaker. */
  feed(level: number, now: number, playing: boolean): 'speech' | 'ended' | undefined {
    if (this.tripped) {
      if (level >= speechLevel) this.quietSince = undefined
      else this.quietSince ??= now
      if (this.quietSince !== undefined && now - this.quietSince >= this.silenceMs) return 'ended'
      return now - this.trippedAt >= 30_000 ? 'ended' : undefined
    }
    if (!this.floorLocked) {
      if (!playing) {
        this.calibratedSince ??= now
        this.pushFloor(level)
      }
      if (playing || (this.calibratedSince !== undefined && now - this.calibratedSince >= 400))
        this.floorLocked = true
    }
    if (playing && !this.wasPlaying) {
      if (!this.playbackSeen || now - this.lastPlayingAt >= 1000) this.graceUntil = now + 500
      this.playbackSeen = true
    }
    this.wasPlaying = playing
    if (playing) this.lastPlayingAt = now
    const trigger = this.trigger(playing)
    if (this.floorLocked && !playing && level < trigger) this.pushFloor(level)
    const above = this.floorLocked && level >= trigger && now >= this.graceUntil
    this.recent.push({ above, at: now })
    while (now - this.recent[0].at > 300) this.recent.shift()
    const count = this.recent.filter((r) => r.above).length
    if (above && now - this.recent[0].at >= 240 && count >= this.recent.length * 0.8) {
      this.tripped = true
      this.trippedAt = now
      return 'speech'
    }
  }
}

const plain = (text: string) => [...text.replace(/\s+/g, ' ').trim().toLowerCase()]

/** Python's difflib ratio: twice the matches over the total. */
function ratio(a: string[], b: string[]) {
  if (!a.length && !b.length) return 1
  const places = new Map<string, number[]>()
  b.forEach((c, i) => places.set(c, [...(places.get(c) ?? []), i]))
  if (b.length >= 200) {
    const limit = Math.floor(b.length / 100) + 1
    for (const [c, found] of places) if (found.length > limit) places.delete(c)
  }
  let matches = 0
  const queue = [[0, a.length, 0, b.length]]
  for (let part = queue.pop(); part; part = queue.pop()) {
    const [alo, ahi, blo, bhi] = part
    let i = alo,
      j = blo,
      size = 0
    let lengths = new Map<number, number>()
    for (let x = alo; x < ahi; x++) {
      const next = new Map<number, number>()
      for (const y of places.get(a[x]) ?? []) {
        if (y < blo) continue
        if (y >= bhi) break
        const run = (lengths.get(y - 1) ?? 0) + 1
        next.set(y, run)
        if (run > size) [i, j, size] = [x - run + 1, y - run + 1, run]
      }
      lengths = next
    }
    while (i > alo && j > blo && a[i - 1] === b[j - 1]) [i, j, size] = [i - 1, j - 1, size + 1]
    while (i + size < ahi && j + size < bhi && a[i + size] === b[j + size]) size++
    if (!size) continue
    matches += size
    if (alo < i && blo < j) queue.push([alo, i, blo, j])
    if (i + size < ahi && j + size < bhi) queue.push([i + size, ahi, j + size, bhi])
  }
  return (2 * matches) / (a.length + b.length)
}

/** Whether these words are (part of) what the Bot was saying, picked up by the microphone. */
export function isEcho(transcript: string, spoken: string) {
  const a = plain(transcript),
    b = plain(spoken)
  if (!a.length || !b.length) return false
  if (ratio(a, b) >= 0.6) return true
  if (a.length < 10 || a.length >= b.length) return false
  // One character at a time is too slow for a very long reply.
  const step = b.length > 1500 ? Math.max(1, a.length >> 3) : 1
  const last = b.length - a.length
  for (let start = 0; start < last; start += step)
    if (ratio(a, b.slice(start, start + a.length)) >= 0.6) return true
  return ratio(a, b.slice(last)) >= 0.6
}
