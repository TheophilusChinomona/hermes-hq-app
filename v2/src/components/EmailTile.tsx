import { uiText } from '../shared/localization'
import { errorWords } from '../shared/errorWords'
import { useLayoutEffect, useRef, useState } from 'react'
import { FolderInput, Trash2 } from 'lucide-react'
import { emailDraft, type Card, type EmailList } from '../shared/dashboard'

type Props = {
  card: Card & EmailList
  index: number
  bot: string
  disabled: boolean
  activate: (index?: number) => void
  review: (draft: string, signal: AbortSignal) => Promise<void>
}

// Selection only lives in the open report. A different source or revision remounts this list.
export function EmailTile({ card, index, bot, disabled, activate, review }: Props) {
  const [ids, select] = useState<string[]>([])
  const [action, choose] = useState<'trash' | 'file'>()
  const [folder, name] = useState('')
  const [error, fail] = useState('')
  const [checking, check] = useState(false)
  const panel = useRef<HTMLDivElement>(null)
  const pending = useRef<AbortController | null>(null)
  const firstRow = useRef<HTMLInputElement>(null)
  const lastAction = useRef<HTMLButtonElement>(null)
  const count = ids.length
  const dirty = count > 0
  useLayoutEffect(() => {
    if (!dirty) return
    activate(index)
    return () => {
      pending.current?.abort()
      activate(undefined)
    }
  }, [dirty, index, activate])
  useLayoutEffect(() => {
    if (action) panel.current?.scrollIntoView({ block: 'nearest' })
  }, [action])

  function update(next: string[]) {
    select(next)
    fail('')
    if (!next.length) {
      choose(undefined)
      name('')
    }
  }
  async function prepare() {
    if (!action || !dirty || disabled || pending.current) return
    const request = new AbortController()
    pending.current = request
    check(true)
    fail('')
    try {
      await review(emailDraft(card, ids, action, folder), request.signal)
    } catch (e) {
      fail(e instanceof Error ? e.message : 'Could not prepare the draft. Try again.')
    } finally {
      pending.current = null
      check(false)
    }
  }
  return (
    <div className="tile-mail" role="group" aria-label={card.title}>
      {card.items.map(({ id, label, value }, i) => (
        <label className="tile-mail-row" key={id}>
          <input
            type="checkbox"
            ref={i === 0 ? firstRow : undefined}
            checked={ids.includes(id)}
            disabled={disabled || checking}
            onChange={(e) => update(e.target.checked ? [...ids, id] : ids.filter((other) => other !== id))}
          />
          <span>
            <b>{label}</b>
            <span>{value}</span>
          </span>
        </label>
      ))}
      <div className="tile-mail-controls" ref={panel}>
        <div className="tile-mail-bar">
          <span role="status">{dirty ? count + ' selected' : 'Select emails'}</span>
          {dirty && (
            <button
              className="link"
              disabled={checking}
              onClick={() => {
                update([])
                firstRow.current?.focus()
              }}
            >
              {uiText("Clear")}
            </button>
          )}
          <div className="tile-mail-actions">
            <button
              className="secondary"
              ref={action === 'trash' ? lastAction : undefined}
              aria-pressed={action === 'trash'}
              disabled={!dirty || disabled || checking}
              onClick={() => {
                choose('trash')
                fail('')
              }}
            >
              <Trash2 size={15} aria-hidden="true" /> Trash
            </button>
            <button
              className="secondary"
              ref={action === 'file' ? lastAction : undefined}
              aria-pressed={action === 'file'}
              disabled={!dirty || disabled || checking}
              onClick={() => {
                choose('file')
                fail('')
              }}
            >
              <FolderInput size={15} aria-hidden="true" /> {uiText("File")}
            </button>
          </div>
        </div>
        {action && (
          <>
            {action === 'file' && (
              <label className="field-label">
                Folder or label
                <input
                  className="field"
                  autoFocus
                  value={folder}
                  maxLength={120}
                  disabled={checking}
                  placeholder={uiText("e.g. Receipts")}
                  onChange={(e) => {
                    name(e.target.value)
                    fail('')
                  }}
                />
              </label>
            )}
            <div className="tile-mail-bar">
              <span>
                {uiText("Ask")} {bot} to {action === 'trash' ? 'move' : 'file'} {count}
                {count === 1 ? ' email' : ' emails'}
                {action === 'trash' && ' to Trash'}.
              </span>
              <div className="tile-mail-actions">
                <button
                  className="link"
                  disabled={checking}
                  onClick={() => {
                    lastAction.current?.focus()
                    choose(undefined)
                    fail('')
                    name('')
                  }}
                >
                  {uiText("Cancel")}
                </button>
                <button
                  className="primary"
                  disabled={checking || disabled || (action === 'file' && !folder.trim())}
                  onClick={() => void prepare()}
                >
                  {checking ? uiText("Checking…") : uiText("Review in chat")}
                </button>
              </div>
            </div>
          </>
        )}
        {error && <p role="alert">{errorWords(error)}</p>}
      </div>
    </div>
  )
}
