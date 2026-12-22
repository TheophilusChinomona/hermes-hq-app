import { uiText } from '../../shared/localization'
import { useState } from 'react'
import type { Bot, Thread } from '../../shared/types'
import type { ModelChange } from '../../shared/modelPreferences'
import { get, loadChat, modal, update, useHQ } from '../../store'
import { ApprovalReview } from '../ApprovalReview'
import { Feedback, Row, Section, useResource } from '../ui'
import { useAction } from './Workspace'

export function CommandAccess({
  bot,
  t,
  command,
  arg,
  done,
}: {
  bot: Bot
  t: Thread
  command: string
  arg: string
  done: () => void
}) {
  const { profile, sid, revision, generation } = t
  const [key] = useState(() => get().key)
  const action = useAction()
  const [review, ask] = useState<ModelChange>()
  const allowed = useHQ((s) => s.key === key && s.status === 'online' && !s.host?.readOnly)
  const data = useResource(
    async () => (sid ? window.hq.call('modelControls', { profile, sid }) : undefined),
    [profile, sid],
  )
  const access = data.value?.fullAccess
  const on = arg === 'on' || (!arg && !access)
  const disabled =
    !allowed ||
    action.busy ||
    t.loading ||
    t.running ||
    t.held ||
    t.queued.length > 0 ||
    t.prompts.length > 0 ||
    !!t.readonly ||
    !!t.archived ||
    !!t.error ||
    !!t.submitting ||
    !sid ||
    revision === undefined
  const apply = () =>
    void action.run(
      async () => {
        const current = get().threads[key]
        if (
          !review ||
          disabled ||
          get().key !== key ||
          current?.sid !== review.sid ||
          current?.profile !== profile ||
          current.generation !== review.generation ||
          current.revision !== review.revision
        )
          throw Error('This chat changed. Review full access again.')
        try {
          const result = await window.hq.call('modelChange', review)
          if (result.controls?.fullAccess !== on)
            throw Error('Hermes could not confirm the full access setting.')
          if (get().threads[key]?.sid === sid) {
            update(key, { fullAccess: on })
            done()
            await loadChat(key, true)
          }
        } finally {
          ask(undefined)
          data.reload()
        }
      },
      'Full access ' + (on ? 'enabled' : 'disabled') + ' for this chat.',
    )
  return (
    <>
      {action.feedback}
      <Feedback {...data} />
      {data.value && (
        <Section title={uiText("Approvals")}>
          {review ? (
            <ApprovalReview
              name={bot.name}
              review={review}
              cancel={() => ask(undefined)}
              apply={apply}
              disabled={disabled}
            />
          ) : (
            <Row
              detail={
                access === undefined
                  ? 'This gateway does not confirm a chat-specific setting.'
                  : disabled
                    ? 'Open a saved, idle chat with write access to change full access.'
                    : data.value.mode === 'off'
                      ? 'This Bot already runs actions without asking.'
                      : 'Changes apply only to ' + bot.name + ' · ' + sid
              }
              right={
                access !== undefined && arg !== 'status' && on !== access && sid && revision !== undefined ? (
                  <button
                    className="secondary"
                    disabled={disabled || (on && data.value.mode === 'off')}
                    onClick={() =>
                      ask({
                        profile,
                        sid,
                        revision,
                        generation,
                        action: 'access',
                        on,
                        expected: access,
                        reviewed: true,
                        command,
                      })
                    }
                  >
                    Review full access
                  </button>
                ) : (
                  <button className="secondary" onClick={() => modal()}>
                    {uiText("Close")}
                  </button>
                )
              }
            >
              {access === undefined ? 'Full access unavailable' : 'Full access is ' + (access ? 'on' : 'off')}
            </Row>
          )}
        </Section>
      )}
    </>
  )
}
