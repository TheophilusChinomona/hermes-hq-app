import { uiText } from '../shared/localization'

/** A Bot can give a job a random wait. Hermes refuses that change from an app, so it is only shown here. */
export function JobDelay({ seconds }: { seconds: number }) {
  const whole = seconds % 60 === 0
  const count = whole ? seconds / 60 : seconds
  const time = uiText(whole ? (count === 1 ? '1 minute' : '%@ minutes') : count === 1 ? '1 second' : '%@ seconds').replace('%@', String(count))
  return (
    <p className="hint">
      {uiText('Each run starts up to %@ late. To change this, ask the bot in a chat.').replace('%@', time)}
    </p>
  )
}
