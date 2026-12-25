// How an audio file's player reads. The words and limits follow AudioPreviewText.swift.
import { peaks } from './voiceMemo'

/** "M4A audio", or "Audio" when the name has no usable extension. */
export function audioKind(name: string, say: (key: string) => string = (key) => key) {
  const ext = /[^/\\.]\.([\p{L}\p{N}]{1,5})$/u.exec(name)?.[1]
  return ext ? say('%@ audio').replace('%@', ext.toUpperCase()) : say('Audio')
}
export function audioSize(bytes: number) {
  if (bytes < 1000) return bytes === 1 ? '1 byte' : Math.max(0, bytes) + ' bytes'
  if (bytes < 1_000_000) return Math.round(bytes / 1000) + ' KB'
  const mb = bytes / 1_000_000
  return (mb < 100 ? mb.toFixed(1) : Math.round(mb)) + ' MB'
}
export function audioClock(seconds: number) {
  const whole = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0
  return Math.floor(whole / 60) + ':' + String(whole % 60).padStart(2, '0')
}
export const audioBars = 44
/** The sound's shape with its loudest part at 1. Silence still shows a tick, and nothing at all shows no shape. */
export function audioShape(samples: Float32Array): number[] {
  const levels = samples.length ? peaks(samples, audioBars) : []
  const top = Math.max(0, ...levels)
  return top ? levels.map((level) => Math.max(0.08, level / top)) : []
}
