import { uiText } from '../shared/localization'
import { errorWords } from '../shared/errorWords'
import { useEffect, useRef, useState } from 'react'
import type { ReminderInput, ReminderPreview } from '../shared/macTasks'
import { errorText } from '../shared/identity'
import { Spinner } from './ui'

export function ReminderImport({
  profile,
  busy,
  wait,
  reload,
}: {
  profile: string
  busy: boolean
  wait: (busy: boolean) => void
  reload: () => void
}) {
  const [preview, setPreview] = useState<ReminderPreview>()
  const [keys, choose] = useState<string[]>([])
  const [error, fail] = useState('')
  const [notice, report] = useState('')
  const alive = useRef(true)
  const summary = useRef<HTMLHeadingElement>(null)
  const discard = (ticket: string) =>
    void window.hq.call('macTasks', { action: 'discard', profile, ticket }).catch(() => {})
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  useEffect(() => {
    summary.current?.focus()
    if (preview) return () => discard(preview.ticket)
  }, [preview])
  const request = async (q: ReminderInput) => {
    if (busy) return
    wait(true)
    fail('')
    report('')
    try {
      const result = await window.hq.call('macTasks', q)
      if (!alive.current) {
        if (result.preview) discard(result.preview.ticket)
        return
      }
      if (result.preview) {
        choose(result.preview.items.map((item) => item.key))
        setPreview(result.preview)
      } else if (result.added !== undefined) {
        setPreview(undefined)
        const n = result.added
        report(
          n === 0 ? uiText("Already imported.") : n === 1 ? uiText("Imported 1 reminder.")
            : uiText("Imported %@ reminders.").replace('%@', String(n)),
        )
        reload()
      }
    } catch (e) {
      if (alive.current) {
        fail(errorText(e))
        setPreview(undefined)
        // A lost connection can leave some of them imported.
        if (q.action === 'import') reload()
      }
    } finally {
      wait(false)
    }
  }
  const load = (offset = 0) => void request({ action: 'preview', profile, offset })
  return (
    <div className="task-form expanded reminder-import">
      <h3 tabIndex={-1} ref={summary}>
        {uiText("Import from Apple Reminders")}
      </h3>
      {!preview && (
        <p>{uiText("Copy open reminders into Tasks on this gateway, assigned to you. Your Apple lists stay unchanged. Bots get no additional access to Reminders.")}</p>
      )}
      {error && (
        <p role="alert" className="danger">
          {errorWords(error)}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      {busy && <Spinner />}
      {preview ? (
        <>
          <p role="status">
            {preview.total === 0
              ? uiText("No open reminders.")
              : preview.items.length === 0
                ? uiText("Already imported.")
                : uiText("%@ selected").replace('%@', String(keys.length)) + ' · ' +
                  uiText("%@ already imported").replace('%@', String(preview.duplicates))}
            {preview.total > 50 &&
              ' · ' +
                (preview.offset + 1) +
                '–' +
                Math.min(preview.offset + 50, preview.total) +
                ' of ' +
                preview.total}
          </p>
          {preview.items.length > 0 && (
            <>
              <fieldset disabled={busy}>
                <legend className="sr-only">{uiText("Choose reminders")}</legend>
                <label>
                  <input
                    type="checkbox"
                    ref={(el) => {
                      if (el) el.indeterminate = keys.length > 0 && keys.length < preview.items.length
                    }}
                    checked={keys.length === preview.items.length}
                    onChange={(e) => choose(e.target.checked ? preview.items.map((item) => item.key) : [])}
                  />
                  {uiText("Select all on this page")}
                </label>
                {preview.items.map((r) => (
                  <label key={r.key}>
                    <input
                      type="checkbox"
                      checked={keys.includes(r.key)}
                      onChange={(e) => {
                        choose(e.target.checked ? [...keys, r.key] : keys.filter((k) => k !== r.key))
                      }}
                    />
                    <span>
                      {r.title}
                      <small>
                        {[r.list, r.due?.includes('T') ? new Date(r.due).toLocaleString() : r.due, r.repeat]
                          .filter(Boolean)
                          .join(' · ')}
                      </small>
                      {r.notes && <small>{r.notes}</small>}
                      {r.shortened && (
                        <small>{uiText("Shortened to fit the task. The original stays in Reminders.")}</small>
                      )}
                    </span>
                  </label>
                ))}
              </fieldset>
              <p>
                {uiText("Tasks will copy the details shown for each selected reminder.")}
                {preview.total > 50 && ' ' + uiText("Import one page at a time.")}
              </p>
            </>
          )}
          <div className="task-actions">
            <button className="secondary" disabled={busy} onClick={() => setPreview(undefined)}>
              {uiText("Cancel")}
            </button>
            {!!preview.offset && (
              <button className="secondary" disabled={busy} onClick={() => load(preview.offset - 50)}>
                {uiText("Previous page")}
              </button>
            )}
            {preview.more !== undefined && (
              <button className="secondary" disabled={busy} onClick={() => load(preview.more)}>
                {uiText("Next page")}
              </button>
            )}
            {preview.items.length > 0 && (
              <button
                className="primary"
                disabled={busy || !keys.length}
                onClick={() => void request({ action: 'import', ticket: preview.ticket, profile, keys })}
              >
                {uiText("Import selected")}
              </button>
            )}
          </div>
        </>
      ) : (
        <div className="task-actions">
          {error && (
            <button
              className="secondary"
              disabled={busy}
              onClick={() => void request({ action: 'privacy', profile })}
            >
              {uiText("Reminders privacy settings")}
            </button>
          )}
          <button className="primary" disabled={busy} onClick={() => load()}>
            {uiText("Review open reminders")}
          </button>
        </div>
      )}
    </div>
  )
}
