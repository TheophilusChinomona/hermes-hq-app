import { useEffect, useState } from 'react'
import { MonitorDot } from 'lucide-react'
import { uiText } from '../shared/localization'
import { promptReview } from '../shared/questions'
import type { Question, Thread } from '../shared/types'
import { toast, update, useHQ } from '../store'
import { Spinner } from './ui'

/** A Bot on another machine asks to use this Mac for the first time. */
export function DeviceRequest({ q, t, chatKey, dictating }: { q: Question; t: Thread; chatKey: string; dictating?: boolean }) {
  const { gateway = '', bot } = q.device ?? {}
  const review = promptReview(q)
  const reviewKey = JSON.stringify([t.profile, t.sid, q.frame, review])
  const name = useHQ((s) => bot && (s.bots.find((b) => b.id === bot)?.name || '@' + bot)) || uiText('A Bot')
  const online = useHQ((s) => s.status === 'online')
  const readOnly = useHQ((s) => s.host?.readOnly)
  const [reviewed, ready] = useState('')
  const [sending, working] = useState(false)
  // A card that replaces another one gets a moment to be read before its buttons work.
  useEffect(() => {
    const timer = setTimeout(() => ready(reviewKey), 600)
    return () => clearTimeout(timer)
  }, [reviewKey])
  const lost = !!t.promptDisconnected || !!t.error
  const busy = dictating || readOnly || sending || !online || lost || !!t.loading || !!t.cachedAt || !!t.readonly || reviewed !== reviewKey
  const settle = async (value: 'allow' | 'deny') => {
    if (busy || !t.sid) return
    working(true)
    try {
      await window.hq.call('answer', {
        profile: t.profile, sid: t.sid, id: q.id, type: q.type, generation: q.generation, rpc: true, frame: q.frame, review, value,
      })
      update(chatKey, (s) => ({ ...s, prompts: s.prompts.filter((p) => p.frame !== q.frame) }))
    } catch (error) {
      toast(error)
    } finally {
      working(false)
    }
  }
  const rotate = () => update(chatKey, (s) => ({ ...s, prompts: [...s.prompts.slice(1), s.prompts[0]] }))
  const fill = (text: string, ...values: string[]) => values.reduce((all, value) => all.replace('%@', () => value), uiText(text))
  return (
    <div className="prompt device-request" role="group" aria-label={uiText('Use of this Mac')}>
      <div className="request-toolbar">
        <small>{name}{' · '}{gateway}</small>
        {t.prompts.length > 1 && <button type="button" className="link" disabled={sending} onClick={rotate}>{uiText('Next request ·')} {t.prompts.length}</button>}
      </div>
      <h3><MonitorDot size={18} />{fill('Allow %@ to use this Mac?', name)}{sending && <Spinner />}</h3>
      <p>{fill('%@ can run commands, read and change files, and use apps on this Mac as you. The Bot runs on %@.', name, gateway)}</p>
      {q.detail && <>
        <small>{uiText('What it wants to do now')}</small>
        <pre tabIndex={0} aria-label={uiText('Request details')}>{q.detail}</pre>
      </>}
      <small>{bot
        ? uiText('Allow stays on for this Bot until you turn it off in Tool rules. Hermes still asks when its approvals say so.')
        : uiText('This gateway did not say which Bot is asking, so your answer covers this request only.')}</small>
      {lost ? <p role="status">{uiText('Reconnect to review this request.')}</p>
        : readOnly ? <p role="status">{uiText('This window is read-only. Allow changes to this gateway to answer.')}</p>
        : <div className="prompt-options">
          <button type="button" className="secondary" disabled={busy} onClick={() => void settle('deny')}>{uiText('Don’t Allow')}</button>
          <button type="button" className="primary" disabled={busy} onClick={() => void settle('allow')}>{uiText('Allow')}</button>
        </div>}
    </div>
  )
}
