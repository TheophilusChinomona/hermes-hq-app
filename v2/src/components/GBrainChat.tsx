import { lazy, Suspense, useRef, useState, type ReactNode } from 'react'
import { BookmarkCheck, FileText, Search } from 'lucide-react'
import type { Receipt, Thread } from '../shared/types'
import { brainCitation, brainQuestion, type GBrainItem } from '../shared/gbrain'
import { errorText } from '../shared/identity'
import { chatOrigin, ordinaryChat, outsideChat } from '../shared/sessionVisibility'
import { get, send, useHQ } from '../store'
import { Dialog, Feedback, Row, Section, Spinner, useResource } from './ui'
import './gbrainChat.css'

const GBrainPage = lazy(() => import('./GBrain').then((m) => ({ default: m.GBrainPage })))
const GBrainSetupLink = lazy(() => import('./GBrain').then((m) => ({ default: m.GBrainSetupLink })))

export function privateBrainChat(thread: Thread) {
  const origin = chatOrigin(thread)
  return (
    thread.profile !== 'all' &&
    !thread.profile.startsWith('room:') &&
    !thread.appGroup &&
    !thread.groupMethods &&
    ordinaryChat(origin) &&
    !outsideChat(origin)
  )
}

type Context = { profile: string; chatKey?: string; onClose: () => void }

// Freeze the identity at review time, including for a new chat without a session ID.
function useScope(profile: string, chatKey?: string) {
  const [target] = useState(() => {
    const s = get()
    return {
      profile,
      chatKey,
      sid: chatKey && s.threads[chatKey]?.sid,
      gateway: s.host?.gatewayId,
      account: s.host?.favoriteAccountDigest,
    }
  })
  const current = (s: ReturnType<typeof get>) => {
    const t = chatKey && s.threads[chatKey]
    return (
      !!s.host &&
      s.host.engine !== 'openclaw' &&
      target.profile === profile &&
      target.gateway === s.host.gatewayId &&
      target.account === s.host.favoriteAccountDigest &&
      target.chatKey === chatKey &&
      s.status === 'online' &&
      s.bots.some((b) => b.id === profile && !b.hidden && !b.members) &&
      (!chatKey ||
        (!!t && chatKey === s.key && t.profile === profile && t.sid === target.sid && privateBrainChat(t)))
    )
  }
  const readonly = (s: ReturnType<typeof get>) => {
    const t = chatKey && s.threads[chatKey]
    return !!(
      s.host?.readOnly ||
      s.bots.find((b) => b.id === profile)?.gatewayReadOnly ||
      (t && (t.readonly || t.archived || t.cachedAt))
    )
  }
  return {
    current: useHQ(current),
    readonly: useHQ(readonly),
    writable: () => current(get()) && !readonly(get()),
  }
}

function useAccess({ profile, chatKey, onClose }: Context, saving = false) {
  const scope = useScope(profile, chatKey)
  const data = useResource(async () => {
    if (!scope.current) throw Error('Reconnect to the original Bot and reopen GBrain.')
    return window.hq.call('gbrain', { profile, action: 'status' })
  }, [scope.current, profile])
  const status = scope.current ? data.value : undefined
  const problem =
    data.error ||
    status?.error ||
    (status && !status.ready
      ? 'This knowledge base is unavailable.'
      : saving && scope.readonly
        ? 'This connection is read-only.'
        : saving && status && !status.canSave
          ? 'Update the GBrain plugin to save private facts.'
          : !saving && status && !status.enabled
            ? 'GBrain reads are turned off for this Bot.'
            : '')
  return {
    ...scope,
    status,
    ready: !!status && !problem && !data.loading,
    feedback: (
      <>
        <Feedback loading={data.loading} error={problem} reload={data.reload} />
        {chatKey && problem && scope.current && (
          <Suspense fallback={<Spinner />}>
            <GBrainSetupLink profile={profile} onOpen={onClose} />
          </Suspense>
        )}
      </>
    ),
  }
}

type Source = Pick<GBrainItem, 'slug' | 'sourceId'>

function SourceDialog({ profile, source, onClose }: Context & { source: Source }) {
  return (
    <Dialog header label="GBrain source" className="gbrain-chat" onClose={onClose}>
      <div className="dialog-body">
        <Suspense fallback={<Spinner />}>
          <GBrainPage profile={profile} slug={source.slug} sourceId={source.sourceId} back={onClose} />
        </Suspense>
      </div>
    </Dialog>
  )
}

export function GBrainCitation({
  href,
  chatKey,
  children,
}: {
  href: string
  chatKey: string
  children: ReactNode
}) {
  const [open, show] = useState(false)
  const profile = useHQ((s) => s.threads[chatKey]?.profile)
  const scope = useScope(profile, chatKey)
  const source = brainCitation(href)
  if (!scope.current || !source) return <>{children}</>
  return (
    <>
      <a
        href={href}
        aria-haspopup="dialog"
        onClick={(e) => {
          e.preventDefault()
          show(true)
        }}
      >
        {children}
      </a>
      {open && <SourceDialog profile={profile} source={source} onClose={() => show(false)} />}
    </>
  )
}

function Sources({ profile, q }: { profile: string; q: string }) {
  const [source, open] = useState<Source>()
  const data = useResource(() => window.hq.call('gbrain', { profile, action: 'ask', q }), [profile, q])
  const pages = data.value?.results ?? []
  const facts = data.value?.facts.filter((f) => f.visibility === 'world') ?? []
  if (data.loading || data.error) return <Feedback {...data} />
  if (!pages.length && !facts.length)
    return (
      <p className="hint" role="status">
        No matching sources available to @{profile}. Try a name or keyword.
      </p>
    )
  return (
    <>
      {data.value?.warning && (
        <p role="status" className="hint">
          {data.value.warning}
        </p>
      )}
      {facts.length > 0 && (
        <Section title="Shared facts">
          {facts.map((f, i) => (
            <Row key={i} detail={f.provenance}>
              {f.text}
            </Row>
          ))}
        </Section>
      )}
      {pages.length > 0 && (
        <Section title="Sources in GBrain">
          {pages.map((p, i) => (
            <Row key={i} label={p.title} icon={FileText} action={() => open(p)} detail={p.text}>
              {p.title}
            </Row>
          ))}
        </Section>
      )}
      {source && <SourceDialog profile={profile} source={source} onClose={() => open(undefined)} />}
    </>
  )
}

function canAsk(chatKey: string) {
  const s = get()
  const t = s.threads[chatKey]
  return (
    t &&
    !s.gatewayOpen &&
    !s.modal &&
    !s.workspace &&
    !t.loading &&
    !t.error &&
    !t.branch &&
    !t.held &&
    !t.running &&
    !t.submitting &&
    !t.prompts.length &&
    !t.queued.length
  )
}

export function GBrainAsk(props: Context & { chatKey: string }) {
  const { profile, chatKey, onClose } = props
  const access = useAccess(props)
  const [question, edit] = useState('')
  const [query, search] = useState('')
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const idle = useHQ(() => canAsk(chatKey))
  const text = question.trim()
  const canFind = access.ready && access.status?.supportsAsk
  async function ask() {
    if (busy || !text || !access.ready || !access.writable() || !canAsk(chatKey)) return
    wait(true)
    fail('')
    const request: { id: string; receipt?: Receipt } = { id: crypto.randomUUID() }
    // Submit only the explicit question. Human-visible page data, private
    // facts, the composer draft, pending files and quotes never enter this turn.
    try {
      await send(brainQuestion(text), false, undefined, chatKey, false, request)
      if (request.receipt && request.receipt.status !== 'unknown') onClose()
      else fail('Delivery unconfirmed. Check the original conversation before trying again.')
    } catch (e) {
      fail(errorText(e))
    } finally {
      wait(false)
    }
  }
  return (
    <Dialog
      header
      label="Ask GBrain"
      className="gbrain-chat"
      onClose={() => {
        if (!busy) onClose()
      }}
      footer={
        <>
          <button className="secondary" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          {!access.readonly && (
            <button
              className="primary"
              onClick={() => void ask()}
              disabled={!text || !access.ready || !idle || busy}
            >
              {busy ? 'Sending…' : 'Ask in chat'}
            </button>
          )}
        </>
      }
    >
      <div className="dialog-body">
        <div className="gbrain-question">
          <label className="field-label" htmlFor="gbrain-question">
            Question
          </label>
          <div>
            <input
              id="gbrain-question"
              className="field"
              data-focus
              maxLength={1000}
              value={question}
              placeholder="What did we decide about the launch?"
              autoComplete="off"
              disabled={busy}
              onChange={(e) => {
                edit(e.target.value)
                search('')
                fail('')
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing && canFind && text) {
                  e.preventDefault()
                  search(text)
                }
              }}
            />
            {canFind && (
              <button className="secondary" disabled={!text || busy} onClick={() => search(text)}>
                <Search size={15} />
                Find sources
              </button>
            )}
          </div>
        </div>
        <p className="hint">
          {access.readonly
            ? 'Read-only connection. Search sources available to @' + profile + '.'
            : 'Ask in chat sends this question to @' +
              profile +
              ' and requests a cited answer. Your draft stays in place.'}
        </p>
        {access.feedback}
        {access.ready && !canFind && (
          <p className="hint">Update the GBrain plugin to preview sources here.</p>
        )}
        {access.ready && !idle && !busy && !access.readonly && (
          <p className="hint">Finish pending chat actions before asking your Bot.</p>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {canFind && query && <Sources key={query} profile={profile} q={query} />}
      </div>
    </Dialog>
  )
}

export function GBrainSave(props: Context & { initial?: string; onSaved?: () => void }) {
  const { profile, initial = '', onClose, onSaved } = props
  const access = useAccess(props, true)
  const [text, edit] = useState(initial)
  const [shared, share] = useState(false)
  const [busy, wait] = useState(false)
  const [saved, confirm] = useState(false)
  const [error, fail] = useState('')
  const submitting = useRef(false)
  const fact = text.trim()
  const tooLong = fact.length > 2000
  async function save() {
    if (submitting.current || !access.ready || !access.writable() || !fact || tooLong) return
    submitting.current = true
    wait(true)
    fail('')
    try {
      await window.hq.call('gbrain', {
        action: 'save',
        profile,
        fact,
        visibility: shared ? 'world' : 'private',
      })
      confirm(true)
      onSaved?.()
    } catch (e) {
      fail(errorText(e))
      submitting.current = false
    } finally {
      wait(false)
    }
  }
  return (
    <Dialog
      header
      label="Save to GBrain"
      className="gbrain-chat"
      onClose={() => {
        if (!busy) onClose()
      }}
      footer={
        saved ? (
          <button className="primary" autoFocus onClick={onClose}>
            Done
          </button>
        ) : (
          <>
            <button className="secondary" disabled={busy} onClick={onClose}>
              Cancel
            </button>
            <button
              className="primary"
              disabled={!access.ready || !fact || tooLong || busy}
              onClick={() => void save()}
            >
              {busy ? 'Saving…' : shared ? 'Save and share' : 'Save privately'}
            </button>
          </>
        )
      }
    >
      <div className="dialog-body">
        {saved ? (
          <>
            <p className="gbrain-saved" role="status">
              <BookmarkCheck size={18} />
              {shared ? 'Saved and shared in GBrain' : 'Saved privately to GBrain'}
            </p>
            <p className="gbrain-receipt">{fact}</p>
            <p className="hint">
              {shared
                ? 'Agents connected to this brain can recall it.'
                : 'Find this fact in GBrain. Bots can’t recall it.'}
            </p>
          </>
        ) : (
          <>
            <label className="field-label" htmlFor="gbrain-fact">
              Fact
            </label>
            <textarea
              id="gbrain-fact"
              className="field"
              data-focus
              value={text}
              rows={4}
              disabled={busy}
              placeholder="What would you like to remember?"
              onChange={(e) => {
                edit(e.target.value)
                fail('')
              }}
              aria-invalid={tooLong}
            />
            {tooLong && (
              <p className="error" role="alert">
                Shorten the fact to 2,000 characters before saving.
              </p>
            )}
            <p className="hint">Saving to the knowledge base connected to @{profile}.</p>
            <fieldset className="gbrain-visibility" disabled={busy}>
              <legend>Who can recall this?</legend>
              <label>
                <input
                  type="radio"
                  name="gbrain-visibility"
                  checked={!shared}
                  aria-label="Private"
                  onChange={() => share(false)}
                />
                <span>
                  Private<small>You can find it in GBrain. Bots can’t recall it.</small>
                </span>
              </label>
              <label>
                <input
                  type="radio"
                  name="gbrain-visibility"
                  checked={shared}
                  aria-label="Shared with connected agents"
                  onChange={() => share(true)}
                />
                <span>
                  Shared with connected agents
                  <small>@{profile} and other agents using this brain can recall it.</small>
                </span>
              </label>
            </fieldset>
            {access.feedback}
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
          </>
        )}
      </div>
    </Dialog>
  )
}
