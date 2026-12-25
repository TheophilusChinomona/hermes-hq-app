import { AudioLines, Mic, type LucideIcon } from 'lucide-react'
import { canUseMicrophone } from './shared/availability'
import { keyFor } from './shared/identity'
import { uiText } from './shared/localization'
import type { Bot } from './shared/types'
import { current, get, modal, selectBot, toast } from './store'
import { startTalk } from './startTalk'
import type { Action } from './components/ui'

export type BotVoice = 'talk' | 'memo'

/** Opens a Bot's own chat, then starts a voice chat or a memo there. Leaving the chat meanwhile starts nothing. */
export async function openBotVoice(profile: string, kind: BotVoice) {
  if (!canUseMicrophone(get().host, get().prefs))
    throw Error('Enable voice input on a writable gateway first.')
  if (get().recording) throw Error('Finish the active recording first.')
  await selectBot(profile)
  const state = get()
  if (state.key !== keyFor(profile) || state.workspace || state.modal || state.gatewayOpen || state.recording)
    return
  const chat = current()
  if (!chat || chat.error || chat.readonly) return
  if (kind === 'talk') startTalk()
  else modal('voiceMemo')
}

/** Talk and Memo for a Bot, wherever it is listed. Nothing when this gateway cannot take voice. */
export function botVoiceActions(bot: Bot): (Action & { icon: LucideIcon })[] {
  const { host, prefs, status, recording } = get()
  if (bot.members || bot.hidden || !canUseMicrophone(host, prefs)) return []
  const disabled = status !== 'online' || !!recording
  const start = (kind: BotVoice) => () => void openBotVoice(bot.id, kind).catch(toast)
  return [
    { label: uiText('Talk'), icon: AudioLines, disabled, action: start('talk') },
    { label: uiText('Memo'), icon: Mic, disabled, action: start('memo') },
  ]
}
