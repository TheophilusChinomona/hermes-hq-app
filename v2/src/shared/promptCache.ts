import { uiText } from './localization'

/** Until when the next message can reuse the prompt, in epoch seconds. 0 says it is already cold.
 * The first report that says anything wins, so pass the newest one first. */
export const warmUntil = (...reports: unknown[]) =>
  reports.find((at): at is number => typeof at === 'number' && Number.isFinite(at) && at >= 0)
/** Whole minutes, then "<1m" for the last one. */
export function cacheTimeLeft(until: number, now: number) {
  const left = Math.floor(until - now / 1000)
  if (left < 60) return '<1m'
  const minutes = Math.floor(left / 60) % 60,
    hours = Math.floor(left / 3600)
  return hours ? hours + 'h' + (minutes ? ' ' + minutes + 'm' : '') : minutes + 'm'
}
/** The Prompt cache row, in the iPhone app's words. */
export function promptCache(until: number | undefined, now: number, clock: (ms: number) => string) {
  if (until === undefined) return
  if (now / 1000 >= until) return uiText('Cold') + ' · ' + uiText('Next message re-processes the prompt')
  return (
    uiText('Live · %@').replace('%@', cacheTimeLeft(until, now)) +
    ' · ' +
    uiText('Warm until %@').replace('%@', () => clock(until * 1000))
  )
}
