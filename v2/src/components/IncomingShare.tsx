import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import {
  get,
  useHQ,
  addFiles,
  setDraft,
  startDraft,
  newDraftKey,
  selectBot,
  toast,
  focusConversation,
} from '../store'
import { keyFor, errorText } from '../shared/identity'
import { hasSessionDraft } from '../sessionActions'
import type { SharedItems } from '../shared/macShare'
import type { RemoteGatewayState } from '../shared/types'
import { Button, Dialog, Row, Section, Select } from './ui'
import './incomingShare.css'

const blocked = (s: ReturnType<typeof get>) =>
  !!(s.modal || s.discardWork || s.gatewayOpen || s.recording || s.workEdit || s.guardBotInfoClose)

export function IncomingShare() {
  const [items, setItems] = useState<SharedItems>()
  const covered = useHQ(blocked)
  useEffect(() => {
    let seq = 0
    const read = async (arrived = false) => {
      const n = ++seq
      try {
        const result = await window.hq.call('macShare', { action: 'peek' })
        if (n === seq) setItems(result.items)
      } catch (e) {
        // An older installation has no pending items. Never lose new ones silently.
        if (arrived && n === seq) toast(e)
      }
    }
    const off = window.hq.listen((event) => {
      if (event.kind === 'macShareReady') void read(true)
    })
    void read()
    return () => {
      seq++
      off()
    }
  }, [])
  useEffect(() => {
    if (items && covered) toast('Finish the open action to review your shared items.')
  }, [items?.ticket, covered])
  if (!items) return null
  return <Review key={items.ticket} items={items} covered={covered} />
}
function Review({ items, covered }: { items: SharedItems; covered: boolean }) {
  const [message, edit] = useState(items.message)
  const [files, select] = useState(items.files)
  const [accounts, options] = useState<RemoteGatewayState>()
  const [gateway, pick] = useState<string>()
  const [profile, choose] = useState('')
  const [place, target] = useState('chat')
  const [busy, wait] = useState(false),
    [error, fail] = useState('')
  const alive = useRef(true)
  const bots = useHQ((s) => s.bots).filter((b) => !b.hidden && !b.members)
  const host = useHQ((s) => s.host)
  const connected = useHQ((s) => s.status === 'online')
  const recipient = bots.find((bot) => bot.id === profile)
  const here = accounts?.active
  const moving = gateway !== undefined && gateway !== here
  const ticket = items.ticket
  const ready = !busy && (message.trim().length > 0 || files.length > 0)
  const chat = place === 'chat'
  const key = chat ? keyFor(profile) : newDraftKey(profile)
  const thread = useHQ((s) => s.threads[key])
  const conflict = !!recipient && hasSessionDraft(key, thread)
  const warning = !connected
    ? 'Connect to a gateway to choose a Bot.'
    : host?.readOnly
      ? 'Choose a writable gateway.'
      : conflict
        ? 'This chat has an unsent draft. Choose a different chat to keep both.'
        : ''
  useEffect(() => {
    alive.current = true
    void window.hq
      .call('gatewayList', undefined)
      .then((value) => {
        if (alive.current) options(value)
      })
      .catch(() => {})
    return () => {
      alive.current = false
    }
  }, [])
  async function finish(cancel = false) {
    if (busy) return
    wait(true)
    fail('')
    try {
      const keys = files.map((f) => f.key)
      if (!cancel) {
        if (!ready) throw Error('Enter a message or choose a file.')
        if (moving) {
          await window.hq.call('macShare', { action: 'move', ticket, keys, gateway, message })
          return
        }
        const available = () => {
          const state = get()
          const bot = state.bots.find((b) => b.id === profile)
          const t = state.threads[key]
          if (
            !alive.current ||
            blocked(state) ||
            !bot ||
            bot.hidden ||
            bot.members ||
            state.host?.readOnly ||
            state.status !== 'online'
          )
            throw Error('Review the destination again.')
          if (
            hasSessionDraft(key, t) ||
            t?.submitting ||
            t?.readonly ||
            t?.archived ||
            t?.cachedAt ||
            t?.loading ||
            t?.error ||
            (!chat && t?.rows.length)
          )
            throw Error('This chat is busy or has a draft. Choose a different chat.')
        }
        available()
        const prepared = await window.hq.call('macShare', { action: 'prepare', ticket, keys })
        if (prepared.files?.length !== files.length) throw Error('Review these files again.')
        available()
        if (chat) await selectBot(profile)
        else startDraft(profile)
        available()
        if (get().key !== key || get().active !== profile || get().workspace)
          throw Error('Open the destination and try again.')
        if (message) setDraft(message, key)
        await addFiles(prepared.files, key)
      }
      await window.hq.call('macShare', { action: 'finish', ticket })
      if (!cancel) window.requestAnimationFrame(focusConversation)
    } catch (e) {
      if (alive.current) fail(errorText(e))
    } finally {
      if (alive.current) wait(false)
    }
  }
  if (covered) return null
  return (
    <Dialog
      header
      className="incoming-share"
      label="Share with a Bot"
      onClose={() => void finish(true)}
      footer={
        <>
          {!!files.length && (
            <span className="incoming-count">{files.length === 1 ? '1 file' : files.length + ' files'}</span>
          )}
          <button className="secondary" disabled={busy} onClick={() => void finish(true)}>
            Cancel
          </button>
          <button
            className="primary"
            disabled={!ready || (!moving && (!recipient || !!warning))}
            onClick={() => void finish()}
          >
            {busy ? 'Opening…' : moving ? 'Continue in gateway' : 'Open draft'}
          </button>
        </>
      }
    >
      <div className="dialog-body">
        <Section title={accounts?.gateways.length ? undefined : host?.gatewayName || 'Local Hermes'}>
          {accounts && accounts.gateways.length > 0 && (
            <Row
              right={
                <Select
                  label="Choose gateway"
                  disabled={busy}
                  options={[
                    ['', 'Local Hermes'],
                    ...accounts.gateways.map((a) => [a.id, a.name] as [string, string]),
                  ]}
                  value={gateway ?? accounts.active}
                  change={pick}
                />
              }
            >
              Gateway
            </Row>
          )}
          {!moving && (
            <>
              <Row
                right={
                  <Select
                    label="Share with"
                    disabled={busy}
                    value={recipient?.id || ''}
                    change={choose}
                    options={[
                      ['', 'Choose a Bot'],
                      ...bots.map((bot) => [bot.id, bot.name] as [string, string]),
                    ]}
                  />
                }
              >
                Bot
              </Row>
              <Row
                right={
                  <Select
                    label="Destination"
                    disabled={busy}
                    value={place}
                    change={target}
                    options={[
                      ['chat', 'Bot Chat'],
                      ['new', 'New chat'],
                    ]}
                  />
                }
              >
                Destination
              </Row>
            </>
          )}
        </Section>
        {(error || (!moving && warning)) && <p role="alert">{error || warning}</p>}
        <label className="incoming-note">
          Message
          <textarea
            className="field"
            rows={3}
            aria-label="Message"
            value={message}
            maxLength={262144}
            disabled={busy}
            onChange={(e) => edit(e.target.value)}
          />
        </label>
        {files.length > 0 && (
          <Section title="Attachments">
            {files.map((file) => (
              <Row
                key={file.key}
                right={
                  <Button
                    plain
                    icon={X}
                    label={'Remove ' + file.name}
                    disabled={busy}
                    onClick={() => select((old) => old.filter((f) => f.key !== file.key))}
                  />
                }
              >
                <span>
                  {file.name}
                  <small>{file.bytes.toLocaleString()} bytes</small>
                </span>
              </Row>
            ))}
          </Section>
        )}
        <p className="hint">You can review and send this draft in the chat.</p>
      </div>
    </Dialog>
  )
}
