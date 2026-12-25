import { memo, useSyncExternalStore } from 'react'
import { listTime } from '../shared/listTime'

// One timer for every row: the words only change when the day does.
const day = () => new Date().toDateString()
const waiting = new Set<() => void>()
let timer: ReturnType<typeof setInterval> | undefined
let today = day()
function watchDay(changed: () => void) {
  waiting.add(changed)
  timer ??= setInterval(() => {
    if (today === day()) return
    today = day()
    waiting.forEach((run) => run())
  }, 15_000)
  return () => {
    waiting.delete(changed)
    if (!waiting.size) {
      clearInterval(timer)
      timer = undefined
    }
  }
}

/** When the bot last spoke, at the end of its name's line. Nothing for a bot that never has. */
export const BotTime = memo(function BotTime({ at }: { at?: number }) {
  useSyncExternalStore(watchDay, day)
  const text = at ? listTime(at) : ''
  if (!text) return null
  return (
    <time className="bot-time" dateTime={new Date(at!).toISOString()}>
      {text}
    </time>
  )
})
