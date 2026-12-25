import { uiText } from './localization'
import { fillWords } from './hermesUpdate'
import {
  cloudAsleep,
  cloudFailed,
  cloudOnline,
  cloudReady,
  cloudStopped,
  type CloudAction,
  type CloudAgent,
} from './cloud'

// Nous Portal lists its sizes and prices only on its signed-in New Agent page, so this is HQ's own copy, the
// same one the iPhone app keeps (Nous's prices on 2026-11-04). A size it doesn't know shows no price.
export type CloudSize = {
  memory: string
  cpus: number
  chats: number
  perDay: number
  stopped: number
  disk?: string
}
const sizes: Record<string, CloudSize> = {
  standard: { memory: '2 GB', cpus: 2, chats: 10, perDay: 0.6, stopped: 0.13 },
  pro: { memory: '4 GB', cpus: 4, chats: 20, perDay: 1.08, stopped: 0.13 },
  // The only size whose agent has Screen. Nous leaves the desktop out of agents under 8 GB.
  max: { memory: '8 GB', cpus: 4, chats: 20, perDay: 2.5, stopped: 0.5, disk: '100 GB disk' },
}
const minimumCredit = 2
/** Every size HQ knows, the least expensive first. */
export const knownSizes = Object.keys(sizes).sort((a, b) => sizes[a].perDay - sizes[b].perDay)
export const cloudSize = (key?: string): CloudSize | undefined => {
  const name = key?.toLowerCase()
  return name && Object.hasOwn(sizes, name) ? sizes[name] : undefined
}
export const hasScreen = (key: string) => key.toLowerCase() === 'max'
export const screenIncluded = (memory?: number) => (memory === undefined ? undefined : memory >= 8192)
export const sizeName = (key: string) => key.replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase())
/** "$0.60", "$16", "$2": cents only under $10, and only when there are any. */
export function dollars(amount: number) {
  if (!Number.isFinite(amount)) return '$0'
  if (Math.abs(amount) >= 10) return '$' + Math.round(amount)
  const cents = Math.round(amount * 100)
  return '$' + (cents % 100 ? (cents / 100).toFixed(2) : cents / 100)
}
const say = (key: string, ...values: string[]) => fillWords(uiText(key), ...values)
export const sizeSpecs = (size: CloudSize) =>
  [say('%1$@ · %2$@ CPUs', size.memory, String(size.cpus)), size.disk && uiText(size.disk)]
    .filter(Boolean)
    .join(' · ')
export const sizeChats = (size: CloudSize) => say('Up to %@ chats at once', String(size.chats))
const capital = (value: string) => value.replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase())
/** What the agent is doing, in one word. */
export function cloudStatusWord(agent: CloudAgent) {
  if (agent.sleeping && agent.address) return uiText('Asleep')
  if (cloudReady(agent)) return uiText('Running')
  if (cloudAsleep(agent.status)) return uiText('Stopped')
  if (cloudFailed(agent.status)) return uiText('Failed')
  if (!agent.address) return uiText('Setting up')
  return cloudOnline(agent.status) ? uiText('Running') : capital(agent.status)
}
/** "Running · Standard · $0.60 a day". A stopped agent shows what it costs while stopped. */
export function cloudLine(agent: CloudAgent) {
  const size = cloudSize(agent.size)
  const stopped = cloudStopped(agent)
  return [
    cloudStatusWord(agent),
    agent.size && uiText(capital(agent.size)),
    size && say('%@ a day', dollars(stopped ? size.stopped : size.perDay)),
  ]
    .filter(Boolean)
    .join(' · ')
}
export const stoppedCost = (size: CloudSize) => say('%@ a day while stopped', dollars(size.stopped))

function priceChange(from?: CloudSize, to?: CloudSize) {
  if (!from || !to) return
  const more = to.perDay - from.perDay
  if (Math.abs(more) < 0.005) return uiText('The same price.')
  return say(
    more > 0
      ? 'About %1$@ more a day: %2$@ instead of %3$@.'
      : 'Saves about %1$@ a day: %2$@ instead of %3$@.',
    dollars(Math.abs(more)),
    dollars(to.perDay),
    dollars(from.perDay),
  )
}
/** What a reviewed change costs, for the sizes HQ knows. */
export function reviewPrice(action: CloudAction, from?: string, to?: string) {
  const current = cloudSize(from)
  const next = cloudSize(to)
  if (action === 'create' && next)
    return [
      say('About %@ a day while it runs.', dollars(next.perDay)),
      say(
        'Around %1$@ a month if it never stops, %2$@ a day while stopped.',
        dollars(next.perDay * 30),
        dollars(next.stopped),
      ),
      say(
        'Nous bills your credit once a day for the time it actually ran. You need %@ of credit to start.',
        dollars(minimumCredit),
      ),
    ]
  if (action === 'resize') {
    const change = priceChange(current, next)
    return change ? [change, ...(next ? [stoppedCost(next) + '.'] : [])] : []
  }
  if (action === 'start' && current) return [say('About %@ a day while it runs.', dollars(current.perDay))]
  if (action === 'stop' && current)
    return [
      say('Stopped, it costs %1$@ a day instead of %2$@.', dollars(current.stopped), dollars(current.perDay)),
    ]
  return []
}
