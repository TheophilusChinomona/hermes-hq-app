import type { Message, Outgoing, Thread } from './shared/types'
import { isOpenClaw } from './shared/availability'
import { gatewayScope } from './sessionReads'
import { discardFailed, get, loadChat, sendPayload, takeBack, toast } from './store'

// Gateways that only cancel by admission. Their messages keep today's actions.
const older = new Set<string>()
const scopeOf = (profile: string) =>
  JSON.stringify([gatewayScope(get().host, get().gatewayTabs?.id), profile])

/** Whether the message box can hold all of this message again. A page's question would lose its page. */
export const returnsWhole = (payload: Outgoing) =>
  !payload.steerGeneration && !payload.voice && !payload.page && !payload.cardSource && !payload.command

export function canWithdraw(chat: Thread | undefined, row: Message) {
  if (!chat?.sid || row.role !== 'user' || (row.delivery !== 'sending' && row.delivery !== 'unknown')) return false
  const payload = sendPayload(row.id)
  const { host, status } = get()
  return !!payload && returnsWhole(payload) &&
    status === 'online' && !host?.readOnly && !isOpenClaw(host) && !chat.profile.startsWith('room:') &&
    !chat.readonly && !chat.cachedAt && !chat.archived && !older.has(scopeOf(chat.profile))
}

export async function withdraw(id: string, key: string) {
  const chat = get().threads[key]
  const row = chat?.rows.find(m => m.id === id)
  const payload = sendPayload(id)
  if (!chat?.sid || !row || !payload || !canWithdraw(chat, row)) return
  const { profile, sid } = chat
  const scope = scopeOf(profile)
  try {
    const result = await window.hq.call('withdrawSend', { profile, sid, id })
    if (scope !== scopeOf(profile) || get().threads[key]?.sid !== sid) return
    if (result === 'withdrawn') return takeBack(id, key, payload)
    if (result === 'unsupported') {
      older.add(scope)
      return toast('This gateway can’t take a message back. Update Hermes to use Don’t send.')
    }
    // Hermes already has it, so putting the text back could send it twice.
    toast(result === 'stopped' ? 'The Bot already had this message. Its reply was stopped.'
      : result === 'received' ? 'The Bot already received this message.'
        : 'Couldn’t confirm that this message was withdrawn. Check the chat.')
    if (result !== 'unconfirmed' && get().threads[key]?.rows.some(m => m.id === id && m.delivery === 'unknown'))
      discardFailed(id, key)
    if (!get().threads[key]?.submitting) await loadChat(key, true)
  } catch (error) {
    toast(error)
  }
}
