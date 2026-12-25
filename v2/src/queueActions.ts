import { composerMessage } from './shared/backgroundText'
import { isOpenClaw } from './shared/availability'
import { decisionMark, requestText } from './shared/conversationText'
import { canCancelQueuedMessage, withoutQueuedMessage } from './shared/messages'
import { uiText } from './shared/localization'
import { editedOver, orderQueued } from './shared/queueOrder'
import { voiceRecordTitle } from './shared/voiceRecord'
import type { Outgoing, Thread } from './shared/types'
import { get, loadChat, queuedSends, resend, setDraft, update } from './store'

type Row = Thread['queued'][number]

export async function cancelQueuedMessage(key: string, admissionId: string) {
  const s = get()
  const t = s.threads[key]
  if (!t?.sid || !canCancelQueuedMessage(t, admissionId, s.host?.readOnly)) return false
  const receipt = await window.hq.rpc(t.profile, 'prompt.cancel', {
    session_id: t.sid,
    admission_id: admissionId,
  })
  if (
    receipt?.admission_id !== admissionId ||
    receipt.ref?.session_id !== t.sid ||
    receipt.status !== 'terminal' ||
    !['cancelled', 'canceled'].includes(receipt.outcome ?? '')
  )
    throw new Error('Couldn’t confirm cancellation. Check the queue.')
  update(key, (old) =>
    old.sid === t.sid && old.profile === t.profile ? withoutQueuedMessage(old, admissionId) : old,
  )
  return true
}

const plain = (row: Row) => !!row.controls?.includes('replace')
/** The message as this window sent it, which is the only copy of its attached files. */
const sent = (row: Row): Outgoing | undefined => {
  const payload = queuedSends.get(row.admission_id)
  return payload && !payload.files.some((file) => file.missing) ? payload : undefined
}
const own = (row: Row) =>
  composerMessage(row) &&
  row.status === 'queued' &&
  !row.steering &&
  !decisionMark(row.text) &&
  !voiceRecordTitle(row.text)
const sendable = (t: Thread) =>
  !!t.sid &&
  !t.submitting &&
  !t.loading &&
  !t.readonly &&
  !t.archived &&
  !t.cachedAt &&
  !t.error &&
  get().status === 'online' &&
  !get().host?.readOnly
/** A message with files is taken out and sent again, which would also release a queue that Stop is holding. */
const movable = (t: Thread, row: Row) =>
  own(row) && (plain(row) || (!t.held && !isOpenClaw(get().host) && !!sent(row)))

export const canEditQueued = (t: Thread, row: Row) => movable(t, row) && !sent(row)?.command
export const queuedWords = (row: Row) => (sent(row)?.files.length ? sent(row)!.text : requestText(row.text))
/** The gateway puts an edit at the end. It keeps its place when everything behind it can be moved after it. */
export const keepsPlace = (t: Thread, admission: string) => {
  const at = t.queued.findIndex((row) => row.admission_id === admission)
  return at >= 0 && t.queued.slice(at + 1).every((row) => movable(t, row))
}
export const canStopAndSend = (t: Thread, row: Row) =>
  !!t.running &&
  !t.held &&
  !t.interruptedReply &&
  !row.steering &&
  !isOpenClaw(get().host) &&
  sendable(t) &&
  canCancelQueuedMessage(t, row.admission_id) &&
  (t.queued[0]?.admission_id === row.admission_id || (own(row) && (plain(row) || !!sent(row))))

async function sendAgain(key: string, payload: Outgoing) {
  await resend(key, payload)
  // Something else took the chat between the two steps. The words stay on screen with Retry.
  update(key, (t) =>
    t.rows.some((row) => row.id === payload.id || (row.run && queuedSends.get(row.run)?.id === payload.id))
      ? t
      : {
          ...t,
          rows: [
            ...t.rows,
            {
              id: payload.id,
              role: 'user',
              text: requestText(payload.text),
              files: payload.files,
              time: Date.now(),
              delivery: 'failed',
              result: uiText('This message was taken out of the queue but not sent.'),
            },
          ],
        },
  )
}
const again = (t: Thread, row: Row): Outgoing => ({
  ...(sent(row) ?? { profile: t.profile, text: row.text, files: [] }),
  profile: t.profile,
  sid: t.sid,
  id: crypto.randomUUID(),
  fresh: false,
  outbox: undefined,
  correctionOnly: undefined,
  steerGeneration: undefined,
})

/** Stops the reply, then sends this message ahead of the rest of the queue. */
export async function stopAndSend(key: string, admission: string) {
  const t = get().threads[key]
  const row = t?.queued.find((row) => row.admission_id === admission)
  if (!t?.sid || !row || !canStopAndSend(t, row)) throw Error('This message is no longer waiting.')
  if (t.queued[0] === row) {
    // Without a hold, the queue goes on as soon as the reply stops, and this message is next.
    await window.hq.rpc(t.profile, 'session.interrupt', {
      session_id: t.sid,
      execution_generation: t.generation,
    })
    if (get().threads[key]?.running) update(key, { activity: 'Stopping…' })
    window.setTimeout(() => {
      if (get().threads[key]?.running) void loadChat(key, true)
    }, 1500)
    return
  }
  const payload: Outgoing = { ...again(t, row), queued: false, stopReply: true }
  if (await cancelQueuedMessage(key, admission)) await sendAgain(key, payload)
}

async function replace(key: string, row: Row, text: string, request: string) {
  const t = get().threads[key]!
  const receipt = await window.hq.rpc(t.profile, 'prompt.replace_queued', {
    session_id: t.sid!,
    admission_id: row.admission_id,
    submission_id: request,
    text,
  })
  if (receipt.status === 'unknown') throw new Error('The edit is unconfirmed. Try saving it again.')
  const payload = queuedSends.get(row.admission_id)
  queuedSends.delete(row.admission_id)
  if (payload && receipt.status === 'queued') queuedSends.set(receipt.admission_id, { ...payload, text })
  update(key, (old) => {
    const queued = old.queued.filter((item) => item.admission_id !== row.admission_id)
    if (receipt.status === 'queued' && !queued.some((q) => q.admission_id === receipt.admission_id))
      queued.push({ ...row, ...receipt, text, input_id: request })
    return {
      ...old,
      queued,
      rows: old.rows.map((m) =>
        m.run === row.admission_id
          ? {
              ...m,
              text: requestText(text),
              run: receipt.admission_id,
              delivery: receipt.status === 'queued' ? 'queued' : undefined,
            }
          : m,
      ),
    }
  })
  return receipt.status
}

/** Changes a queued message's words. Its files stay, and it keeps its place where `keepsPlace` says so. */
export async function editQueued(key: string, admission: string, text: string, request: string) {
  const t = get().threads[key]
  const at = t?.queued.findIndex((row) => row.admission_id === admission) ?? -1
  const row = t?.queued[at]
  if (!t?.sid || !row || !text.trim() || !canEditQueued(t, row))
    throw Error('This message is no longer waiting.')
  const behind = keepsPlace(t, admission) ? t.queued.slice(at + 1) : []
  const waits = () =>
    get().threads[key]?.queued.find((item) => item.admission_id === admission && item.status === 'queued')
  if (plain(row)) {
    const status = await replace(key, row, text, request)
    if (status !== 'queued') return void loadChat(key, true)
  } else {
    if (!sendable(t)) throw Error('Reconnect before saving this message.')
    const payload: Outgoing = { ...again(t, row), text, queued: true }
    if (!waits() || !(await cancelQueuedMessage(key, admission)))
      throw Error('This message is no longer waiting.')
    await sendAgain(key, payload)
  }
  // Move everything that was behind it to the end too, in order.
  for (const next of behind) {
    const now = get().threads[key]
    const current = now?.queued.find((item) => item.admission_id === next.admission_id)
    if (!now || now.sid !== t.sid || !now.running || !current || !movable(now, current)) break
    if (plain(current)) await replace(key, current, current.text, crypto.randomUUID())
    else {
      if (!sendable(now)) break
      const payload: Outgoing = { ...again(now, current), queued: true }
      if (await cancelQueuedMessage(key, current.admission_id)) await sendAgain(key, payload)
    }
  }
  update(key, (old) => {
    const rows = orderQueued(
      old.rows,
      old.queued.map((item) => item.admission_id),
    )
    return rows === old.rows ? old : { ...old, rows }
  })
}

/** The message left the queue while it was being edited. The new words go to the message box instead of being lost. */
export function keepEditedWords(key: string, text: string) {
  setDraft(editedOver(text, get().threads[key]?.draft ?? ''), key)
}
