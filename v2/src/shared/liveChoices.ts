// What a person agreed to before their first live call with a Bot. Asked once for each Bot and
// voice provider, kept on this device, and never part of library sync.
import { record } from './identity'
import type { Preferences } from '../store'
import type { VoiceEngine } from './liveVoice'

export type LiveChoices = {
  /** Send spoken requests to the original chat without review. */
  auto: boolean
  /** Start the voice with the recent messages of the chat. */
  share: boolean
  /** Read the transcript before it goes to the chat. Otherwise it is saved there when the call ends. */
  review: boolean
  /** The Bot that gets the requests, when it is another one. */
  destination?: string
}
export type LiveChoiceMap = Record<string, Partial<Record<VoiceEngine, LiveChoices>>>
// The first form suggests what the iPhone does. Nothing starts until the person presses Start.
export const firstChoices: LiveChoices = { auto: true, share: true, review: false }

/** Absent until the person has started this engine with this Bot. */
export function liveChoices(
  p: Pick<Preferences, 'liveTalk'>,
  profile: string,
  engine: VoiceEngine,
): LiveChoices | undefined {
  const bots = record(p.liveTalk)
  if (!Object.hasOwn(bots, profile)) return
  const saved = record(record(bots[profile])[engine])
  if (typeof saved.auto !== 'boolean' || typeof saved.share !== 'boolean') return
  return {
    auto: saved.auto,
    share: saved.share,
    review: saved.review !== false,
    ...(typeof saved.destination === 'string' && saved.destination !== profile
      ? { destination: saved.destination }
      : {}),
  }
}
export function withLiveChoices(
  p: Pick<Preferences, 'liveTalk'>,
  profile: string,
  engine: VoiceEngine,
  choices?: LiveChoices,
): LiveChoiceMap {
  const { [engine]: _, ...engines } = p.liveTalk?.[profile] ?? {}
  return { ...p.liveTalk, [profile]: choices ? { ...engines, [engine]: choices } : engines }
}
/** A renamed Bot keeps its own answers and stays the destination of others. */
export function renameLiveChoices(all: LiveChoiceMap, before: string, after: string): LiveChoiceMap {
  return Object.fromEntries(
    Object.entries(all)
      .filter(([id]) => id !== after)
      .map(([id, engines]) => [
        id === before ? after : id,
        Object.fromEntries(
          Object.entries(engines).map(([engine, choices]) => [
            engine,
            choices.destination === before ? { ...choices, destination: after } : choices,
          ]),
        ),
      ]),
  )
}
export function dropLiveChoices(all: LiveChoiceMap, profile: string): LiveChoiceMap {
  return Object.fromEntries(Object.entries(all).filter(([id]) => id !== profile))
}
