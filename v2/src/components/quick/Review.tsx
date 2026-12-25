import { thisComputer } from '../../shared/computer'
import { uiText } from '../../shared/localization'
import { errorWords } from '../../shared/errorWords'
import { useState } from 'react'
import { useHQ } from '../../store'
import { errorText } from '../../shared/identity'
import { jobKey, tag, type QuickAction, type QuickStep } from '../../shared/quickActions'
import { Dialog } from '../ui'
import { delivery, fillMessage, messageFields, messageTemplate, type ReviewedMessage } from './targets'

type Props = {
  action: QuickAction
  run: (message?: ReviewedMessage) => void
  close: () => void
  completed: number
}

export function Review({ action, run, close, completed }: Props) {
  const bots = useHQ((s) => s.bots)
  const gateway = useHQ((s) => s.host?.gatewayName || thisComputer(s.host?.platform))
  const snippets = useHQ((s) => s.prefs.snippets)
  const preset = action.kind === 'send' || action.kind === 'prompt'
  const mode = delivery(action)
  const [values, edit] = useState<Record<string, string>>({})
  let template = '',
    error = ''
  if (preset) {
    try {
      template = messageTemplate(action, snippets)
    } catch (e) {
      error = errorText(e)
    }
  }
  const [original] = useState(template)
  if (!error && original !== template) error = 'This prompt changed. Close and review the latest version.'
  const fields = messageFields(template)
  if (fields.includes('')) error = 'Name each prompt field in Edit before using it.'
  const ready = !error && fields.every((k) => Object.hasOwn(values, k) && values[k].trim())
  const recipient = (profile?: string) => {
    const bot = bots.find((b) => b.id === profile && !b.members && !b.hidden)
    return bot ? bot.name + ' · @' + bot.id : profile ? '@' + profile : ''
  }
  function summary(step: QuickStep, index: number) {
    return (
      <div className="qa-step" key={step.id}>
        <strong>
          {tag(step)}
          {index < completed && ' · Already completed'}
        </strong>
        <span>
          {[
            recipient(step.bot || jobKey(step)?.profile),
            step.jobName || step.job,
            step.pageName || step.page,
            step.pinName || step.pin,
          ]
            .filter(Boolean)
            .join(' · ')}
        </span>
        {step.kind === 'new-chat' && action.project && (
          <span>Project · {action.projectName || action.project}</span>
        )}
        {step.kind === 'slash-command' ? <p>{step.command}</p> : step.message && <p>{step.message}</p>}
      </div>
    )
  }
  const button =
    action.kind === 'link'
      ? 'Open link'
      : action.kind === 'routine'
        ? completed
          ? 'Continue routine'
          : 'Run routine'
        : action.kind === 'run-job'
          ? 'Run job'
          : action.kind === 'slash-command'
            ? 'Continue'
            : preset && mode === 'draft'
              ? 'Open draft'
              : 'Send'
  return (
    <Dialog
      label={'Review ' + action.name}
      className="qa-dialog"
      onClose={close}
      header
      footer={
        <>
          <button data-focus className="secondary" onClick={close}>
            {uiText("Cancel")}
          </button>
          <button
            className="primary"
            disabled={!ready}
            onClick={() => run(preset ? { template, values } : undefined)}
          >
            {button}
          </button>
        </>
      }
    >
      <div className="dialog-body qa-form">
        <p>{gateway}</p>
        {preset ? (
          <>
            <strong>{recipient(action.bot)}</strong>
            <p>
              {mode === 'open'
                ? 'Send and open this Bot’s chat.'
                : mode === 'stay'
                  ? 'Send and stay in Favorites.'
                  : 'Open a new draft for review. Nothing will be sent.'}
            </p>
            {action.promptId && action.message !== template && !error && (
              <p role="status">{uiText("The saved prompt changed. Review its current text below.")}</p>
            )}
            {fields.filter(Boolean).map((k) => (
              <label key={k}>
                {k}
                <input
                  value={Object.hasOwn(values, k) ? values[k] : ''}
                  onChange={(e) => edit({ ...values, [k]: e.target.value })}
                />
              </label>
            ))}
            {error ? (
              <p className="error" role="alert">
                {errorWords(error)}
              </p>
            ) : (
              <div className="qa-step">
                <strong>{uiText("Message")}</strong>
                <p>{ready ? fillMessage(template, values) : template}</p>
              </div>
            )}
          </>
        ) : action.kind === 'slash-command' ? (
          <>
            {summary(action, 0)}
            <p>
              Reports open in chat. Skills and prompts send a request to this Bot. Other commands open for
              review.
            </p>
          </>
        ) : action.kind === 'link' ? (
          <p>{action.url}</p>
        ) : action.kind === 'routine' ? (
          <>
            {action.steps?.map(summary)}
            <p>{uiText("Steps run in order. Stopping leaves completed steps in place.")}</p>
          </>
        ) : (
          summary(action, 0)
        )}
      </div>
    </Dialog>
  )
}
