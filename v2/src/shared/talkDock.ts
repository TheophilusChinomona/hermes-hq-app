import { scrubVoice } from './voiceReport'

/** 0:07, 2:14, 1:02:03. */
export function formatElapsed(seconds: number) {
  const whole = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0
  const two = (n: number) => String(n).padStart(2, '0')
  const hours = Math.floor(whole / 3600)
  return hours
    ? `${hours}:${two(Math.floor(whole / 60) % 60)}:${two(whole % 60)}`
    : `${Math.floor(whole / 60)}:${two(whole % 60)}`
}

/** A conversation that is waiting for the person. `paused` was not a failure. */
export type TalkStop = { kind: 'paused' | 'stopped'; reason: string; detail?: string }

/** A reason is shown when it reads as a sentence: one line, at most 160 characters, no address or key. Anything else
 * goes into the details, scrubbed. */
export function readableReason(text: string): { reason: string; detail?: string } {
  const line = text.trim()
  return line && line.length <= 160 && !/[\r\n]/.test(line) && scrubVoice(line, Infinity) === line
    ? { reason: line }
    : { reason: 'The conversation could not go on.', ...(line ? { detail: scrubVoice(line, 2000) } : {}) }
}

/** The microphone was refused. Resuming cannot help before System Settings does. */
export const micRefused = (reason: string) =>
  /microphone/i.test(reason) && /denied|not allowed|allow|turn on|access is off/i.test(reason)

export const sentence = (text: string) =>
  /[.!?…。！？]$/.test(text.trim()) ? text.trim() : text.trim() + '.'
