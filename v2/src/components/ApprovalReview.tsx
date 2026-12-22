import { uiText } from '../shared/localization'
import type { ModelChange } from '../shared/modelPreferences'
import { Row } from './ui'

export function ApprovalReview({
  name,
  review,
  disabled,
  cancel,
  apply,
}: {
  name: string
  review: ModelChange
  disabled: boolean
  cancel: () => void
  apply: () => void
}) {
  const approval = review.action === 'approvals'
  const allow = review.action === 'access' && review.on
  const detail = approval
    ? 'This changes approval prompts in every chat and job for ' +
      name +
      '. ' +
      (review.mode === 'off'
        ? 'Hermes will run actions without asking for approval.'
        : review.mode === 'smart'
          ? 'Hermes decides when to ask for approval.'
          : 'Hermes asks before actions that need approval.')
    : name +
      ' · ' +
      review.sid +
      ' · ' +
      (allow
        ? 'Hermes can run actions in this chat without asking for approval. Other chats keep their settings.'
        : 'This chat will follow the Bot’s approval settings again. Other chats keep their settings.')
  return (
    <>
      <Row detail={detail}>
        {approval
          ? 'Set ' + name + ' to ' + review.mode + '?'
          : allow
            ? uiText("Allow full access in this chat?")
            : 'Turn off full access in this chat?'}
      </Row>
      <Row action={cancel}>{uiText("Keep current settings")}</Row>
      <Row action={disabled ? undefined : apply}>
        {approval ? 'Apply to ' + name : allow ? uiText("Allow full access") : 'Turn off full access'}
      </Row>
    </>
  )
}
