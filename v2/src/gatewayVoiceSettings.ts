import { get, pref, useHQ } from './store'
import { isOpenClaw } from './shared/availability'
import { noteVoice } from './voiceEvents'

const fresh = 60_000,
  again = 10_000
/** When each Bot's settings may be read again. */
const due = new Map<string, number>()
let last = ''
/** Read Replies Aloud follows the gateway's voice.auto_tts until the person switches it. Ask once a minute at most
 * for the Bot on screen, as HQ for iPhone does. A read that failed is tried again soon. */
function look() {
  const { host, status, active, bots, noChat } = get()
  const bot = bots.find((row) => row.id === active)
  if (
    !host ||
    status !== 'online' ||
    noChat ||
    isOpenClaw(host) ||
    !bot ||
    bot.members ||
    active.startsWith('room:')
  ) {
    last = ''
    return
  }
  const key = JSON.stringify([host.gatewayId, active])
  if (key === last || Date.now() < (due.get(key) ?? 0)) return
  last = key
  due.set(key, Date.now() + fresh)
  void window.hq
    .call('talkTiming', { profile: active })
    .then(({ readsReplies }) => {
      // Another gateway's answer never decides for this one.
      if (
        typeof readsReplies !== 'boolean' ||
        get().host?.gatewayId !== host.gatewayId ||
        get().prefs.gatewayReadsReplies === readsReplies
      )
        return
      pref({ gatewayReadsReplies: readsReplies })
      noteVoice('Read Replies Aloud follows the gateway: ' + (readsReplies ? 'on' : 'off'))
    })
    .catch(() => {
      due.set(key, Date.now() + again)
      if (last === key) last = ''
      window.setTimeout(look, again + 50)
    })
}
/** The gateway's settings were saved here. */
export function rereadGatewayVoice() {
  due.clear()
  last = ''
  look()
}
export function followGatewayVoice() {
  look()
  return useHQ.subscribe((state, before) => {
    if (
      state.host !== before.host ||
      state.status !== before.status ||
      state.active !== before.active ||
      state.bots !== before.bots ||
      state.noChat !== before.noChat
    )
      look()
  })
}
