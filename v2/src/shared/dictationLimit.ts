export const defaultDictationSeconds = 120

/** The longest dictation of the gateway in seconds, up to ten minutes. 0 means no limit, and a missing or
 * unreadable value means 120. */
export function dictationLimit(voice: Record<string, unknown>) {
  const raw = voice.max_recording_seconds
  const seconds = typeof raw === 'string' && raw.trim() ? Number(raw) : raw
  if (typeof seconds !== 'number' || !Number.isFinite(seconds)) return defaultDictationSeconds
  return seconds <= 0 ? 0 : Math.min(600, Math.max(1, Math.trunc(seconds)))
}

/** The last seconds before the limit: ten, or half of a shorter limit. Nothing before them. */
export function secondsLeft(elapsed: number, limit: number) {
  if (!(limit > 0) || !Number.isFinite(elapsed)) return
  const left = limit - elapsed
  return left > 0 && left <= Math.min(10, limit / 2) ? Math.ceil(left) : undefined
}
