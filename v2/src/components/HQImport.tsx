import { uiText } from '../shared/localization'
import { errorWords } from '../shared/errorWords'
import { useEffect, useRef, useState } from 'react'
import { FolderOpen, Undo2 } from 'lucide-react'
import { legacyPreferences, saveImportReceipt, undoImportReceipt } from '../adoptLegacy'
import { syncLabels, syncNames, type SyncName } from '../shared/sync'
import type { LegacyContent, LegacyPreview, LegacyRequest, LegacyRow, LegacyResult } from '../shared/legacy'
import { errorText } from '../shared/identity'
import { isRemote } from '../shared/availability'
import { get, current, selectBot, setDraft, update, pref, startDraft, toast, useHQ } from '../store'
import { Dialog, Row, Section, Toggle, Spinner } from './ui'
import type { FeatureProps } from './agent/AgentHub'
import './import.css'

const kinds = { chat: 'Chat', group: 'Group', draft: 'Draft', queued: 'Parked message' }
const label = (n: number, name: string) => n + ' ' + name + (n === 1 ? '' : 's')
function summary(a: LegacyPreview) {
  return [
    label(a.items.filter((r) => r.kind === 'chat').length, 'chat'),
    label(a.items.filter((r) => r.kind === 'group').length, 'group'),
    label(a.items.filter((r) => r.kind === 'draft').length, 'draft'),
    label(a.items.filter((r) => r.kind === 'queued').length, 'parked message'),
    label(a.files, 'file'),
  ].join(' · ')
}
function unoccupied(entry: LegacyRow) {
  const t = current()
  return (
    t &&
    t.profile === entry.profile &&
    (!entry.sid || entry.sid === t.sid) &&
    !get().host?.readOnly &&
    !t.error &&
    !t.draft &&
    !t.draftTitle &&
    !t.quoted &&
    !t.submitting &&
    !t.files.length &&
    !t.links?.length &&
    !t.branch
  )
}
export function HQImport({ leave }: Pick<FeatureProps, 'leave'>) {
  const [open, show] = useState(false)
  const host = useHQ((s) => s.host)
  if (!isRemote(host))
    return (
      <Row detail={uiText("Sign in to the original gateway to import its drafts, chats and Favorites.")}>
        {uiText("Import from HQ")}
      </Row>
    )
  return (
    <>
      <Row
        label={uiText("Import from HQ")}
        detail={uiText("Copy chats, drafts, Favorites and lists from the original app")}
        action={() => leave(() => show(true))}
      >
        {uiText("Import from HQ")}
      </Row>
      {open && <ImportDialog title={host?.gatewayName || 'this gateway'} close={() => show(false)} />}
    </>
  )
}
function ImportDialog({ title, close }: { title: string; close: () => void }) {
  const [view, setView] = useState<LegacyResult>()
  const [busy, wait] = useState(false)
  const [confirm, ask] = useState(false)
  const [reading, read] = useState<{ item: LegacyRow; content: LegacyContent }>()
  const [selected, choose] = useState<SyncName[]>([])
  const [marks, include] = useState(false)
  const [error, fail] = useState('')
  const [query, find] = useState('')
  const [count, show] = useState(50)
  const lock = useRef(false)
  const list = useRef<HTMLDivElement>(null)
  const focus = useRef<HTMLButtonElement>(null)
  const prior = useRef<HTMLElement | null>(null)
  const readOnly = useHQ((s) => s.host?.readOnly)
  const { preview, archive } = view ?? {}
  async function call(q: LegacyRequest) {
    if (lock.current) return
    lock.current = true
    wait(true)
    fail('')
    try {
      const result = await window.hq.call('hqImport', q)
      if (q.action === 'read' && result.content) {
        const item = archive?.items.find((x) => x.id === q.item)
        if (item) read({ item, content: result.content })
        return
      }
      if (q.action === 'cancel') {
        setView({ archive, allowUndo: view?.allowUndo })
        return
      }
      setView(result)
      ask(false)
      read(undefined)
      find('')
      show(50)
      if (q.action === 'import' && result.archive) {
        const state = get().prefs
        const patch = legacyPreferences(state, result.archive.state, selected, marks)
        if (Object.keys(patch).length) {
          saveImportReceipt(result.archive.id, state, patch)
          pref(patch)
        }
      }
      if (q.action === 'undo') {
        const patch = undoImportReceipt(q.review, get().prefs)
        if (Object.keys(patch).length) pref(patch)
      }
      choose([])
      include(false)
    } catch (e) {
      fail(errorText(e))
    } finally {
      lock.current = false
      wait(false)
    }
  }
  useEffect(() => {
    void call({ action: 'status' })
  }, [])
  useEffect(() => {
    if (list.current) list.current.scrollTop = 0
    if (preview || reading || confirm) focus.current?.focus()
  }, [preview, reading, confirm])
  useEffect(
    () => () => {
      if (preview) void window.hq.call('hqImport', { action: 'cancel', review: preview.id }).catch(() => {})
    },
    [preview],
  )
  function back() {
    if (lock.current) return
    if (reading) {
      read(undefined)
      requestAnimationFrame(() => prior.current?.focus())
    } else if (preview) void call({ action: 'cancel', review: preview.id })
    else if (confirm) ask(false)
    else close()
  }
  async function recover(item: LegacyRow, fresh: boolean) {
    if (!archive || lock.current || !item.profile) return
    lock.current = true
    wait(true)
    fail('')
    try {
      if (!get().bots.some((b) => b.id === item.profile && !b.members))
        throw Error('Reconnect to the original Bot first.')
      const restoring = item.kind === 'draft' || item.kind === 'queued'
      if (fresh || !item.sid) startDraft(item.profile)
      else await selectBot(item.profile, item.sid)
      if (!restoring) return
      const expected = fresh ? { ...item, sid: undefined } : item
      if (((fresh || !item.sid) && !get().key.endsWith('::draft-new')) || !unoccupied(expected))
        throw Error('This chat already has a draft or is unavailable. The imported copy was kept.')
      const key = get().key
      const result = await window.hq.call('hqImport', {
        action: 'recover',
        archive: archive.id,
        item: item.id,
      })
      if (!result.content || key !== get().key || !unoccupied(expected))
        throw Error('The chat changed. The imported copy was kept.')
      const { text, attachments, links } = result.content
      setDraft(text || '', key)
      update(key, { files: attachments ?? [], links: links ?? [] })
      toast('Draft restored. Review it before sending.')
    } catch (e) {
      if (!get().modal) toast(errorText(e))
      else fail(errorText(e))
    } finally {
      lock.current = false
      wait(false)
    }
  }
  const rows =
    archive?.items.filter((r) =>
      [r.title, r.profile, r.sid, kinds[r.kind]].join(' ').toLowerCase().includes(query.toLowerCase().trim()),
    ) ?? []
  const draft = reading && (reading.item.kind === 'draft' || reading.item.kind === 'queued')
  const content = reading?.content
  const footer = preview ? (
    <>
      <button ref={focus} className="secondary" onClick={back} disabled={busy}>
        {uiText("Cancel")}
      </button>
      <button
        className="primary"
        disabled={busy}
        onClick={() => void call({ action: 'import', review: preview.id })}
      >
        Import a copy
      </button>
    </>
  ) : confirm && archive ? (
    <>
      <button ref={focus} className="secondary" onClick={back} disabled={busy}>
        {uiText("Keep copy")}
      </button>
      <button
        className="secondary danger"
        disabled={busy}
        onClick={() => void call({ action: 'undo', review: archive.id })}
      >
        Undo import
      </button>
    </>
  ) : reading ? (
    <>
      <button className="secondary" ref={focus} onClick={back} disabled={busy}>
        Back to list
      </button>
      {reading.item.sid && (
        <button
          className="primary"
          disabled={busy || (!!draft && !!readOnly)}
          onClick={() => void recover(reading.item, false)}
        >
          {draft ? uiText("Restore draft") : uiText("Open chat")}
        </button>
      )}
      {draft && (
        <button
          className="secondary"
          disabled={busy || !!readOnly}
          onClick={() => void recover(reading.item, true)}
        >
          Use in new chat
        </button>
      )}
    </>
  ) : undefined
  return (
    <Dialog label={uiText("Import from HQ")} header className="hq-import" footer={footer} onClose={back}>
      <div className="dialog-body" ref={list}>
        <strong>{title}</strong>
        {busy && (
          <div className="progress" role="status">
            <Spinner />
          </div>
        )}
        {error && (
          <p role="alert" className="danger">
            {errorWords(error)}
          </p>
        )}
        {!!view?.notice && !confirm && !reading && !preview && (
          <p role="status" className="hint">
            {view.notice}
          </p>
        )}
        {preview ? (
          <>
            <Section title={uiText("Review import")}>
              <Row detail={summary(preview)}>{uiText("Local copy")}</Row>
              <Row detail={uiText("Sign-ins, device identities, approvals and keychain items stay separate.")}>{uiText("Account access")}</Row>
              {preview.inventory&&<>
                {preview.inventory.cachedFiles>0&&<Row detail={uiText("History retains file names and sizes. Open the original chat to retrieve these files.")}>{preview.inventory.cachedFiles} file references only</Row>}
                {preview.inventory.historyWithoutCopy>0&&<Row detail={uiText("Only the session list entry is available. Check the gateway for the original messages.")}>{preview.inventory.historyWithoutCopy} listed chats without a readable history</Row>}
                {preview.inventory.unavailableProfiles>0&&<Row detail={uiText("Only Bots on this account can receive matching data.")}>{preview.inventory.unavailableProfiles} unavailable Bot folders</Row>}
                {preview.inventory.droppedFields>0&&<Row detail={uiText("Only supported settings are copied.")}>{preview.inventory.droppedFields} additional preferences left in HQ</Row>}
              </>}
              {!!preview.unsupportedPreferences&&<Row>{preview.unsupportedPreferences} unsupported settings documents left in HQ</Row>}
              {preview.items.some(i=>i.partial)&&<Row detail={uiText("Only the available messages can be copied.")}>
                {preview.items.filter(i=>i.partial).length} incomplete histories
              </Row>}
              {Object.entries(preview.skippedByReason??{}).map(([reason,count])=>
                <Row key={reason} right={<small>{count}</small>}>{reason}</Row>)}

              {!!preview.skipped && (
                <Row detail={uiText("Missing files, unavailable Bots or unsupported records stay in the source folder.")}>
                  {preview.skipped} skipped
                </Row>
              )}
            </Section>
            <p className="hint">
              You can browse imported chats here. Drafts and parked messages stay unsent. The original files
              and your sign-in are unchanged.
            </p>
            {!!(
              Object.keys(preview.state.docs).length ||
              Object.keys(preview.state.seen).length ||
              preview.state.unread.length
            ) && (
              <>
                <Section title={uiText("Also restore on this Mac")}>
                  {(!!Object.keys(preview.state.seen).length || !!preview.state.unread.length) && (
                    <Row right={<Toggle label={uiText("Read markers")} on={marks} change={include} disabled={busy} />}>
                      {uiText("Read markers")}
                    </Row>
                  )}
                  {syncNames.map((k) =>
                    preview.state.docs[k] !== undefined ? (
                      <Row
                        key={k}
                        right={
                          <Toggle
                            label={syncLabels[k]}
                            disabled={busy}
                            on={selected.includes(k)}
                            change={(on) => choose(on ? [...selected, k] : selected.filter((n) => n !== k))}
                          />
                        }
                      >
                        {syncLabels[k]}
                      </Row>
                    ) : null,
                  )}
                </Section>
                <p className="hint">
                  Selected lists are combined. Items with matching IDs keep their current edits. If sync is
                  enabled, those choices may reach your other devices.
                </p>
              </>
            )}
            {archive && (
              <p className="hint">{uiText("This becomes the current copy. Undo brings back the previous copy.")}</p>
            )}
          </>
        ) : confirm && archive ? (
          <Section title={uiText("Remove this copy?")}>
            <Row detail={uiText("Undo restores unchanged preferences. Drafts you already opened and your original files stay in place.")}>
              {summary(archive)}
            </Row>
          </Section>
        ) : reading && content ? (
          <div className="import-reader">
            <div>
              <strong>{reading.item.title}</strong>
              <p className="hint">
                {kinds[reading.item.kind]} · {reading.item.profile || title}
              </p>
            </div>
            {reading.item.partial && <p className="hint">{uiText("This copy contains part of the history.")}</p>}
            {draft && <p className="hint">{uiText("Only an empty draft can be restored. No messages will be sent.")}</p>}
            {content.text && <p>{content.text}</p>}
            {content.links?.map((s) => (
              <p key={s}>{s}</p>
            ))}
            {reading.item.labels?.map((s, i) => (
              <span key={i}>{s}</span>
            ))}
            {content.rows.slice(-count).map((m, i) => (
              <article key={i}>
                <strong>{m.author || (m.role === 'user' ? uiText("You") : reading.item.profile)}</strong>
                <p>{m.text}</p>
                {m.files?.map((f, j) => (
                  <small key={j}>{f.name}</small>
                ))}
              </article>
            ))}
            {count < content.rows.length && (
              <button className="secondary" onClick={() => show(count + 100)}>
                Show earlier messages
              </button>
            )}
          </div>
        ) : (
          <>
            <p className="hint">
              Choose the Application Support folder from a copy of HQ. Only files matching this gateway and
              sign-in are imported. Sign in to each gateway separately.
            </p>
            <Section>
              <Row icon={FolderOpen} action={() => void call({ action: 'scan' })}>
                Choose HQ folder
              </Row>
              {archive && view?.allowUndo && (
                <Row icon={Undo2} detail={summary(archive)} label={uiText("Undo last import")} action={() => ask(true)}>
                  {uiText("Undo last import")}
                </Row>
              )}
            </Section>
            {archive && !!archive.items.length && (
              <>
                <input
                  type="search"
                  className="field"
                  aria-label={uiText("Find imported chats")}
                  placeholder={uiText("Find a chat, Bot or draft")}
                  value={query}
                  onChange={(e) => {
                    find(e.target.value)
                    show(50)
                  }}
                />
                <Section title={uiText("Imported from HQ")}>
                  {rows.slice(0, count).map((item) => (
                    <Row
                      key={item.id}
                      detail={[
                        kinds[item.kind],
                        item.profile,
                        item.labels?.length ? label(item.labels.length, 'file') : '',
                        item.count > 1 ? label(item.count, 'message') : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                      action={() => {
                        prior.current = document.activeElement as HTMLElement | null
                        void call({ action: 'read', archive: archive.id, item: item.id })
                      }}
                    >
                      {item.title}
                    </Row>
                  ))}
                  {!rows.length && <Row>{uiText("No matching chats")}</Row>}
                  {count < rows.length && <Row action={() => show(count + 50)}>{uiText("Show more")}</Row>}
                </Section>
              </>
            )}
          </>
        )}
      </div>
    </Dialog>
  )
}
