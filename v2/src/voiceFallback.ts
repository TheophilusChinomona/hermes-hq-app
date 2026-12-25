import { computerText } from './computerText'
import { get, openAgent, stableGatewayScope, toast } from './store'
import { errorText } from './shared/identity'
import { uiText } from './shared/localization'
import { VoiceFallback } from './shared/voiceFallback'
import { noteVoice } from './voiceEvents'

const fallback = new VoiceFallback()
const keyOf = (profile: string) =>
  JSON.stringify([stableGatewayScope(get().host, get().gatewayTabs?.id), profile])

export const gatewayVoiceFailing = (profile: string) => fallback.failing(keyOf(profile))
export const retryGatewayVoice = () => fallback.forget()
/** The gateway's voice failed and this Mac's reads instead. Say so once, with the way to fix it. */
export function gatewayVoiceFailed(profile: string, error: unknown, broken: boolean) {
  const key = keyOf(profile)
  if (broken) fallback.remember(key)
  noteVoice('speech: gateway voice failed: ' + errorText(error).replaceAll('\n', ' '))
  const { bots, threads, key: shown, reply } = get()
  if (
    ![threads[shown]?.profile, reply && threads[reply.key]?.profile].includes(profile) ||
    !fallback.claimNotice(key)
  )
    return
  const name = bots.find((bot) => bot.id === profile)?.name.trim() || uiText('Your bot')
  toast(
    computerText('%@’s voice isn’t working, so the Mac’s voice is reading.').replace('%@', () => name),
    { label: uiText('Fix…'), run: () => openAgent('settings', 'tts.provider', profile) },
  )
}
