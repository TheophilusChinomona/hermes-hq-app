import { useEffect, useState } from 'react'
import { ChevronDown, ChevronUp, CircleHelp } from 'lucide-react'
import { uiText } from '../shared/localization'
import { clarifyMessage } from '../shared/cardActions'
import { decisionMark } from '../shared/conversationText'
import { bareChoice, questionParts } from '../shared/questions'
import { canEditDraft, get, send, toast, toggle, update, useHQ } from '../store'
import { lateAnswer, settledElsewhere, type LateItem } from '../shared/lateAnswers'
import { changeLate, closeLate, useLate, watchLate } from '../lateAnswers'
import { Button } from './ui'
import { FieldDictation } from './FieldDictation'

/** A question the Bot stopped waiting for, still holding the answers that were being typed. */
export function LateAnswer({ chatKey }: { chatKey: string }) {
  useEffect(() => {
    watching ??= watchLate()
  }, [])
  const late = useLate((s) => s.late[chatKey])
  const t = useHQ((s) => s.threads[chatKey])
  const name = useHQ((s) => s.bots.find((bot) => bot.id === late?.profile)?.name)
  const online = useHQ((s) => s.status === 'online')
  const editable = useHQ((s) => canEditDraft(s.host, s.threads[chatKey]))
  const [sending, working] = useState(false)
  if (!late || !t || t.prompts.length) return null
  const who = name || late.profile
  const change = (qid: string, patch: Partial<LateItem>) =>
    changeLate(chatKey, (old) => ({
      ...old,
      items: old.items.map((item) => (item.qid === qid ? { ...item, ...patch } : item)),
    }))
  const minimize = (minimized: boolean) => changeLate(chatKey, (old) => ({ ...old, minimized }))
  const answers = late.items.flatMap((item) =>
    lateAnswer(item) ? [{ question: item.question, answer: lateAnswer(item) }] : [],
  )
  const ready =
    editable &&
    online &&
    !sending &&
    !t.submitting &&
    !t.loading &&
    !t.cachedAt &&
    !t.error &&
    !t.archived &&
    answers.length > 0
  async function submit() {
    if (!ready || !late) return
    const current = get().threads[chatKey]
    if (current?.sid !== late.sid) return
    if (settledElsewhere(current, late)) return closeLate(chatKey)
    const id = crypto.randomUUID()
    working(true)
    try {
      const text = clarifyMessage(late.card, answers)
      const sent = send(text, false, undefined, chatKey, false, { id })
      // The bubble carries the mark at once, so the question's card shows it was answered.
      update(chatKey, (old) => ({
        ...old,
        rows: old.rows.map((row) => (row.id === id ? { ...row, decision: decisionMark(text) } : row)),
      }))
      await sent
      // A message that never left the box leaves no bubble. Keep the answers for another try.
      if (
        get().threads[chatKey]?.rows.some(
          (row) => row.id === id || (row.decision?.id === late.card && row.delivery !== 'failed'),
        )
      )
        closeLate(chatKey)
    } catch (e) {
      toast(e)
    } finally {
      working(false)
    }
  }
  if (late.minimized)
    return (
      <div className="prompt compact-prompt">
        <small>
          {who} {uiText('stopped waiting')}
        </small>
        <button type="button" className="link" onClick={() => minimize(false)}>
          <ChevronUp size={14} />
          {uiText('Review answers')}
        </button>
      </div>
    )
  return (
    <div
      className="prompt question-prompt"
      role="group"
      aria-label={uiText('Unsent answers')}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.nativeEvent.isComposing || sending) return
        event.preventDefault()
        event.stopPropagation()
        minimize(true)
      }}
    >
      <div className="request-toolbar">
        <CircleHelp size={16} aria-hidden="true" />
        <small role="status">
          {who} {uiText('stopped waiting · your answers will be sent as a message')}
        </small>
        <Button
          plain
          icon={ChevronDown}
          label={uiText('Minimize request')}
          disabled={sending}
          onClick={() => minimize(true)}
        />
      </div>
      {late.items.map((item) => {
        const { context, title } = questionParts(item.question)
        const picked = (choice: string) =>
          item.multi ? item.picks.includes(choice) : item.text === bareChoice(choice)
        return (
          <div key={item.qid}>
            {context && <p className="question-context">{context}</p>}
            <h3>{title}</h3>
            <div className="prompt-options">
              {item.choices.map((choice) => (
                <button
                  key={choice}
                  type="button"
                  disabled={!editable || sending}
                  aria-pressed={picked(choice)}
                  className={picked(choice) ? 'primary' : 'secondary'}
                  onClick={() =>
                    change(
                      item.qid,
                      item.multi
                        ? { picks: toggle(item.picks, choice) }
                        : { text: picked(choice) ? '' : bareChoice(choice) },
                    )
                  }
                >
                  {bareChoice(choice)}
                </button>
              ))}
            </div>
            {!item.closed && (
              <input
                className="field"
                aria-label={item.question}
                placeholder={uiText('Your answer')}
                disabled={!editable || sending}
                value={item.text}
                onChange={(event) => change(item.qid, { text: event.target.value })}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                    event.preventDefault()
                    void submit()
                  }
                }}
              />
            )}
            {!item.closed && (
              <FieldDictation
                profile={late.profile}
                disabled={!editable || sending}
                append={(text) => change(item.qid, { text: [item.text, text].filter(Boolean).join(' ') })}
              />
            )}
          </div>
        )
      })}
      <div className="prompt-options">
        <button type="button" className="secondary" disabled={sending} onClick={() => closeLate(chatKey)}>
          {uiText('Cancel')}
        </button>
        <button type="button" className="primary" disabled={!ready} onClick={() => void submit()}>
          {uiText('Send')}
        </button>
      </div>
    </div>
  )
}
let watching: (() => void) | undefined
