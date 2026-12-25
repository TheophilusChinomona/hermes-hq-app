import { useEffect, useState } from 'react'
import { Pencil, X } from 'lucide-react'
import { Button } from './ui'
import { splitLinks } from '../shared/draftLinks'
import { uiText } from '../shared/localization'
import { chatQueue, type OutboxItem } from '../shared/outbox'
import {
  cancelQueued,
  canStopFor,
  editQueued,
  holdQueued,
  resumeQueue,
  stopAndSendQueued,
  useOutbox,
} from '../outbox'
import { toast, useHQ } from '../store'
import { QueueRows } from './QueueRows'

function Editor({ item, done }: { item: OutboxItem; done: () => void }) {
  const [text, write] = useState(item.text)
  const [busy, wait] = useState(false)
  const ready = !busy && (!!text.trim() || item.files.length > 0) && text.trim() !== item.text
  async function save() {
    if (!ready) return
    wait(true)
    try {
      await editQueued(item, text)
      done()
    } catch (e) {
      toast(e)
      wait(false)
    }
  }
  return (
    <form
      className="queued-edit"
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      <textarea
        className="field"
        rows={2}
        autoFocus
        disabled={busy}
        value={text}
        aria-label={uiText('Queued message')}
        onChange={(e) => write(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            done()
          } else if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            void save()
          }
        }}
      />
      <span className="spacer" />
      <button className="secondary" type="button" disabled={busy} onClick={done}>
        {uiText('Cancel')}
      </button>
      <button className="primary" type="submit" disabled={!ready}>
        {uiText('Save')}
      </button>
    </form>
  )
}

/** Messages waiting on this Mac for the chat to reconnect or finish loading. */
export function Outbox({ chatKey }: { chatKey: string }) {
  const all = useOutbox((s) => s.items)
  const editing = useOutbox((s) => s.editing)
  const readOnly = useHQ((s) => s.host?.readOnly)
  const running = useHQ((s) => !!s.threads[chatKey]?.running)
  const stoppable = useHQ((s) => canStopFor(s.threads[chatKey]))
  const [stopping, stop] = useState(false)
  // Leaving the chat drops an unfinished edit, so it cannot hold the queue.
  useEffect(() => () => holdQueued(), [chatKey])
  const items = chatQueue(all, chatKey)
  if (!items.length) return null
  const paused = items[0].paused
  return (
    <section className="queue outbox" aria-label={uiText('Queued messages')}>
      <QueueRows
        paused={!!paused}
        running={running}
        editing={!!editing}
        resume={paused && !readOnly ? () => void resumeQueue(items[0]).catch(toast) : undefined}
      >
        {items.map((item) => (
          <div key={item.id}>
            {editing === item.id ? (
              <Editor item={item} done={() => holdQueued()} />
            ) : (
              <>
                <span className="ellipsis">
                  {[splitLinks(item.text).text || item.text, ...item.files].filter(Boolean).join(' · ')}
                </span>
                {!readOnly && (
                  <Button
                    plain
                    icon={Pencil}
                    label={uiText('Edit queued message')}
                    disabled={!!editing}
                    onClick={() => holdQueued(item.id)}
                  />
                )}
                {stoppable && !editing && (
                  <button
                    disabled={stopping}
                    title={uiText('Stops the reply, then sends this')}
                    onClick={() => {
                      stop(true)
                      void stopAndSendQueued(item)
                        .catch(toast)
                        .finally(() => stop(false))
                    }}
                  >
                    {uiText('Stop and Send')}
                  </button>
                )}
                <Button
                  plain
                  icon={X}
                  label={uiText('Cancel queued message')}
                  onClick={() => void cancelQueued(item).catch(toast)}
                />
              </>
            )}
          </div>
        ))}
      </QueueRows>
    </section>
  )
}
