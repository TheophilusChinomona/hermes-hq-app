import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowUp } from 'lucide-react'
import { errorText } from '../shared/identity'
import type { LinkedTarget, LinkedView } from '../shared/linkedBots'
import { modal, useHQ } from '../store'
import { Button, Dialog, Feedback, Spinner } from './ui'
import './linkedChat.css'

// A draft belongs to this window and the exact source account + profile.
// It never enters either gateway's normal chat or sync queue.
const drafts = new Map<string, string>()

export function LinkedChat() {
  const target = useHQ((s) => s.linkedTarget)
  const source = useHQ((s) => s.linkedBots?.find((g) => g.id === target?.id))
  const bot = source?.bots.find((b) => b.profile === target?.profile)
  if (!target || !source || !bot)
    return (
      <Dialog header label="Linked Bot">
        <div className="dialog-body">This link is no longer available.</div>
      </Dialog>
    )
  const id = JSON.stringify([source.id, bot.profile])
  return <MainChat key={id} draftKey={id} target={target} name={bot.name} gateway={source.name} />
}

function MainChat({
  draftKey,
  target,
  name,
  gateway,
}: {
  draftKey: string
  target: LinkedTarget
  name: string
  gateway: string
}) {
  const commandSend = useHQ((s) => s.prefs.commandSend)
  const [draft, edit] = useState(() => drafts.get(draftKey) ?? '')
  const [view, show] = useState<LinkedView>()
  const [error, fail] = useState('')
  const [sending, pending] = useState(false)
  const [attempt, retry] = useState(0)
  const current = useRef('')
  const busy = useRef(false)
  const log = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const input = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    const token = (current.current = crypto.randomUUID())
    const stop = window.hq.listen((event) => {
      if (event.kind === 'linkedChat' && event.token === token) show(event.view)
    })
    show(undefined)
    fail('')
    follow.current = true
    window.hq
      .call('linkedChat', { action: 'open', ...target, token })
      .then((value) => {
        if (current.current === token) show(value)
      })
      .catch((err) => {
        if (current.current === token) fail(errorText(err))
      })
    return () => {
      stop()
      current.current = ''
      void window.hq.call('linkedChat', { action: 'close', token }).catch(() => {})
    }
  }, [target, attempt])
  useLayoutEffect(() => {
    if (log.current && follow.current) log.current.scrollTop = log.current.scrollHeight
  }, [view, error])
  const ready = !!view && !view.blocked
  useEffect(() => {
    if (ready) input.current?.focus()
  }, [ready])
  function write(text: string) {
    if (text) drafts.set(draftKey, text)
    else drafts.delete(draftKey)
    edit(text)
  }
  const canSend = ready && !view?.running && !sending && !!draft.trim()
  async function send() {
    if (busy.current || !canSend) return
    busy.current = true
    pending(true)
    fail('')
    const token = current.current
    try {
      const next = await window.hq.call('linkedChat', { action: 'send', token, text: draft })
      if (current.current !== token) return
      follow.current = true
      show(next)
      write('')
      input.current?.focus()
    } catch (err) {
      if (current.current === token) fail(errorText(err))
    } finally {
      pending(false)
      busy.current = false
    }
  }
  return (
    <Dialog
      header
      className="linked-chat"
      label={name + ' · Main chat'}
      onClose={() => {
        if (!busy.current) modal()
      }}
      footer={
        <>
          <textarea
            ref={input}
            className="field"
            rows={2}
            value={draft}
            aria-label={'Message ' + name}
            placeholder={'Message ' + name}
            readOnly={sending}
            disabled={!ready}
            onChange={(e) => write(e.target.value)}
            onKeyDown={(e) => {
              if (
                e.key === 'Enter' &&
                !e.shiftKey &&
                !e.altKey &&
                !e.nativeEvent.isComposing &&
                (!commandSend || e.metaKey || e.ctrlKey)
              ) {
                e.preventDefault()
                void send()
              }
            }}
          />
          <Button
            icon={ArrowUp}
            className="linked-send"
            disabled={!canSend}
            label="Send message"
            onClick={() => void send()}
          />
        </>
      }
    >
      <div className="linked-source">
        {gateway} · @{target.profile}
      </div>
      <div
        className="dialog-body"
        ref={log}
        onScroll={({ currentTarget: el }) => {
          follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48
        }}
      >
        <Feedback
          loading={!view && !error}
          error={error && !view ? error : undefined}
          reload={() => retry((n) => n + 1)}
        />
        {view && (
          <div role="log" aria-label={'Conversation with ' + name}>
            {!view.rows.length && !view.blocked && (
              <p className="hint">Send a message to start chatting with {name}.</p>
            )}
            {view.rows.map(({ role, text }, index) => (
              <div key={index} className={'linked-line ' + role} aria-label={role === 'user' ? 'You' : name}>
                {text}
              </div>
            ))}
            {(view.running || sending) && !view.blocked && (
              <span role="status">
                <Spinner /> {sending ? 'Sending…' : 'Working…'}
              </span>
            )}
          </div>
        )}
      </div>
      {view && error && (
        <div role="alert" className="error">
          {error}
        </div>
      )}
      {view?.blocked && (
        <div className="linked-status" role="status">
          {view.blocked}{' '}
          {view.disconnected && (
            <button className="link" disabled={sending} onClick={() => retry((n) => n + 1)}>
              Reconnect
            </button>
          )}
        </div>
      )}
    </Dialog>
  )
}
