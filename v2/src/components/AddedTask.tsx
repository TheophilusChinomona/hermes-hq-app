import { useState } from 'react'
import { create } from 'zustand'
import { useHQ, get, navigate, send, toast } from '../store'
import { shallow } from 'zustand/shallow'
import { reviewThread, type ReviewThread } from '../cardReview'
import { gatewayScope } from '../sessionReads'
import { addedTask, askedForHelp, offersHelp } from '../shared/addedTask'
import type { Card } from '../shared/chatCards'
import { errorText } from '../shared/identity'
import { uiText } from '../shared/localization'
import { errorWords } from '../shared/errorWords'
import { helpMessage } from '../shared/tasks'
import type { Message, Receipt } from '../shared/types'
import { conversationFrame } from '../threadViews'
import { refreshTaskReminders } from './TaskReminders'

export const removedTaskKey = (owner: string | undefined, id: string) => JSON.stringify([owner, id])
/** Tasks a card's Undo took back while HQ has been open. The card reads "Removed from Tasks" when drawn again. */
export const useRemovedTasks = create<{ ids: string[] }>(() => ({ ids: [] }))

type Props = { card: Card; chatKey: string; thread: ReviewThread; latest: Message[]; siblings?: number }
export function AddedTaskActions({ card, chatKey, thread: t, latest, siblings = 1 }: Props) {
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const [asked, setAsked] = useState(false)
  const online = useHQ((s) => s.status === 'online')
  const readOnly = useHQ((s) => !!s.host?.readOnly)
  const bot = useHQ((s) => s.bots.find((b) => b.id === t.profile))
  const task = addedTask(card, latest)
  const key = removedTaskKey(t.owner, task.id)
  const removed = useRemovedTasks((s) => s.ids.includes(key))
  const disabled =
    !online ||
    readOnly ||
    busy ||
    !!t.readonly ||
    !!t.archived ||
    !!t.error ||
    !!t.cachedAt ||
    t.loading ||
    t.submitting
  const help =
    !removed &&
    !!bot &&
    !bot.members &&
    !asked &&
    offersHelp(card, latest, siblings) &&
    !askedForHelp(card, latest)

  // The card belongs to the chat on screen when it was tapped, on the gateway that made it.
  function here(exact = true) {
    const now = get()
    const frame = conversationFrame(now.threads[chatKey])
    if (!frame || now.status !== 'online' || now.host?.readOnly) return false
    const view = reviewThread(frame, gatewayScope(now.host, now.gatewayTabs?.id))
    // A reply can stream while Tasks answers. The chat and its gateway stay the same.
    return exact
      ? shallow(view, t)
      : view.owner === t.owner && view.sid === t.sid && view.profile === t.profile
  }
  async function run(work: () => Promise<void>) {
    if (disabled || !here()) return
    wait(true)
    fail('')
    try {
      await work()
    } catch (problem) {
      fail(errorText(problem))
    } finally {
      wait(false)
    }
  }
  const undo = () =>
    run(async () => {
      const profile = 'default'
      const { tasks } = await window.hq.call('tasks', { profile })
      if (!here(false)) throw Error(uiText('Return to the original conversation.'))
      const item = tasks.find((entry) => entry.id === task.id)
      // Someone may have removed it already. That is what Undo asks for.
      if (item) {
        if (item.rev !== task.rev || item.title !== task.title)
          throw Error(uiText('The task changed. Review it in Tasks.'))
        const after = await window.hq.call('taskChange', {
          profile,
          change: { kind: 'delete', items: [{ id: item.id, rev: item.rev }] },
        })
        if (after.tasks.some((entry) => entry.id === item.id))
          throw Error(uiText('The task changed. Review it in Tasks.'))
      }
      useRemovedTasks.setState((s) => ({ ids: [...s.ids.filter((id) => id !== key), key].slice(-500) }))
      refreshTaskReminders()
    })
  const ask = () =>
    run(async () => {
      // Its own message: words, files and replies waiting in the composer stay there.
      const pass: { id: string; receipt?: Receipt } = { id: crypto.randomUUID() }
      await send(helpMessage(task.title, task.id), false, undefined, chatKey, false, pass)
      const row = get().threads[chatKey]?.rows.find((entry) => entry.id === pass.id)
      if (row && row.delivery !== 'failed') setAsked(true)
      else if (!pass.receipt) toast(uiText('Finish what is waiting in the chat first.'))
    })

  return (
    <>
      {error && <p role="alert">{errorWords(error)}</p>}
      <div className="result-actions" data-keep-history={!!(busy || error) || undefined}>
        {help && (
          <button
            className="secondary"
            disabled={disabled || !!t.prompts || !!t.held}
            onClick={() => void ask()}
          >
            {uiText('Ask %@ to Help').replace('%@', () => bot!.name)}
          </button>
        )}
        <button
          className="secondary"
          onClick={() => navigate('tasks', t.profile, removed ? undefined : task.id)}
        >
          {uiText('Open Tasks')}
        </button>
        {!removed && !card.readOnly && (
          <button className="secondary" disabled={disabled} onClick={() => void undo()}>
            {uiText('Undo')}
          </button>
        )}
      </div>
    </>
  )
}
