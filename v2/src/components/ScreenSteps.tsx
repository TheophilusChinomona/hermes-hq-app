import { uiText } from '../shared/localization'
import { screenSteps } from '../shared/screenActions'
import type { Message } from '../shared/types'

export function ScreenSteps({ call }: { call: Message }) {
  const steps = screenSteps(call.name, call.args)
  if (!steps.length) return null
  return (
    <ol className="screen-steps" aria-label={uiText('Screen steps')}>
      {steps.map((step, i) => <li key={i}>{uiText(step)}</li>)}
    </ol>
  )
}
