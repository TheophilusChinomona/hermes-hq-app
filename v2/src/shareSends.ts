import { approvalRequest } from './shared/hermesCommands'
import { sendOutcome, shareBusy } from './shared/shareSend'
import type { ShareChat, ShareStep } from './shared/macShare'
import type { Attachment, Receipt } from './shared/types'
import { keyFor } from './shared/identity'
import {
  discardFailed,
  dropShareDraft,
  get,
  loadMain,
  loadShareChat,
  openShareDraft,
  send,
  useHQ,
} from './store'
import { useSessionChanges } from './sessionChanges'
import { sessionListMarks } from './sessionMetadata'

/** Sends one share for the Mac's share sheet, behind whatever is open here. Drafts and the open chat stay as they are. */
async function deliver(ticket: string) {
  const report = (step: ShareStep) =>
    window.hq.call('macShare', { action: 'report', ticket, step }).catch(() => {})
  let draft = '',
    claimed = false
  try {
    const { items } = await window.hq.call('macShare', { action: 'direct', ticket })
    const target = items?.target
    if (!items || !target || approvalRequest(items.message.trim())) return await report('failed')
    const { profile, chat, fresh } = target
    const available = () => {
      const { bots, host, status } = get()
      return (
        status === 'online' &&
        !host?.readOnly &&
        bots.some((bot) => bot.id === profile && !bot.hidden && !bot.members && !bot.gatewayReadOnly)
      )
    }
    if (!available()) return await report('failed')
    if (fresh) draft = openShareDraft(profile, ticket)
    else if (chat) await loadShareChat(profile, chat.sid)
    else await loadMain(profile)
    const key = draft || keyFor(profile, chat?.sid)
    if (shareBusy(get().threads[key])) return await report('busy')
    const { files = [] } = await window.hq.call('macShare', {
      action: 'prepare',
      ticket,
      keys: items.files.map((file) => file.key),
      target,
    })
    if (files.length !== items.files.length || !available()) return await report('failed')
    if (shareBusy(get().threads[key])) return await report('busy')
    await window.hq.call('macShare', { action: 'claim', ticket, target })
    claimed = true
    const pass: { id: string; reviewedShare?: ShareChat; files: Attachment[]; receipt?: Receipt } = {
      id: crypto.randomUUID(),
      files,
      ...(chat && { reviewedShare: chat }),
    }
    await send(items.message, false, undefined, key, false, pass)
    const outcome = sendOutcome(
      pass.receipt,
      get().threads[key]?.rows.find((row) => row.id === pass.id)?.delivery,
    )
    // The sheet keeps the share for Try again. A second copy in the chat could send it twice.
    if (outcome === 'failed') discardFailed(pass.id, key)
    else if (outcome === 'uncertain') draft = ''
    await report(outcome)
  } catch {
    await report(claimed ? 'uncertain' : 'failed')
  } finally {
    if (draft) dropShareDraft(draft)
  }
}

/** The share sheet lists pinned chats first. Only this window knows which they are. */
function startSharePins() {
  let sent = '[]',
    timer: number | undefined
  const tell = () => {
    timer = undefined
    if (get().host?.platform !== 'darwin') return
    const pins = get()
      .bots.filter((bot) => !bot.members && !bot.hidden)
      .flatMap(({ id: profile }) =>
        Object.entries(sessionListMarks(profile)).flatMap(([sid, mark]) =>
          mark?.pinned && !mark.archived ? [{ profile, sid }] : [],
        ),
      )
      .slice(0, 2000)
    const next = JSON.stringify(pins)
    if (next === sent) return
    sent = next
    void window.hq.call('macShare', { action: 'pins', pins }).catch(() => {
      sent = ''
    })
  }
  const later = () => {
    timer ??= window.setTimeout(tell, 500)
  }
  const stops = [
    useHQ.subscribe((state, old) => {
      if (state.bots !== old.bots) later()
    }),
    useSessionChanges.subscribe(later),
  ]
  later()
  return () => {
    clearTimeout(timer)
    for (const stop of stops) stop()
  }
}

export function startShareSends() {
  const stop = startSharePins()
  const off = window.hq.listen((event) => {
    if (event.kind === 'macShareSend') void deliver(event.ticket)
  })
  return () => {
    stop()
    off()
  }
}
