import { uiText } from '../shared/localization'
import { errorWords } from '../shared/errorWords'
import { useEffect, useRef, useState } from 'react'
import { Copy, RefreshCw, Trash2, X } from 'lucide-react'
import { sideLimit, sideSelection, type SideRequest, type SideState } from '../shared/clawSide'
import type { Thread } from '../shared/types'
import { canEditDraft, consumeSideQuestion, get, stableGatewayScope, useHQ } from '../store'
import { errorText } from '../shared/identity'
import { Button, Dialog, Row, Section, Spinner, copy } from './ui'
import './sideChat.css'

// A draft belongs to a single chat in this gateway window. Keep it off the shared conversation.
const drafts = new Map<string, { text: string; quote: string }>()

export function clearPendingSideQuestion(profile: string, sid: string, gateway: string) {
  const current = get().sideRequest
  if (!current?.question) return undefined
  const consumed = consumeSideQuestion({
    key: current.key,
    profile,
    sid,
    scope: gateway,
  })
  return consumed ? get().sideRequest : undefined
}

export function consumeSideRequestQuestion(
  expectedScope: string,
  resultCanAsk: boolean,
): { question: string; selection?: string; profile: string; sid: string } | undefined {
  const now = get()
  const req = now.sideRequest
  if (!req || now.modal !== 'sideChat' || now.key !== req.key || now.host?.engine !== 'openclaw') return undefined
  if (stableGatewayScope(now.host, now.gatewayTabs?.id) !== expectedScope) return undefined
  if (req.scope !== undefined && req.scope !== expectedScope) return undefined
  const thread = now.threads[req.key]
  const question = req.question?.trim()
  const canWrite = now.status === 'online' && canEditDraft(now.host, thread)
  if (!question || question.length > sideLimit || !resultCanAsk || !canWrite || !thread?.sid) return undefined
  const consumed = consumeSideQuestion({
    key: req.key,
    profile: thread.profile,
    sid: thread.sid,
    scope: expectedScope,
  })
  if (!consumed) return undefined
  const selection = consumed.selection ? sideSelection(consumed.selection) : undefined
  return { profile: thread.profile, sid: thread.sid, question: consumed.question.trim(), selection: selection || undefined }
}

export function SideChat({ t }: { t: Thread }) {
  const request = useHQ((s) => s.sideRequest)
  const writable = useHQ((s) => !s.host?.readOnly && s.status === 'online')
  const gateway = useHQ((s) => stableGatewayScope(s.host, s.gatewayTabs?.id))
  const valid = useHQ(
    (s) =>
      s.host?.engine === 'openclaw' &&
      request?.key === s.key &&
      request?.sid === t.sid &&
      request?.profile === t.profile &&
      (request?.scope === undefined || request.scope === gateway),
  )
  const scope = { profile: t.profile, sid: t.sid || '' }
  const key = JSON.stringify([gateway, t.profile, t.sid])
  const initial = drafts.get(key)
  const [text, edit] = useState(request?.question || initial?.text || '')
  const [quote, stage] = useState(() => sideSelection(request?.selection ?? initial?.quote ?? ''))
  const [state, show] = useState<SideState>()
  const [failure, fail] = useState('')
  const [busy, wait] = useState(true)
  const [clearing, confirm] = useState(false)
  const field = useRef<HTMLTextAreaElement>(null),
    log = useRef<HTMLDivElement>(null)
  const pending = useRef(false)
  const focused = useRef(false)
  const requestRef = useRef(request)
  if (request && request !== requestRef.current) requestRef.current = request
  const active = () => {
    const s = get()
    const currentReq = requestRef.current
    return (
      !!currentReq &&
      s.sideRequest === currentReq &&
      s.key === currentReq.key &&
      s.modal === 'sideChat' &&
      s.host?.engine === 'openclaw' &&
      stableGatewayScope(s.host, s.gatewayTabs?.id) === gateway &&
      (currentReq.scope === undefined || currentReq.scope === gateway)
    )
  }
  useEffect(() => {
    if (!valid) return
    if (text || quote) {
      drafts.set(key, { text, quote })
      if (drafts.size > 80) drafts.delete(drafts.keys().next().value!)
    } else drafts.delete(key)
  }, [text, quote, key, valid])
  const submit = async (q: SideRequest) => {
    if (!active() || pending.current) return
    pending.current = true
    wait(true)
    fail('')
    try {
      const result = await window.hq.call('clawSide', q)
      if (q.action === 'ask') {
        if (active()) {
          edit('')
          stage('')
        }
        const previous = drafts.get(key)
        if (previous?.text.trim() === q.question && previous.quote === (q.selection ?? '')) drafts.delete(key)
      }
      if (active()) {
        show(result)
        confirm(false)
      }
    } catch (error) {
      if (active()) fail(errorText(error))
    } finally {
      pending.current = false
      if (active()) wait(false)
    }
  }
  useEffect(() => {
    if (!valid) return
    let mounted = true
    window.hq.call('clawSide', { ...scope, action: 'history' }).then(
      (result) => {
        if (!mounted || !active()) return
        show(result)
        const next = consumeSideRequestQuestion(gateway, result.canAsk)
        if (next) {
          requestRef.current = get().sideRequest
          void submit({ ...next, action: 'ask' })
        } else wait(false)
      },
      (error) => {
        if (mounted && active()) {
          fail(errorText(error))
          wait(false)
        }
      },
    )
    return () => {
      mounted = false
    }
  }, [key, valid])
  useEffect(() => {
    if (!busy && log.current) {
      log.current.scrollTop = log.current.scrollHeight
      if (!focused.current && field.current) {
        focused.current = true
        field.current.focus()
      }
    }
  }, [busy, state])
  if (!valid)
    return (
      <Dialog label={uiText("Side Chat")} header>
        <div className="dialog-body">{uiText("Reopen the original chat to ask a side question.")}</div>
      </Dialog>
    )
  const canAsk = state?.canAsk && writable && !t.readonly
  const ask = () => {
    if (canAsk && !busy && text.trim() && text.trim().length <= sideLimit) {
      const cleared = clearPendingSideQuestion(t.profile, t.sid || '', gateway)
      if (cleared) requestRef.current = cleared
      void submit({ ...scope, action: 'ask', question: text.trim(), selection: quote || undefined })
    }
  }
  return (
    <Dialog
      header
      label={uiText("Side Chat")}
      className="side-chat-dialog"
      footer={
        clearing ? (
          <>
            <span>{uiText("Clear these side questions and answers?")}</span>
            <button className="secondary" disabled={busy} onClick={() => confirm(false)}>
              {uiText("Cancel")}
            </button>
            <button
              className="secondary danger"
              disabled={busy}
              onClick={() => void submit({ ...scope, action: 'clear', revision: state!.revision })}
            >
              {uiText("Clear Side Chat")}
            </button>
          </>
        ) : (
          <>
            <Button
              plain
              label={uiText("Refresh Side Chat")}
              icon={RefreshCw}
              disabled={busy}
              onClick={() => void submit({ ...scope, action: 'history' })}
            />
            {state?.canClear && writable && (
              <Button
                plain
                label={uiText("Clear history")}
                icon={Trash2}
                disabled={busy || !state.turns.length}
                onClick={() => confirm(true)}
              />
            )}
            <span className="side-count">
              {busy ? <Spinner /> : canAsk ? text.trim().length + ' / ' + sideLimit : ''}
            </span>
            {canAsk && (
              <button
                className="primary"
                disabled={!text.trim() || busy || text.trim().length > sideLimit}
                onClick={ask}
              >
                {uiText("Ask")}
              </button>
            )}
          </>
        )
      }
    >
      <div className="dialog-body" ref={log}>
        <p className="hint">{uiText("Questions about this chat stay out of its main transcript.")}</p>
        {state?.notice && (
          <p role="status" className="hint">
            {state.notice}
          </p>
        )}
        {state?.turns.map((turn) => (
          <Section key={turn.id}>
            {turn.selection && (
              <Row>
                <div className="quote-preview">
                  <span className="ellipsis">{turn.selection}</span>
                </div>
              </Row>
            )}
            <Row>
              <strong>{turn.question}</strong>
            </Row>
            {turn.error ? (
              <Row
                right={
                  <button
                    className="secondary"
                    disabled={!canAsk || busy}
                    onClick={() => void submit({ ...scope, action: 'retry', id: turn.id })}
                  >
                    {uiText("Retry")}
                  </button>
                }
              >
                <span role="alert" className="danger">
                  {errorWords(turn.error)}
                </span>
              </Row>
            ) : (
              <Row
                right={
                  <Button
                    plain
                    label={uiText("Copy side answer")}
                    icon={Copy}
                    onClick={() => void copy(turn.answer || '')}
                  />
                }
              >
                <span className="side-answer">{turn.answer}</span>
              </Row>
            )}
          </Section>
        ))}
        {failure && (
          <p className="error" role="alert">
            {errorWords(failure)}
          </p>
        )}
      </div>
      {canAsk && !clearing && (
        <div className="side-box">
          {quote && (
            <div className="quote-preview">
              <span className="ellipsis">{quote}</span>
              <Button plain icon={X} label={uiText("Remove selection")} onClick={() => stage('')} />
            </div>
          )}
          <textarea
            className="field"
            placeholder={uiText("Ask a side question…")}
            aria-label={uiText("Side question")}
            ref={field}
            value={text}
            disabled={busy}
            onChange={(e) => edit(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                ask()
              }
            }}
          />
        </div>
      )}
    </Dialog>
  )
}
