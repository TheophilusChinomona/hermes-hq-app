import { get, loadChat, loadMain, loadShareChat, send, stableGatewayScope, toast, useHQ } from './store'
import { uiText } from './shared/localization'
import { keyFor } from './shared/identity'
import { isOpenClaw } from './shared/availability'
import { voiceSaveState } from './shared/voiceSave'
import type { VoiceRecord } from './shared/voiceRecord'

export type VoiceChatRef = { key: string; profile: string; sid?: string; scope: string }
type Waiting = VoiceChatRef & { text: string; loaded?: boolean }
const waiting: Waiting[] = []
let stop: (() => void) | undefined

export const voiceScope = () => stableGatewayScope(get().host, get().gatewayTabs?.id)

function find({ key, profile, sid }: VoiceChatRef) {
  const { threads } = get()
  const own = threads[key]
  if (own?.profile === profile && (!sid || own.sid === sid)) return key
  // A new chat gets its own key once Hermes names it.
  return (
    (sid && Object.keys(threads).find((k) => threads[k].profile === profile && threads[k].sid === sid)) || key
  )
}
// Another account was in front, so this chat is not in memory. It is read without opening it.
function read({ key, profile, sid }: VoiceChatRef) {
  const load = key === keyFor(profile) ? loadMain(profile) : sid ? loadShareChat(profile, sid) : undefined
  // Opening the chat by hand still delivers the words.
  void load?.catch(() => {})
}
// The first message names a new chat and then drops the key it was started under.
function changed() {
  const { threads } = get()
  for (const row of waiting) if (!row.sid && row.scope === voiceScope()) row.sid = threads[row.key]?.sid
  queueMicrotask(next)
}
function state(row: VoiceChatRef) {
  const s = get()
  return voiceSaveState(s.threads[find(row)], {
    online: s.status === 'online',
    claw: isOpenClaw(s.host),
    readOnly: !!s.host?.readOnly,
    sid: row.sid,
  })
}
function next() {
  for (const row of [...waiting]) {
    if (row.scope !== voiceScope()) {
      row.loaded = false
      continue
    }
    const key = find(row)
    const now = state(row)
    if (now === 'wait') {
      const t = get().threads[key]
      if (get().status !== 'online') row.loaded = false
      else if (!t && !row.loaded && get().bots.some((b) => b.id === row.profile)) {
        row.loaded = true
        read(row)
      } else if (t && (t.cachedAt || t.error) && !t.loading && !row.loaded) {
        row.loaded = true
        void loadChat(key, true)
      }
      continue
    }
    // Removed before sending, so one conversation is never saved twice.
    waiting.splice(waiting.indexOf(row), 1)
    if (now === 'gone')
      toast(uiText('The voice conversation could not be saved. Its chat is no longer available.'))
    else void send(row.text, false, undefined, key, false, { id: crypto.randomUUID() }).catch(toast)
  }
  if (!waiting.length) {
    stop?.()
    stop = undefined
  }
}

/** Keep a finished conversation with its chat, for the person and the Bot. False when that chat went away. */
export function saveVoiceRecord(chat: VoiceChatRef, record: VoiceRecord) {
  if (chat.scope === voiceScope()) {
    // A chat that was deleted during the call has no place for the words.
    if (state(chat) === 'gone' || (get().status === 'online' && !get().threads[find(chat)])) return false
  }
  const row = { ...chat, text: record.text }
  waiting.push(row)
  window.setTimeout(() => {
    if (waiting.includes(row))
      toast(uiText('The voice conversation is saved to its chat as soon as the chat is ready.'))
  }, 5000)
  stop ??= useHQ.subscribe(changed)
  queueMicrotask(next)
  return true
}
