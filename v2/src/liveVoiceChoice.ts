import { get } from './store'
import type { Bot } from './shared/types'
import { liveEngines, type VoiceEngine } from './shared/liveVoice'
import { hasSamples, liveVoices, spokenVoice, voiceName, type BotVoice } from './shared/liveVoices'
import { language, uiText } from './shared/localization'

const changed = 'hq.live-voice.changed'
export const sampleUrl = (engine: VoiceEngine, id: string) =>
  hasSamples(engine) && liveVoices[engine].some((voice) => voice.id === id)
    ? new URL(`../assets/voices/voice-${engine}-${id}.m4a`, import.meta.url).href
    : undefined

export const canChooseVoices = (bot: Bot) => !bot.members && !bot.gatewayReadOnly
const everyBot = () => get().bots.filter(canChooseVoices)
/** Settings shows this bot's voice as the one the others share. */
export const sharedBot = () => {
  const bots = everyBot()
  return bots.find((b) => b.id === 'default') ?? bots.find((b) => b.primary) ?? bots[0]
}
export const readVoice = (engine: VoiceEngine, profile: string) =>
  window.hq.call('liveVoiceChoice', { profile, engine })

async function each<T>(bots: Bot[], run: (bot: Bot) => Promise<T>) {
  const answers: T[] = []
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(4, bots.length) }, async () => {
      while (next < bots.length) {
        const index = next++
        answers[index] = await run(bots[index])
      }
    }),
  )
  return answers
}
/** Read fresh: another device may have changed one. A bot that cannot be read has no voice to
 * keep. Saving fails for it the same way, and it is named then. */
export const otherVoices = (engine: VoiceEngine, shared: string) =>
  each(
    everyBot().filter((b) => b.id !== shared),
    async ({ id, name }): Promise<BotVoice> => ({
      id,
      name,
      voice: await readVoice(engine, id).then(
        (saved) => saved.voice,
        () => undefined,
      ),
    }),
  )

export async function saveVoice(engine: VoiceEngine, profile: string, voice: string) {
  await window.hq.call('liveVoiceChoice', { profile, engine, voice })
  window.dispatchEvent(new Event(changed))
}
/** Returns the names of the bots it could not save for. */
export async function saveEveryVoice(engine: VoiceEngine, voice: string, keeping: string[]) {
  const bots = everyBot().filter((b) => !keeping.includes(b.id))
  const failed = await each(bots, (bot) =>
    window.hq.call('liveVoiceChoice', { profile: bot.id, engine, voice }).then(
      () => undefined,
      () => bot.name,
    ),
  )
  window.dispatchEvent(new Event(changed))
  return failed.filter((name) => name !== undefined)
}
export function onVoiceChange(reload: () => void) {
  window.addEventListener(changed, reload)
  return () => window.removeEventListener(changed, reload)
}

export const fill = (key: string, ...values: string[]) => {
  let index = 0
  return uiText(key).replace(/%@/g, () => values[index++] ?? '')
}
const listed = (items: string[]) => new Intl.ListFormat(language, { type: 'conjunction' }).format(items)
export const engineVoiceTitle = (engine: VoiceEngine) => fill('%@ Voice', liveEngines[engine])
export const notSaved = (names: string[]) => fill('Couldn’t save it for %@.', listed(names))
/** Who would lose a voice. Three names at most, then a count. */
export function ownVoicesMessage(engine: VoiceEngine, bots: BotVoice[]) {
  const named = bots.slice(0, 3).map((b) => `${b.name} (${voiceName(engine, spokenVoice(engine, b.voice))})`)
  const rest = bots.length - named.length
  const names = listed(rest > 0 ? [...named, fill('%@ more', String(rest))] : named)
  return fill(bots.length === 1 ? '%@ has a voice of its own.' : '%@ have voices of their own.', names)
}
