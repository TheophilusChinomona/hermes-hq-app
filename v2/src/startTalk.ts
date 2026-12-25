import { canUseMicrophone, isOpenClaw } from './shared/availability'
import { liveChoices } from './shared/liveChoices'
import { talkEngine } from './shared/voicePreferences'
import { get, modal, set } from './store'
import { learn, learned } from './voiceLessons'

/** Every way into a voice conversation. It opens in the chat, above the message field. The dialog is for what the
 * person has to read or decide first. */
export function startTalk(introduced = false) {
  const { key, threads, bots, host, prefs, liveTalkKey } = get()
  const thread = threads[key]
  const bot = bots.find((b) => b.id === thread?.profile)
  // A running call, or a chat that cannot talk: the dialog shows the one and explains the other.
  if (
    liveTalkKey ||
    !thread ||
    thread.readonly ||
    !bot ||
    bot.members ||
    bot.hidden ||
    !canUseMicrophone(host, prefs)
  )
    return modal('voice')
  // Whoever talks has found the button.
  learn('talk')
  if (!introduced && !learned('intro')) return modal('talkIntro')
  const engine = isOpenClaw(host) ? 'standard' : talkEngine(prefs, bot.id)
  // The first live call asks its questions once.
  if (engine !== 'standard' && !liveChoices(prefs, bot.id, engine)) return modal('voice')
  modal()
  set({ liveTalkKey: key, voiceEnded: undefined })
}
