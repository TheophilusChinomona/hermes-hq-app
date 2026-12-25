import { record } from './identity'

/** What one video showed the last time it was opened here. */
export type VideoFacts = {
  poster?: string
  duration?: number
  width?: number
  height?: number
  bytes?: number
}
export type VideoRef = { profile: string; sid: string; path: string }

export const posterSide = 960
export const posterQuality = 0.82
const posterLimit = 1_500_000
const jpeg = 'data:image/jpeg;base64,'

/** "0:45", "2:08" or "1:05:12". */
export function videoTime(seconds: number) {
  const total = Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds) : 0
  const pad = (n: number) => String(n).padStart(2, '0')
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor(total / 60) % 60
  return hours ? hours + ':' + pad(minutes) + ':' + pad(total % 60) : minutes + ':' + pad(total % 60)
}

/** Decimal sizes, as Finder and the phone write them. */
export function videoSize(bytes: number) {
  if (bytes < 1000) return bytes + ' bytes'
  if (bytes < 999_500) return Math.round(bytes / 1000) + ' KB'
  const [amount, digits, unit] =
    bytes < 999_950_000 ? ([bytes / 1e6, 1, ' MB'] as const) : ([bytes / 1e9, 2, ' GB'] as const)
  return Number(amount.toFixed(digits)) + unit
}

const kind = (name: string) => {
  const word = /[^.\\/]\.([^.\\/]{1,8})$/.exec(name)?.[1]
  return word?.toUpperCase()
}

/** "MP4 · 0:45 · 4.2 MB", or just "MP4" before the video was ever opened here. */
export function videoDetail(name: string, facts?: VideoFacts) {
  return (
    [
      kind(name),
      facts?.duration ? videoTime(facts.duration) : undefined,
      facts?.bytes ? videoSize(facts.bytes) : undefined,
    ]
      .filter(Boolean)
      .join(' · ') || 'Video'
  )
}

/** The moment to draw: past a black first frame, and inside even a very short clip. */
export const posterMoment = (duration: number) =>
  Number.isFinite(duration) && duration > 0.2 ? Math.min(0.5, duration * 0.1) : 0

export function posterSize(width: number, height: number) {
  const scale = Math.min(1, posterSide / Math.max(width, height))
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

/** How much of an opened video has arrived, from 0 to 100. */
export function arrivedPercent({ buffered, duration }: Pick<HTMLVideoElement, 'buffered' | 'duration'>) {
  if (!Number.isFinite(duration) || duration <= 0) return 0
  let seconds = 0
  for (let i = 0; i < buffered.length; i++) seconds += buffered.end(i) - buffered.start(i)
  return Math.min(100, Math.max(0, Math.round((seconds / duration) * 100)))
}

/** Upright videos stand on a blurred copy of their own picture. */
export const uprightVideo = (facts?: VideoFacts) =>
  !!facts?.width && !!facts.height && facts.height > facts.width * 0.9

const positive = (value: unknown, most: number) =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= most ? value : undefined

/** Checks facts that came from a page before anything is stored. */
export function videoFacts(value: unknown): VideoFacts | undefined {
  const raw = record(value)
  const whole = (n: unknown, most: number) => (Number.isSafeInteger(n) ? positive(n, most) : undefined)
  const poster = raw.poster
  // The base64 of a JPEG always starts with these letters.
  const image =
    typeof poster === 'string' &&
    poster.length <= posterLimit &&
    poster.startsWith(jpeg + '/9j/') &&
    /^[A-Za-z0-9+/]+={0,2}$/.test(poster.slice(jpeg.length))
      ? poster
      : undefined
  const facts = {
    poster: image,
    duration: positive(raw.duration, 1e7),
    width: whole(raw.width, 100_000),
    height: whole(raw.height, 100_000),
    bytes: whole(raw.bytes, Number.MAX_SAFE_INTEGER),
  }
  return image || facts.duration ? facts : undefined
}

/** Why a gateway would not hand the video over, or nothing when trying again can help. */
export function videoRefusal(message: string) {
  if (/cannot access this service/i.test(message)) return 'Video · your gateway keeps this file private'
  if (/service is unavailable for the selected Bot|ENOENT|no such file/i.test(message))
    return 'Video · not on your gateway'
}
