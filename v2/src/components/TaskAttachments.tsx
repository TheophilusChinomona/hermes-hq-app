import { uiText } from '../shared/localization'
import { useState } from 'react'
import { Clipboard, ExternalLink, Paperclip, Share, X } from 'lucide-react'
import { attachmentOf } from '../shared/messages'
import { taskLink, type HQTask, type TaskDocumentInput } from '../shared/tasks'
import { showFile, shareText, toast, useHQ } from '../store'
import { Button, copy } from './ui'

type Props = {
  profile: string
  task: HQTask
  files: boolean
  disabled: boolean
  document: (request: TaskDocumentInput) => Promise<boolean>
  revise?: (title: string) => void
  linkDraft: string
  setLink: (value: string) => void
}

export function TaskAttachments({
  profile,
  task,
  files,
  disabled,
  document,
  revise,
  linkDraft,
  setLink,
}: Props) {
  const target = { profile, id: task.id, rev: task.rev }
  const [linking, addLink] = useState(false)
  const [removing, remove] = useState('')
  const readOnly = useHQ((s) => s.host?.readOnly)
  const write = files && task.status !== 'done' && !readOnly
  const link = taskLink(linkDraft)
  const cancel = () => {
    setLink('')
    addLink(false)
  }
  const save = async () => {
    if (disabled || !link) return
    if (await document({ ...target, action: 'link', title: '', url: link })) cancel()
  }
  return (
    <div className="task-attachments">
      {task.made?.map((entry, index) => {
        const { id, ref, kind, by } = entry
        const title = entry.title || kind
        const url = kind === 'link' ? taskLink(ref) : undefined
        const copyOnTask = kind === 'file' && by === 'you'
        const owner = task.chat?.profile || task.bot || profile
        return (
          <section key={id || index} aria-label={title}>
            <strong>{title}</strong>
            {by && <small> · {by === 'you' ? uiText("Added by you") : 'Added by @' + by}</small>}
            {!copyOnTask && ref !== title && <p>{ref}</p>}
            <div className="task-inline">
              {kind === 'file' && ref && (
                <button
                  type="button"
                  className="secondary"
                  disabled={disabled}
                  onClick={() =>
                    showFile({
                      ...attachmentOf(ref),
                      path: undefined,
                      taskFile: { ...target, item: id, owner, sid: task.chat?.session_id },
                    })
                  }
                >
                  {uiText("Preview")}
                </button>
              )}
              {url && /^https?:/.test(url) && (
                <Button
                  plain
                  type="button"
                  label={uiText("Open in browser")}
                  icon={ExternalLink}
                  onClick={() => void window.hq.call('external', { url }).catch(toast)}
                />
              )}
              {ref && (
                <Button
                  plain
                  type="button"
                  label={uiText("Copy reference")}
                  icon={Clipboard}
                  onClick={() => void copy(ref)}
                />
              )}
              {kind !== 'file' && ref && (
                <Button
                  plain
                  type="button"
                  icon={Share}
                  label={uiText("Share attachment")}
                  onClick={() => void shareText(ref).catch(toast)}
                />
              )}
              {revise && by !== 'you' && (
                <button type="button" disabled={disabled || !!linkDraft} onClick={() => revise(title)}>
                  {uiText("Request changes")}
                </button>
              )}
              {write && id && (
                <Button
                  plain
                  type="button"
                  label={'Remove ' + title}
                  icon={X}
                  disabled={disabled || !!linkDraft}
                  onClick={() => remove(id)}
                />
              )}
            </div>
            {removing === id && id && (
              <div role="group" aria-label={uiText("Confirm removal")}>
                <p>
                  {copyOnTask
                    ? uiText("Delete this task’s copy? The original file stays where it was.")
                    : uiText("Remove this item from the task? Its source will stay in place.")}
                </p>
                <div className="task-inline">
                  <button type="button" className="secondary" onClick={() => remove('')}>
                    {uiText("Keep")}
                  </button>
                  <button
                    type="button"
                    className="secondary danger"
                    disabled={disabled || !!linkDraft}
                    onClick={() =>
                      void document({ ...target, action: 'detach', item: id }).then((ok) => {
                        if (ok) remove('')
                      })
                    }
                  >
                    {uiText("Remove attachment")}
                  </button>
                </div>
              </div>
            )}
          </section>
        )
      })}
      {write && (
        <div className="task-inline">
          {linking || !!linkDraft ? (
            <>
              <input
                className="field"
                type="text"
                inputMode="url"
                aria-label={uiText("Link address")}
                placeholder="example.com/page"
                maxLength={2000}
                value={linkDraft}
                autoFocus
                disabled={disabled}
                onChange={(e) => setLink(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return
                  if (e.key === 'Enter' || e.key === 'Escape') {
                    e.preventDefault()
                    e.stopPropagation()
                    if (e.key === 'Enter') void save()
                    else cancel()
                  }
                }}
              />
              <button type="button" className="secondary" disabled={disabled} onClick={cancel}>
                {uiText("Cancel")}
              </button>
              <button
                type="button"
                className="primary"
                disabled={disabled || !link}
                onClick={() => void save()}
              >
                {uiText("Attach link")}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                disabled={disabled}
                className="secondary"
                onClick={() => void document({ ...target, action: 'file' })}
              >
                <Paperclip size={14} /> {uiText("Attach file or photo…")}
              </button>
              <button type="button" disabled={disabled} className="secondary" onClick={() => addLink(true)}>
                {uiText("Add link")}
              </button>
            </>
          )}
        </div>
      )}
    </div>
  )
}
